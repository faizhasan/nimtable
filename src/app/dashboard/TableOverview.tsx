import { useMemo, useState } from "react"
import Link from "next/link"
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react"
import { getOptimizationRecommendation } from "@/components/table/file-distribution"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { formatBytes } from "@/lib/utils"
import type { OverviewTable } from "./dashboard-health"

const columns = {
  table: "Table",
  size: "Total size",
  snapshots: "Snapshots",
  state: "Optimization",
  files: "Data files",
  average: "Avg. file",
  deletes: "Delete files",
  manifests: "Manifests",
} as const
type Column = keyof typeof columns
const pageSize = 10

function summarize(t: OverviewTable) {
  const rec = getOptimizationRecommendation(t)
  const files = t.dataFileCount
  return {
    catalog: t.catalog,
    namespace: t.namespace,
    table: t.table,
    size:
      files == null
        ? null
        : t.dataFileSizeInBytes +
          t.eqDeleteFileSizeInBytes +
          t.positionDeleteFileSizeInBytes,
    snapshots: t.snapshotCount,
    state:
      files == null ? "Unknown" : rec.shouldOptimize ? "Compact" : "No action",
    reason: rec.recommendations.join("\n") || "No compaction recommended",
    files,
    average: files ? t.dataFileSizeInBytes / files : null,
    deletes:
      files == null ? null : t.eqDeleteFileCount + t.positionDeleteFileCount,
    manifests: t.manifestCount,
  }
}

export function TableOverview({ tables }: { tables: OverviewTable[] }) {
  const rows = useMemo(() => tables.map(summarize), [tables])
  const namespaces = [...new Set(rows.map((r) => r.namespace))].sort()
  const [search, setSearch] = useState("")
  const [namespace, setNamespace] = useState("")
  const [state, setState] = useState("")
  const [sort, setSort] = useState<Column>("size")
  const [desc, setDesc] = useState(true)
  const [page, setPage] = useState(0)
  const term = search.trim().toLowerCase()
  const matches = rows.filter(
    (r) =>
      (!namespace || r.namespace === namespace) &&
      (!state || state === r.state) &&
      `${r.catalog}.${r.namespace}.${r.table}`.toLowerCase().includes(term)
  )
  matches.sort((a, b) => {
    const x = a[sort],
      y = b[sort]
    if (x == null) return y == null ? 0 : 1
    if (y == null) return -1
    const order =
      typeof x === "number" ? x - Number(y) : x.localeCompare(String(y))
    return desc ? -order : order
  })
  const start =
    Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1)) *
    pageSize
  const visible = matches.slice(start, start + pageSize)
  const keys = (Object.keys(columns) as Column[]).filter(
    (k) => k !== "manifests" || rows.some((r) => r.manifests != null)
  )
  const selectStyle =
    "h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm"
  return (
    <section
      aria-label="Tables"
      className="rounded-lg border bg-card shadow-sm"
    >
      <div
        className="flex flex-wrap items-center gap-3 border-b p-4"
        onChange={() => setPage(0)}
      >
        <h2 className="mr-auto text-base font-medium">
          Tables{" "}
          <span className="ml-1 text-sm font-normal text-muted-foreground">
            {matches.length} of {rows.length}
          </span>
        </h2>
        <div className="relative">
          <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search tables"
            className="h-9 pl-9"
            placeholder="Table or namespace"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Namespace"
          className={`${selectStyle} w-72`}
          title={namespace || "All namespaces"}
          value={namespace}
          onChange={(e) => setNamespace(e.target.value)}
        >
          <option value="">All namespaces</option>
          {namespaces.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <select
          aria-label="Optimization"
          className={selectStyle}
          value={state}
          onChange={(e) => setState(e.target.value)}
        >
          <option value="">All optimization states</option>
          <option value="Compact">Compaction recommended</option>
          <option>No action</option>
          <option>Unknown</option>
        </select>
        {(search || namespace || state) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("")
              setNamespace("")
              setState("")
              setPage(0)
            }}
          >
            Clear filters
          </Button>
        )}
      </div>
      <Table className="whitespace-nowrap tabular-nums">
        <TableHeader className="bg-muted/40">
          <TableRow>
            {keys.map((k) => {
              const Icon = sort !== k ? ArrowUpDown : desc ? ArrowDown : ArrowUp
              return (
                <TableHead
                  key={k}
                  className="h-10 px-3"
                  aria-sort={
                    sort !== k ? "none" : desc ? "descending" : "ascending"
                  }
                >
                  <button
                    className={`flex w-full items-center gap-1 text-xs hover:text-foreground ${sort === k ? "text-foreground" : ""} ${k === "table" || k === "state" ? "" : "justify-end"}`}
                    onClick={() => {
                      setDesc(
                        sort === k ? !desc : k !== "table" && k !== "state"
                      )
                      setSort(k)
                      setPage(0)
                    }}
                  >
                    {columns[k]}
                    <Icon className="size-3" />
                  </button>
                </TableHead>
              )
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((r) => {
            const { catalog, namespace, table } = r
            const params = new URLSearchParams({ catalog, namespace, table })
            return (
              <TableRow key={params.toString()}>
                {keys.map((k) => {
                  if (k === "table")
                    return (
                      <TableCell key={k} className="px-3 py-2">
                        <Link
                          prefetch={false}
                          href={`/data/tables/table?${params}`}
                          className="block w-fit max-w-72 hover:underline"
                          title={`${catalog}.${namespace}.${table}`}
                        >
                          <div className="truncate font-medium text-primary">
                            {table}
                          </div>
                          <div className="truncate text-xs text-muted-foreground">
                            {process.env.NEXT_PUBLIC_LOCAL_CATALOG
                              ? namespace
                              : `${catalog}.${namespace}`}
                          </div>
                        </Link>
                      </TableCell>
                    )
                  if (k === "state")
                    return (
                      <TableCell key={k} className="px-3 py-2">
                        <Badge
                          variant="outline"
                          title={
                            r.files == null
                              ? "Refresh this table to load metrics"
                              : r.reason
                          }
                          className={
                            r.state === "Compact"
                              ? "border-amber-500/30 bg-amber-500/10 font-medium text-amber-700 dark:text-amber-300"
                              : "font-normal text-muted-foreground"
                          }
                        >
                          {r.state === "Compact" ? "Recommended" : r.state}
                        </Badge>
                      </TableCell>
                    )
                  const value = r[k]
                  return (
                    <TableCell key={k} className="px-3 py-2 text-right">
                      {value == null
                        ? "—"
                        : k === "size" || k === "average"
                          ? formatBytes(value)
                          : value.toLocaleString()}
                    </TableCell>
                  )
                })}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      {!visible.length && (
        <p
          role="status"
          className="p-8 text-center text-sm text-muted-foreground"
        >
          {rows.length
            ? "No tables match these filters."
            : "No tables in this selection."}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground">
        <span className="mr-auto">
          Total size includes current data and delete files. Optimization is a
          recommendation.
        </span>
        {visible.length > 0 && (
          <span>
            {start + 1}–{start + visible.length} of {matches.length}
          </span>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={!start}
          onClick={() => setPage(start / pageSize - 1)}
        >
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={start + pageSize >= matches.length}
          onClick={() => setPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </section>
  )
}
