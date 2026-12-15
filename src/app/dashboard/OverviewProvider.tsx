"use client"
import { useAllTables } from "../data/hooks/useTables"
import { createContext } from "react"
import { usePathname } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { namespacePrefix } from "../data/hooks/useNamespaces"
import type { OverviewTable } from "./dashboard-health"

export const OverviewContext = createContext<{
  tables: (OverviewTable | undefined)[]
  isLoading: boolean
  isFileDistributionLoading: boolean
  tableCount: number
  loadStats?: () => void
  error: boolean
  refresh: () => void
}>({
  tables: [],
  isLoading: true,
  isFileDistributionLoading: false,
  tableCount: 0,
  error: false,
  refresh: () => {},
})

export function LocalDashboardProvider({
  catalog,
  children,
}: {
  catalog: string
  children: React.ReactNode
}) {
  const prefix = useQuery(namespacePrefix(catalog))
  const overview = useQuery<OverviewTable[]>({
    queryKey: ["tables", catalog, { prefix: prefix.data }],
    enabled: prefix.isSuccess,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ prefix: prefix.data ?? "" })
      const response = await fetch(
        `/acc-api/local/overview/${encodeURIComponent(catalog)}?${params}`,
        { signal }
      )
      if (!response.ok) throw new Error("Could not load cached tables")
      return response.json()
    },
  })
  const tables = overview.data ?? []
  return (
    <OverviewContext.Provider
      value={{
        tables,
        tableCount: tables.length,
        isLoading: prefix.isPending || overview.isLoading,
        isFileDistributionLoading: false,
        error: prefix.isError || overview.isError,
        refresh: overview.refetch,
      }}
    >
      {children}
    </OverviewContext.Provider>
  )
}

export function DashboardProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { refetchCatalogs, ...overview } = useAllTables({
    deferLargeScan: pathname === "/dashboard",
  })

  return (
    <OverviewContext.Provider
      value={{
        ...overview,
        refresh: refetchCatalogs,
      }}
    >
      {children}
    </OverviewContext.Provider>
  )
}
