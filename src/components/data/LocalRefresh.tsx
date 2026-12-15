"use client"

import {
  QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/hooks/use-toast"

type TableKey = [string, string]

async function refreshFromGlue(table?: TableKey) {
  const suffix = table ? `/${table.map(encodeURIComponent).join("/")}` : ""
  const response = await fetch(`/acc-api/local/refresh${suffix}`, {
    method: "POST",
  })
  if (!response.ok) throw new Error("Refresh failed")
}

function reloadLocalData(client: QueryClient) {
  return client.invalidateQueries({
    predicate: ({ queryKey }) =>
      [
        "namespaces",
        "tables",
        "tableData",
        "tableInfo",
        "table-metadata",
        "file-distribution",
        "snapshot-distribution",
        "compactionHistory",
      ].includes(String(queryKey[0])),
  })
}

export function LocalRefresh({ table }: { table?: TableKey }) {
  const client = useQueryClient()
  const refresh = useMutation({
    mutationFn: () => refreshFromGlue(table),
    onSuccess: async () => {
      await reloadLocalData(client)
      toast({
        title: table
          ? "Updated table details and file metrics"
          : "Updated namespace and table names",
      })
    },
    onError: () =>
      toast({
        title: "Refresh failed. Kept the local copy.",
        variant: "destructive",
      }),
  })

  return (
    <Button
      size="sm"
      variant="outline"
      disabled={refresh.isPending}
      onClick={() => refresh.mutate()}
    >
      <RefreshCw className={refresh.isPending ? "animate-spin" : ""} />
      {refresh.isPending
        ? "Refreshing…"
        : table
          ? "Refresh table from Glue"
          : "Refresh names from Glue"}
    </Button>
  )
}

type Progress = {
  total: number
  done: number
  failed: TableKey[]
}

export function BulkRefresh({ catalog }: { catalog: string }) {
  const client = useQueryClient()
  const key = ["bulk-refresh", catalog]
  const { data: progress } = useQuery<Progress>({
    queryKey: key,
    enabled: false,
    gcTime: Infinity,
  })
  const running = progress && progress.done < progress.total
  const refresh = useMutation({
    mutationFn: async (retry?: Progress) => {
      let tables = retry?.failed
      if (!tables) {
        const response = await fetch(
          `/acc-api/local/inventory/${encodeURIComponent(catalog)}`
        )
        if (!response.ok) throw new Error("Could not load local table names")
        tables = (await response.json()) as TableKey[]
      }
      const total = retry?.total ?? tables.length
      const queue = tables.values()
      const failed: TableKey[] = []
      let done = total - tables.length
      client.setQueryData(key, { total, done, failed: [] })
      async function worker() {
        for (const table of queue) {
          try {
            await refreshFromGlue(table)
          } catch {
            failed.push(table)
          }
          client.setQueryData(key, { total, done: ++done, failed: [...failed] })
        }
      }
      await Promise.all(Array.from({ length: 6 }, worker))
      await reloadLocalData(client)
    },
    onError: () =>
      toast({
        title: "Could not load local tables. Try again.",
        variant: "destructive",
      }),
  })

  return (
    <div className="mb-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">Local table metadata</h3>
          <p className="text-xs text-muted-foreground" role="status">
            {running
              ? `${progress.done} of ${progress.total} processed · ${progress.failed.length} failed. Keep this tab open.`
              : progress
                ? progress.total === 0
                  ? "Refresh names from Glue first. No local tables found."
                  : `${progress.done - progress.failed.length} updated · ${progress.failed.length} failed`
                : "Update schemas, snapshot history and file metrics for all local tables, across all prefixes."}
          </p>
        </div>
        <div className="flex gap-2">
          {!running && !!progress?.failed.length && (
            <Button
              size="sm"
              variant="outline"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate(progress)}
            >
              Retry failed ({progress.failed.length})
            </Button>
          )}
          <Button
            size="sm"
            disabled={running || refresh.isPending}
            onClick={() => refresh.mutate(undefined)}
          >
            <RefreshCw
              className={running || refresh.isPending ? "animate-spin" : ""}
            />
            {running || refresh.isPending
              ? "Refreshing…"
              : "Refresh all tables from Glue"}
          </Button>
        </div>
      </div>
      {running && (
        <progress
          aria-label="Tables processed"
          className="mt-3 block h-1.5 w-full accent-primary"
          value={progress.done}
          max={progress.total}
        />
      )}
      {!running && !!progress?.failed.length && (
        <details className="mt-3 text-xs">
          <summary className="cursor-pointer">
            Failed tables (previous copies kept)
          </summary>
          <ul className="mt-2 max-h-40 overflow-auto">
            {progress.failed.map(([ns, name]) => (
              <li key={`${ns}/${name}`}>
                {ns}.{name}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
