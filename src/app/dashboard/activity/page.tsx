"use client"

import { useQueries, useQuery } from "@tanstack/react-query"
import { ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react"
import Link from "next/link"
import { useContext, useEffect, useState } from "react"
import { namespacePrefix } from "@/app/data/hooks/useNamespaces"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { loadTableData } from "@/lib/data-loader"
import { formatDate } from "@/lib/format"
import { formatBytes } from "@/lib/utils"
import { OverviewContext } from "../OverviewProvider"

const local = process.env.NEXT_PUBLIC_LOCAL_CATALOG ?? ""
const pageSize = 25
const colors: Record<string, string> = {
  append: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  overwrite: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  delete: "bg-rose-500/10 text-rose-700 dark:text-rose-300",
  replace: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
}

type Activity = {
  catalog: string
  namespace: string
  table: string
  id: string
  parent?: string
  timestamp: number
  summary?: Record<string, string>
}

function useActivity(search: string, operation: string, offset: number) {
  const { tables, isLoading, error } = useContext(OverviewContext)
  const prefix = useQuery({ ...namespacePrefix(local), enabled: !!local })
  const page = useQuery<Activity[]>({
    queryKey: [
      "snapshot-activity",
      local,
      prefix.data,
      search,
      operation,
      offset,
    ],
    enabled: !!local && prefix.isSuccess,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        search,
        operation,
        prefix: prefix.data ?? "",
        offset: String(offset),
      })
      const response = await fetch(
        `/acc-api/local/activity/${encodeURIComponent(local)}?${params}`,
        { signal }
      )
      if (!response.ok) throw new Error("Could not load snapshot activity")
      return response.json()
    },
  })
  const remote = useQueries({
    queries: tables.flatMap((t) => {
      if (!t || !`${t.namespace}.${t.table}`.toLowerCase().includes(search))
        return []
      const { catalog, namespace, table } = t
      return [
        {
          queryKey: ["tableData", catalog, namespace, table],
          queryFn: () => loadTableData(catalog, namespace, table),
          select: ({ metadata }: Awaited<ReturnType<typeof loadTableData>>) =>
            (metadata.snapshots ?? []).map((s) => ({
              catalog,
              namespace,
              table,
              id: s["snapshot-id"],
              parent: s["parent-snapshot-id"],
              timestamp: s["timestamp-ms"],
              summary: s.summary,
            })),
        },
      ]
    }),
  })
  if (local)
    return {
      rows: page.data ?? [],
      prefix: prefix.data,
      loading: page.isPending,
      failed: prefix.isError || page.isError,
    }
  const rows = remote
    .flatMap((q) => q.data ?? [])
    .filter((row) => !operation || row.summary?.operation === operation)
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(offset, offset + pageSize + 1)
  return {
    rows,
    loading: isLoading || remote.some((q) => q.isLoading),
    failed: error || remote.some((q) => q.isError),
  }
}

function Change({
  added,
  removed,
  format = (n) => n.toLocaleString(),
}: {
  added?: string
  removed?: string
  format?: (n: number) => string
}) {
  return (
    <div className="text-right tabular-nums">
      {added != null && (
        <div className="text-emerald-700 dark:text-emerald-300">
          +{format(Number(added))}
        </div>
      )}
      {removed != null && (
        <div className="text-rose-700 dark:text-rose-300">
          −{format(Number(removed))}
        </div>
      )}
      {added == null && removed == null && (
        <span className="text-muted-foreground">—</span>
      )}
    </div>
  )
}

const columns =
  "grid grid-cols-[minmax(200px,1fr)_125px_95px_135px_110px_16px] items-center gap-4 px-5"

