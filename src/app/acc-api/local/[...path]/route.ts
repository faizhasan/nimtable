/*
 * Copyright 2026 Nimtable
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { db } from "@/db/db"
import { getJavaApiBaseUrl } from "@/lib/api-config"
import { verifyToken } from "@/lib/auth"
import { AUTH_COOKIE_NAME } from "../../const"
import { sql } from "drizzle-orm"
import { after, NextRequest } from "next/server"
import http from "node:http"
import https from "node:https"
import { finished } from "node:stream/promises"

const catalog = process.env.NEXT_PUBLIC_LOCAL_CATALOG
type Context = { params: Promise<{ path: string[] }> }
type TableKey = [string, string]
type Progress = {
  total: number
  done: number
  skipped: number
  failed: TableKey[]
}

// The local catalog runs in one standalone web process.
let bulk: Progress | null = null

function missing() {
  return Response.json(
    { message: "Not available locally. Refresh from Glue first." },
    { status: 404 }
  )
}

export async function GET(request: NextRequest, context: Context) {
  const { path } = await context.params
  const [kind, name] = path
  if (!catalog || name !== catalog) return missing()

  if (kind === "bulk") return Response.json(bulk)

  if (kind === "distribution") {
    const [, , namespace, table, snapshot] = path
    const {
      rows: [row],
    } = await db.execute(sql`
      SELECT d.ranges, d.data_file_count, d.position_delete_file_count, d.eq_delete_file_count,
             d.data_file_size_in_bytes, d.position_delete_file_size_in_bytes, d.eq_delete_file_size_in_bytes,
             d.data_file_record_count, d.position_delete_file_record_count, d.eq_delete_file_record_count
      FROM data_distributions d JOIN local_catalog c
        ON (d.catalog_name,d.namespace,d.table_name) = (c.catalog,c.namespace,c.table_name)
      WHERE c.catalog=${catalog} AND c.namespace=${namespace} AND c.table_name=${table}
        AND d.snapshot_id = coalesce(${snapshot ?? null}, c.metadata->'metadata'->>'current-snapshot-id', d.snapshot_id)
      ORDER BY d.updated_at DESC, d.id DESC LIMIT 1`)
    if (!row) return missing()
    const { ranges, ...counts } = row
    const entries = Object.entries(ranges as Record<string, number>)
    const total = entries.reduce((sum, [, count]) => sum + count, 0)
    return Response.json({
      ...Object.fromEntries(
        Object.entries(counts).map(([key, value]) => [
          key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
          Number(value),
        ])
      ),
      ranges: Object.fromEntries(
        entries.map(([range, count]) => [
          range,
          {
            count,
            percentage: total ? Math.round((100 * count) / total) : 0,
          },
        ])
      ),
    })
  }

  if (kind !== "catalog" || path[3] !== "namespaces") return missing()
  const [, , , , namespace, resource, table] = path
  if (!namespace) {
    if (request.nextUrl.searchParams.has("parent"))
      return Response.json({ namespaces: [] })
    const { rows } = await db.execute(
      sql`SELECT DISTINCT namespace FROM local_catalog WHERE catalog=${catalog} ORDER BY namespace`
    )
    return Response.json({ namespaces: rows.map((row) => [row.namespace]) })
  }
  if (resource !== "tables") return missing()
  if (!table) {
    const { rows } = await db.execute(sql`SELECT table_name FROM local_catalog
      WHERE catalog=${catalog} AND namespace=${namespace} AND table_name<>'' ORDER BY table_name`)
    return Response.json({
      identifiers: rows.map((row) => ({
        namespace: [namespace],
        name: row.table_name,
      })),
    })
  }
  // Preserve 64-bit Iceberg snapshot IDs through the JSON round trip.
  const {
    rows: [row],
  } = await db.execute(sql`SELECT metadata::text FROM local_catalog
    WHERE catalog=${catalog} AND namespace=${namespace} AND table_name=${table}`)
  return row?.metadata
    ? new Response(String(row.metadata), {
        headers: { "Content-Type": "application/json" },
      })
    : missing()
}

// Large manifest scans can exceed fetch's five-minute response header timeout.
async function refreshDistribution(url: URL) {
  const transport = url.protocol === "https:" ? https : http
  const response = await new Promise<http.IncomingMessage>(
    (resolve, reject) => {
      transport
        .get(url, { signal: AbortSignal.timeout(30 * 60_000) }, resolve)
        .on("error", reject)
    }
  )
  response.resume()
  await finished(response)
  if (response.statusCode !== 200) {
    throw new Error(`Distribution refresh failed: ${response.statusCode}`)
  }
}

export async function POST(request: NextRequest, context: Context) {
  const { path } = await context.params
  if (!catalog || path[0] !== "refresh") return missing()
  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value
  if (!token || !(await verifyToken(token)))
    return new Response(null, { status: 401 })
  const base = `${getJavaApiBaseUrl()}/api`
  const catalogId = encodeURIComponent(catalog)
  const root = `catalog/${catalogId}/v1/namespaces`
  async function read(path: string) {
    const response = await fetch(`${base}/${path}`, { cache: "no-store" })
    if (!response.ok) throw new Error(`Refresh failed: ${response.status}`)
    return response
  }
  async function refreshTable([namespace, table]: TableKey) {
    const ns = encodeURIComponent(namespace)
    const id = encodeURIComponent(table)
    const metadata = await (await read(`${root}/${ns}/tables/${id}`)).text()
    const snapshot = require("json-bigint")({ storeAsString: true }).parse(
      metadata
    ).metadata["current-snapshot-id"]
    if (snapshot && snapshot !== -1) {
      await refreshDistribution(
        new URL(`${base}/distribution/${catalogId}/${ns}/${id}/${snapshot}`)
      )
    }
    await db.execute(sql`UPDATE local_catalog SET metadata=${metadata}::jsonb - 'config' - 'storage-credentials', refreshed_at=now()
        WHERE catalog=${catalog} AND namespace=${namespace} AND table_name=${table}`)
  }
  try {
    if (path.length === 2 && path[1] === "bulk") {
      const { rows } = await db.execute<{
        namespace: string
        table_name: string
        location: string | null
      }>(sql`
        SELECT namespace, table_name, metadata->>'metadata-location' AS location
        FROM local_catalog WHERE catalog=${catalog} AND table_name<>''
        ORDER BY namespace, table_name`)
      if (bulk && bulk.done < bulk.total) return Response.json(bulk)
      const retryFailed = request.nextUrl.searchParams.has("retry")
      if (retryFailed && !bulk?.failed.length) return missing()
      const retry = retryFailed ? bulk : null
      const cached = new Map(
        rows.map((row) => [`${row.namespace}/${row.table_name}`, row.location])
      )
      const tables =
        retry?.failed ??
        rows.map<TableKey>((row) => [row.namespace, row.table_name])
      const total = retry?.total ?? tables.length
      const progress: Progress = {
        total,
        done: total - tables.length,
        skipped: retry?.skipped ?? 0,
        failed: [],
      }
      bulk = progress
      // Workers share one paginated Glue listing per namespace for this run.
      const listings = new Map<string, Promise<Record<string, string>>>()
      async function unchanged([namespace, name]: TableKey) {
        const location = cached.get(`${namespace}/${name}`)
        if (!location) return false
        let listing = listings.get(namespace)
        if (!listing) {
          listing = read(
            `catalogs/${catalogId}/metadata-locations/${encodeURIComponent(namespace)}`
          ).then((response) => response.json())
          listings.set(namespace, listing)
        }
        return (await listing)[name] === location
      }
      const queue = tables.values()
      async function worker() {
        for (const table of queue) {
          try {
            if (await unchanged(table)) progress.skipped++
            else await refreshTable(table)
          } catch (error) {
            console.error("Table refresh failed", table, error)
            progress.failed.push(table)
          }
          progress.done++
        }
      }
      after(async () => {
        await Promise.all(Array.from({ length: 6 }, worker))
      })
      return Response.json(progress, { status: 202 })
    }
    if (path.length === 3) {
      const [, namespace, table] = path
      const existing = await db.execute(
        sql`SELECT 1 FROM local_catalog WHERE catalog=${catalog} AND namespace=${namespace} AND table_name=${table} AND table_name<>''`
      )
      if (!existing.rowCount) return missing()
      await refreshTable([namespace, table])
    } else if (path.length === 1) {
      const { namespaces }: { namespaces: string[][] } = await (
        await read(root)
      ).json()
      const inventory: { namespace: string; name: string }[] = []
      for (let i = 0; i < namespaces.length; i += 6) {
        await Promise.all(
          namespaces.slice(i, i + 6).map(async ([namespace]) => {
            const { identifiers } = await (
              await read(`${root}/${encodeURIComponent(namespace)}/tables`)
            ).json()
            inventory.push({ namespace, name: "" })
            for (const { name } of identifiers)
              inventory.push({ namespace, name })
          })
        )
      }
      await db.transaction(async (tx) => {
        await tx.execute(sql`CREATE TEMP TABLE inventory ON COMMIT DROP AS
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(inventory)}::jsonb) AS t(namespace text, name text)`)
        await tx.execute(sql`DELETE FROM local_catalog c WHERE catalog=${catalog} AND NOT EXISTS
          (SELECT FROM inventory i WHERE i.namespace=c.namespace AND i.name=c.table_name)`)
        await tx.execute(sql`INSERT INTO local_catalog (catalog,namespace,table_name)
          SELECT ${catalog},namespace,name FROM inventory ON CONFLICT DO NOTHING`)
      })
    } else return missing()
    return Response.json({ ok: true })
  } catch (error) {
    console.error("Catalog refresh failed", error)
    return Response.json(
      { message: "Refresh failed. Kept the local copy." },
      { status: 502 }
    )
  }
}
