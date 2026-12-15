import { DistributionItem, getFileDistribution } from "@/lib/data-loader"
import { useQueries } from "@tanstack/react-query"
import { useState } from "react"
import { Namespace, useNamespaces } from "./useNamespaces"
import { useCatalogs } from "./useCatalogs"

export interface Table {
  table: string
  catalog: string
  namespace: string
  ranges: {
    [range: string]: DistributionItem
  }
  dataFileCount: number
  positionDeleteFileCount: number
  eqDeleteFileCount: number
  dataFileSizeInBytes: number
  positionDeleteFileSizeInBytes: number
  eqDeleteFileSizeInBytes: number
  dataFileRecordCount: number
  positionDeleteFileRecordCount: number
  eqDeleteFileRecordCount: number
}

export function tableNames(namespaces: Namespace[]) {
  return namespaces.flatMap(({ catalog, name, tables }) =>
    tables.map((table) => ({ table, namespace: name, catalog }))
  )
}

export function useTableDistributions(names: ReturnType<typeof tableNames>) {
  return useQueries({
    queries: names.map(({ catalog, namespace, table }) => ({
      queryKey: ["tables", catalog, namespace, table],
      queryFn: async ({ signal }: { signal: AbortSignal }) => ({
        ...(await getFileDistribution(
          catalog,
          namespace,
          table,
          undefined,
          signal
        )),
        catalog,
        namespace,
        table,
      }),
    })),
  })
}

export const useAllTables = ({ deferLargeScan = false, catalog = "" } = {}) => {
  const {
    catalogs,
    isLoading: isLoadingCatalogs,
    refetch: refetchCatalogs,
  } = useCatalogs()

  const {
    namespaces,
    isLoading: isLoadingNamespaces,
    error,
  } = useNamespaces(catalog ? [catalog] : catalogs)
  const isLoading = isLoadingCatalogs || isLoadingNamespaces
  const names = tableNames(namespaces)
  const [requested, setRequested] = useState(false)
  const deferred = deferLargeScan && names.length > 100 && !requested
  const tablesQueries = useTableDistributions(
    isLoading || deferred ? [] : names
  )

  const tables = tablesQueries
    .map((query) => {
      return query.data
    })
    .filter((table) => table !== undefined)

  return {
    tables,
    namespaces,
    tableCount: names.length,
    loadStats: deferred ? () => setRequested(true) : undefined,
    isLoading,
    isFileDistributionLoading: tablesQueries.some((query) => query.isLoading),
    error: error || tablesQueries.some((query) => query.error),
    refetchCatalogs,
  }
}
