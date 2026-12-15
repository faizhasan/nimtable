import { useQueries } from "@tanstack/react-query"
import { Namespace } from "./hooks/useNamespaces"
import { Table } from "./hooks/useTables"
import { loadTableData } from "@/lib/data-loader"

export const useCatalogStats = (
  catalogs: string[],
  namespaces: Namespace[],
  tables: Table[]
) => {
  // Get table metadata for each table
  const tableMetadataQueries = useQueries({
    queries: tables.map((table) => ({
      queryKey: ["table-metadata", table.catalog, table.namespace, table.table],
      queryFn: () => loadTableData(table.catalog, table.namespace, table.table),
      enabled: !!table.catalog && !!table.namespace && !!table.table,
    })),
  })

  const tableMetadataMap = tableMetadataQueries.reduce(
    (acc, query, index) => {
      if (query.data && tables[index]) {
        const key = `${tables[index].catalog}.${tables[index].namespace}.${tables[index].table}`
        acc[key] = query.data
      }
      return acc
    },
    {} as Record<string, any>
  )

  // Calculate catalog stats
  const catalogStats = catalogs?.reduce(
    (acc, catalog) => {
      const catalogNamespaces = namespaces.filter(
        (ns) => ns.catalog === catalog
      )
      const catalogTables = tables.filter((t) => t.catalog === catalog)
      const totalStorageSize = catalogTables.reduce((sum, table) => {
        return sum + (table.dataFileSizeInBytes || 0)
      }, 0)

      const tableCount = catalogNamespaces.reduce(
        (sum, ns) => sum + ns.tables.length,
        0
      )
      const timestamps = catalogTables.map(
        (t) =>
          tableMetadataMap[`${t.catalog}.${t.namespace}.${t.table}`]
            ?.metadata?.["last-updated-ms"]
      )
      acc[catalog] = {
        namespaceCount: catalogNamespaces.length,
        tableCount,
        storageSize:
          catalogTables.length === tableCount ? totalStorageSize : null,
        lastModified:
          tableCount &&
          timestamps.length === tableCount &&
          timestamps.every(Boolean)
            ? new Date(Math.max(...timestamps))
            : null,
      }
      return acc
    },
    {} as Record<
      string,
      {
        namespaceCount: number
        tableCount: number
        storageSize: number | null
        lastModified: Date | null
      }
    >
  )

  return catalogStats
}
