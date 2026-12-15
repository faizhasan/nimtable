"use client"

import {
  QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { useEffect } from "react"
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
        "table-history",
        "snapshot-activity",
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
  skipped: number
  failed: TableKey[]
}

export function BulkRefresh({ catalog }: { catalog: string }) {
  const client = useQueryClient()
  const key = ["bulk-refresh", catalog]
  const { data: progress, isError } = useQuery<Progress | null>({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const response = await fetch(
        `/acc-api/local/bulk/${encodeURIComponent(catalog)}`,
        { signal }
      )
      if (!response.ok) throw new Error("Could not read refresh status")
      return response.json()
    },
    refetchOnMount: "always",
    refetchInterval: ({ state: { data, status } }) =>
      status === "error" || (data && data.done < data.total) ? 2000 : false,
  })
  const running = progress && progress.done < progress.total
  useEffect(() => {
    if (progress && !running) void reloadLocalData(client)
  }, [client, progress, running])
  const refresh = useMutation({
    mutationFn: async (retry: boolean) => {
      const response = await fetch(
        `/acc-api/local/refresh/bulk${retry ? "?retry" : ""}`,
        { method: "POST" }
      )
      if (!response.ok) throw new Error("Could not start refresh")
      return response.json() as Promise<Progress>
    },
    onSuccess: async (data) => {
      await client.cancelQueries({ queryKey: key })
      client.setQueryData(key, data)
    },
    onError: () =>
      toast({
        title: "Could not start refresh. Try again.",
        variant: "destructive",
      }),
  })

  return (
    <div className="mb-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">Local table metadata</h3>
          <p className="text-xs text-muted-foreground" role="status">
            {isError
              ? "Reconnecting to refresh status…"
              : running
                ? `${progress.done} of ${progress.total} checked · ${progress.skipped} unchanged · ${progress.failed.length} failed. You can close this tab.`
                : progress
                  ? progress.total === 0
                    ? "Refresh names from Glue first. No local tables found."
                    : `${progress.done - progress.skipped - progress.failed.length} updated · ${progress.skipped} unchanged · ${progress.failed.length} failed`
                  : "Check all local tables against Glue and refresh only new or changed tables in the background."}
          </p>
        </div>
        <div className="flex gap-2">
          {!running && !!progress?.failed.length && (
            <Button
              size="sm"
              variant="outline"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate(true)}
            >
              Retry failed ({progress.failed.length})
            </Button>
          )}
          <Button
            size="sm"
            disabled={
              progress === undefined || isError || running || refresh.isPending
            }
            onClick={() => refresh.mutate(false)}
          >
            <RefreshCw
              className={running || refresh.isPending ? "animate-spin" : ""}
            />
            {running || refresh.isPending
              ? "Refreshing…"
              : "Refresh changed tables"}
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
