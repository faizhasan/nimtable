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

function distribution({ ranges, ...counts }: Record<string, unknown>) {
  const entries = Object.entries((ranges ?? {}) as Record<string, number>)
  const total = entries.reduce((sum, [, count]) => sum + count, 0)
  return {
    ...Object.fromEntries(
      Object.entries(counts).map(([key, value]) => [
        key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
        value === null ? null : Number(value),
      ])
    ),
    ranges: Object.fromEntries(
      entries.map(([range, count]) => [
        range,
        { count, percentage: total ? Math.round((100 * count) / total) : 0 },
      ])
    ),
  }
}

export async function GET(request: NextRequest, context: Context) {
  const { path } = await context.params
  const [kind, name] = path
  if (!catalog || name !== catalog) return missing()

  if (kind === "bulk") return Response.json(bulk)

  if (kind === "overview") {
    const prefix = request.nextUrl.searchParams.get("prefix") ?? ""
    const { rows } = await db.execute(sql`
      SELECT c.namespace, c.table_name, h.snapshot_count, h.manifest_count,
             d.ranges, d.data_file_count, d.position_delete_file_count, d.eq_delete_file_count,
             d.data_file_size_in_bytes, d.position_delete_file_size_in_bytes, d.eq_delete_file_size_in_bytes,
             d.data_file_record_count, d.position_delete_file_record_count, d.eq_delete_file_record_count
      FROM local_catalog c
      LEFT JOIN local_table_history h ON (h.catalog,h.namespace,h.table_name,h.observed_at)
        = (c.catalog,c.namespace,c.table_name,c.refreshed_at)
      LEFT JOIN data_distributions d ON (d.catalog_name,d.namespace,d.table_name,d.snapshot_id)
        = (c.catalog,c.namespace,c.table_name,h.snapshot_id)
      WHERE c.catalog=${catalog} AND c.table_name<>'' AND starts_with(c.namespace, ${prefix})
      ORDER BY c.namespace, c.table_name`)
    return Response.json(
      rows.map(({ namespace, table_name, ...stats }) => ({
        catalog,
        namespace,
        table: table_name,
        ...distribution(stats),
      }))
    )
  }

  if (kind === "activity") {
    const params = request.nextUrl.searchParams
    const prefix = params.get("prefix") ?? ""
    const search = params.get("search") ?? ""
    const operation = params.get("operation") ?? ""
    const offset = Number(params.get("offset"))
    if (!Number.isSafeInteger(offset) || offset < 0)
      return new Response(null, { status: 400 })
    const { rows } = await db.execute(sql`
      SELECT c.catalog, c.namespace, c.table_name AS "table",
             s->>'snapshot-id' AS id, s->>'parent-snapshot-id' AS parent,
             (s->>'timestamp-ms')::double precision AS timestamp, s->'summary' AS summary
      FROM local_catalog c CROSS JOIN LATERAL jsonb_array_elements(c.metadata->'metadata'->'snapshots') s
      WHERE c.catalog=${catalog} AND starts_with(c.namespace, ${prefix})
        AND strpos(lower(c.namespace || '.' || c.table_name), lower(${search})) > 0
        ${operation ? sql`AND s->'summary'->>'operation'=${operation}` : sql``}
      ORDER BY timestamp DESC, c.namespace, c.table_name, id
      LIMIT 26 OFFSET ${offset}`)
    return Response.json(rows)
  }

  if (kind === "history") {
    const [, , namespace, table] = path
    const { rows } = await db.execute(sql`
      SELECT extract(epoch FROM observed_at) * 1000 AS time,
             snapshot_count AS snapshots, manifest_count AS manifests
      FROM local_table_history
      WHERE catalog=${catalog} AND namespace=${namespace} AND table_name=${table}
      ORDER BY observed_at DESC LIMIT 180`)
    return Response.json(
      rows.reverse().map((row) => ({ ...row, time: Number(row.time) }))
    )
  }

  if (kind === "distribution") {
    const [, , namespace, table, snapshot] = path
    const {
      rows: [row],
    } = await db.execute(sql`
      SELECT h.snapshot_count, h.manifest_count,
             d.ranges, d.data_file_count, d.position_delete_file_count, d.eq_delete_file_count,
             d.data_file_size_in_bytes, d.position_delete_file_size_in_bytes, d.eq_delete_file_size_in_bytes,
             d.data_file_record_count, d.position_delete_file_record_count, d.eq_delete_file_record_count
      FROM data_distributions d JOIN local_catalog c
        ON (d.catalog_name,d.namespace,d.table_name) = (c.catalog,c.namespace,c.table_name)
      LEFT JOIN local_table_history h ON (h.catalog,h.namespace,h.table_name,h.observed_at,h.snapshot_id)
        = (c.catalog,c.namespace,c.table_name,c.refreshed_at,d.snapshot_id)
      WHERE c.catalog=${catalog} AND c.namespace=${namespace} AND c.table_name=${table}
        AND d.snapshot_id = coalesce(${snapshot ?? null}, c.metadata->'metadata'->>'current-snapshot-id', d.snapshot_id)
      ORDER BY d.updated_at DESC, d.id DESC LIMIT 1`)
    if (!row) return missing()
    return Response.json(distribution(row))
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
  return response.headers["x-manifest-count"]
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
  async function countManifests(key: string): Promise<number> {
    const response = await read(`manifest/${key}?count`)
    const { count } = await response.json()
    if (!Number.isInteger(count)) throw new Error("Missing manifest count")
    return count
  }
  async function refreshTable([namespace, table]: TableKey) {
    const ns = encodeURIComponent(namespace)
    const id = encodeURIComponent(table)
    const metadata = await (await read(`${root}/${ns}/tables/${id}`)).text()
    const { metadata: details } = require("json-bigint")({
      storeAsString: true,
    }).parse(metadata)
    const snapshot = details["current-snapshot-id"]
    let manifestCount = 0
    if (snapshot && snapshot !== -1) {
      const key = `${catalogId}/${ns}/${id}/${snapshot}`
      const count = await refreshDistribution(
        new URL(`${base}/distribution/${key}`)
      )
      // A cached distribution skips the scan. Read only the manifest list in that case.
      manifestCount = count == null ? await countManifests(key) : Number(count)
    }
    await db.execute(sql`WITH updated AS (
      UPDATE local_catalog SET metadata=${metadata}::jsonb - 'config' - 'storage-credentials', refreshed_at=now()
      WHERE catalog=${catalog} AND namespace=${namespace} AND table_name=${table}
      RETURNING catalog, namespace, table_name, refreshed_at
    ) INSERT INTO local_table_history (catalog, namespace, table_name, observed_at, snapshot_id, snapshot_count, manifest_count)
      SELECT catalog, namespace, table_name, refreshed_at, ${String(snapshot ?? -1)},
        ${details.snapshots?.length ?? 0}, ${manifestCount} FROM updated`)
  }
  try {
    if (path.length === 2 && path[1] === "bulk") {
      const { rows } = await db.execute<{
        namespace: string
        table_name: string
        location: string | null
        missing_count_for: string | null
      }>(sql`
        SELECT c.namespace, c.table_name, c.metadata->>'metadata-location' AS location,
               CASE WHEN h.manifest_count IS NULL THEN h.snapshot_id END AS missing_count_for
        FROM local_catalog c LEFT JOIN local_table_history h
          ON (h.catalog,h.namespace,h.table_name,h.observed_at) = (c.catalog,c.namespace,c.table_name,c.refreshed_at)
        WHERE c.catalog=${catalog} AND c.table_name<>''
        ORDER BY c.namespace, c.table_name`)
      if (bulk && bulk.done < bulk.total) return Response.json(bulk)
      const retryFailed = request.nextUrl.searchParams.has("retry")
      if (retryFailed && !bulk?.failed.length) return missing()
      const retry = retryFailed ? bulk : null
      const cached = new Map(
        rows.map((row) => [`${row.namespace}/${row.table_name}`, row])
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
      async function refreshIfNeeded([namespace, name]: TableKey) {
        const row = cached.get(`${namespace}/${name}`)
        if (!row?.location) return refreshTable([namespace, name])
        let listing = listings.get(namespace)
        if (!listing) {
          listing = read(
            `catalogs/${catalogId}/metadata-locations/${encodeURIComponent(namespace)}`
          ).then((response) => response.json())
          listings.set(namespace, listing)
        }
        if ((await listing)[name] !== row.location)
          return refreshTable([namespace, name])
        if (row.missing_count_for) {
          const count = await countManifests(
            `${catalogId}/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/${row.missing_count_for}`
          )
          await db.execute(sql`UPDATE local_table_history SET manifest_count=${count}
            WHERE catalog=${catalog} AND namespace=${namespace} AND table_name=${name}
              AND snapshot_id=${row.missing_count_for} AND manifest_count IS NULL`)
        } else progress.skipped++
      }
      const queue = tables.values()
      async function worker() {
        for (const table of queue) {
          try {
            await refreshIfNeeded(table)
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
