"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/hooks/use-toast"

export function LocalRefresh({ table }: { table?: [string, string] }) {
  const client = useQueryClient()
  const refresh = useMutation({
    mutationFn: async () => {
      const suffix = table ? `/${table.map(encodeURIComponent).join("/")}` : ""
      const response = await fetch(`/acc-api/local/refresh${suffix}`, {
        method: "POST",
      })
      if (!response.ok) throw new Error("Refresh failed")
    },
    onSuccess: async () => {
      await client.invalidateQueries({
        predicate: ({ queryKey }) =>
          [
            "namespaces",
            "tables",
            "tableData",
            "tableInfo",
            "table-metadata",
            "file-distribution",
            "compactionHistory",
          ].includes(String(queryKey[0])),
      })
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