function SnapshotRow({ activity }: { activity: Activity }) {
  const { catalog, namespace, table, id, parent, timestamp } = activity
  const s = activity.summary ?? {}
  const operation = s.operation || "unknown"
  const params = new URLSearchParams({ catalog, namespace, table })
  const count = (key: string) =>
    s[key] == null ? null : Number(s[key]).toLocaleString()
  const fields = [
    ["Snapshot ID", id],
    ["Parent snapshot", parent],
    ["Committed", new Date(timestamp).toLocaleString()],
    [
      "Engine",
      [s["engine-name"], s["engine-version"]].filter(Boolean).join(" ") ||
        "Not reported",
    ],
    ["Iceberg version", s["iceberg-version"]],
    ["Application ID", s["spark.app.id"] ?? s["app-id"]],
    ["Changed partitions", count("changed-partition-count")],
    ["Delete files added", count("added-delete-files")],
    ["Delete files removed", count("removed-delete-files")],
    ["Manifests created", count("manifests-created")],
    ["Manifests replaced", count("manifests-replaced")],
    ["Total data files", count("total-data-files")],
    ["Total records", count("total-records")],
    [
      "Total file size",
      s["total-files-size"] != null
        ? formatBytes(Number(s["total-files-size"]))
        : null,
    ],
  ]
  return (
    <details className="group">
      <summary
        className={`${columns} list-none cursor-pointer py-3 text-sm hover:bg-muted/50 group-open:bg-muted/50 [&::-webkit-details-marker]:hidden`}
      >
        <div className="min-w-0">
          <div title={table} className="truncate font-medium">
            {table}
          </div>
          <div
            title={`${catalog}.${namespace}`}
            className="truncate text-xs text-muted-foreground"
          >
            {catalog}.{namespace}
          </div>
        </div>
        <div>
          <Badge
            variant="outline"
            className={`border-transparent capitalize ${colors[operation] ?? ""}`}
          >
            {operation}
          </Badge>
          <div
            className="mt-1 text-xs text-muted-foreground"
            title={new Date(timestamp).toLocaleString()}
          >
            {formatDate(timestamp)}
          </div>
        </div>
        <Change
          added={s["added-data-files"]}
          removed={s["deleted-data-files"]}
        />
        <Change added={s["added-records"]} removed={s["deleted-records"]} />
        <Change
          added={s["added-files-size"]}
          removed={s["removed-files-size"]}
          format={formatBytes}
        />
        <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" />
      </summary>
      <div className="bg-muted/30 px-5 py-4 text-sm">
        <dl className="grid grid-cols-3 gap-4">
          {fields.map(
            ([label, value]) =>
              value != null && (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              )
          )}
        </dl>
        <Link
          prefetch={false}
          href={`/data/tables/table?${params}`}
          className="mt-4 inline-block font-medium text-primary hover:underline"
        >
          View table →
        </Link>
      </div>
    </details>
  )
}

function Results({ search, operation }: { search: string; operation: string }) {
  const [offset, setOffset] = useState(0)
  const { rows, loading, failed, prefix } = useActivity(
    search,
    operation,
    offset
  )
  return (
    <div className="rounded-lg border bg-card shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
        <div>
          <h2 className="font-semibold">Snapshot activity</h2>
          <p className="text-xs text-muted-foreground">
            {prefix && `${prefix}* · `}Added (+) and removed (−) by each commit
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {!!rows.length && (
            <span>
              {offset + 1}–{offset + Math.min(rows.length, pageSize)}
            </span>
          )}
          <Button
            aria-label="Previous page"
            size="icon"
            variant="outline"
            className="size-8"
            disabled={!offset}
            onClick={() => setOffset(offset - pageSize)}
          >
            <ChevronLeft />
          </Button>
          <Button
            aria-label="Next page"
            size="icon"
            variant="outline"
            className="size-8"
            disabled={rows.length <= pageSize}
            onClick={() => setOffset(offset + pageSize)}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
      {failed && (
        <p role="alert" className="p-5 text-sm text-destructive">
          Could not load all snapshot activity. Reload to try again.
        </p>
      )}
      {loading && !failed ? (
        <p
          role="status"
          className="p-8 text-center text-sm text-muted-foreground"
        >
          Loading snapshots…
        </p>
      ) : rows.length ? (
        <div className="overflow-x-auto">
          <div className="min-w-[820px] divide-y">
            <div
              className={`${columns} bg-table-header py-2 text-xs text-muted-foreground`}
            >
              <span>Table</span>
              <span>Operation</span>
              <span className="text-right">Data files</span>
              <span className="text-right">Records</span>
              <span className="text-right">File size</span>
            </div>
            {rows.slice(0, pageSize).map((row: Activity) => (
              <SnapshotRow
                key={`${row.catalog}/${row.namespace}/${row.table}/${row.id}`}
                activity={row}
              />
            ))}
          </div>
        </div>
      ) : (
        !failed && (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {search || operation
              ? "No snapshots match these filters."
              : "No snapshots available."}
          </p>
        )
      )}
    </div>
  )
}

export default function ActivityPage() {
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [operation, setOperation] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim().toLowerCase()), 250)
    return () => clearTimeout(timer)
  }, [input])
  return (
    <div className="mx-auto max-w-7xl space-y-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-52 flex-1">
          <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search tables and namespaces"
            placeholder="Search tables and namespaces"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="bg-card pl-9"
          />
        </div>
        <div className="flex flex-wrap gap-1 rounded-lg border bg-card p-1">
          {["", ...Object.keys(colors)].map((op) => (
            <Button
              key={op}
              size="sm"
              variant={op === operation ? "default" : "ghost"}
              className="h-8 capitalize"
              aria-pressed={op === operation}
              onClick={() => setOperation(op)}
            >
              {op || "All"}
            </Button>
          ))}
        </div>
      </div>
      <Results
        key={`${operation}:${search}`}
        search={search}
        operation={operation}
      />
    </div>
  )
}
