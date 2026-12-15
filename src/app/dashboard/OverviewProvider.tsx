"use client"
import { useAllTables } from "../data/hooks/useTables"
import { DistributionData } from "@/lib/data-loader"
import { createContext } from "react"
import { usePathname } from "next/navigation"

export const OverviewContext = createContext<{
  tables: (
    | (DistributionData & { table: string; catalog: string; namespace: string })
    | undefined
  )[]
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
