"use client"

import { OverviewContext } from "./OverviewProvider"
import { TableWatchlist } from "./TableWatchlist"
import { TableOverview } from "./TableOverview"
import { ActivityFeed } from "./ActivityFeed"
import { useContext, useState } from "react"
import { ConnectCatalogStep } from "@/components/onboarding/connect-catalog-step"
import { Button } from "@/components/ui/button"
import { LayoutGrid } from "lucide-react"
import { DashboardKpiGrid } from "./DashboardKpiGrid"
import { DashboardQuickActions } from "./DashboardQuickActions"
import { DashboardRunningJobs } from "./DashboardRunningJobs"
import { DashboardInsights } from "./DashboardInsights"
import { DashboardWhatsChanged } from "./DashboardWhatsChanged"
import { DashboardDataDashboards } from "./DashboardDataDashboards"
import { LocalCatalogWizardModal } from "@/components/onboarding/LocalCatalogWizardModal"
import {
  computeHealthScoreDetails,
  getTablesNeedingCompaction,
} from "./dashboard-health"
import { getScheduledTasks, type ScheduledTask } from "@/lib/client"
import { useQuery } from "@tanstack/react-query"

export default function DashboardPage() {
  const {
    isLoading,
    isFileDistributionLoading,
    tables,
    refresh,
    tableCount,
    loadStats,
    error,
  } = useContext(OverviewContext)
  const [demoOpen, setDemoOpen] = useState(false)
  const local = process.env.NEXT_PUBLIC_LOCAL_CATALOG
  const [showHistory, setShowHistory] = useState(!local)
  const definedTables = tables.filter((t): t is NonNullable<typeof t> =>
    Boolean(t)
  )
  const tablesNeedingCompaction = getTablesNeedingCompaction(definedTables)

  const { data: scheduledTasks } = useQuery<ScheduledTask[]>({
    queryKey: ["scheduled-tasks"],
    queryFn: async () => {
      const response = await getScheduledTasks()
      if (response.error) throw new Error("Failed to fetch scheduled tasks")
      return response.data || []
    },
  })

  const taskFailures = (scheduledTasks ?? []).filter(
    (t) => t.lastRunStatus === "FAILED"
  ).length
  const runningJobs = (scheduledTasks ?? []).filter(
    (t) => t.lastRunStatus === "RUNNING"
  ).length

  const health = computeHealthScoreDetails({
    totalTables: tables.length,
    tablesNeedingCompaction: tablesNeedingCompaction.length,
    failedTasks: taskFailures,
  })

  if (isLoading || isFileDistributionLoading || loadStats || error) {
    return (
      <div className="space-y-6 overflow-auto p-6">
        <DashboardQuickActions />
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-6 text-sm">
          <span role="status">
            {isLoading
              ? "Listing tables…"
              : error
                ? "Some table data is unavailable."
                : loadStats
                  ? `${tableCount} tables. Loading metrics for all tables can take several minutes.`
                  : `Loading metrics for ${tables.length} of ${tableCount} tables…`}
          </span>
          {!isLoading && loadStats && (
            <Button onClick={loadStats}>Load metrics</Button>
          )}
        </div>
        <DashboardRunningJobs />
      </div>
    )
  }

  const missingMetrics = definedTables.filter(
    (t) => t.dataFileCount == null
  ).length
  if (local && (!tables.length || missingMetrics)) {
    return (
      <div className="space-y-6 overflow-auto p-6">
        {missingMetrics > 0 && (
          <p role="status" className="text-sm text-muted-foreground">
            {missingMetrics} tables lack cached file metrics. Refresh them to
            calculate overall health.
          </p>
        )}
        <TableOverview tables={definedTables} />
        <DashboardQuickActions />
        <DashboardRunningJobs />
      </div>
    )
  }

  if (tables.length === 0) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden bg-background">
        <LocalCatalogWizardModal open={demoOpen} onOpenChange={setDemoOpen} />
        {/* Top bar (match Optimization layout style) */}
        <div className="bg-card border-b border-border px-6 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <LayoutGrid className="w-5 h-5 text-card-foreground" />
              <h2 className="text-base font-normal text-card-foreground">
                Overview
              </h2>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="bg-card border-input"
              onClick={() => setDemoOpen(true)}
            >
              Create local Iceberg catalog
            </Button>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect a catalog to start monitoring your Iceberg lakehouse, or
            create a local Iceberg catalog inside Nimtable (Docker container).
          </p>
        </div>

        <div className="flex-1 overflow-auto p-6">
          <div className="mx-auto w-11/12">
            <ConnectCatalogStep
              onSuccess={() => {
                refresh()
              }}
            />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-background">
      {/* Top bar (match Optimization layout style) */}
      <div className="bg-card border-b border-border px-6 py-4">
        <div className="flex items-center gap-2">
          <LayoutGrid className="w-5 h-5 text-card-foreground" />
          <h2 className="text-base font-normal text-card-foreground">
            Overview
          </h2>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {local
            ? `${local} · Cached table metrics`
            : "Welcome back to your Iceberg lakehouse control center"}
        </p>
      </div>

      <div className="flex-1 overflow-auto p-6">
        <div className="w-full space-y-6">
          <DashboardKpiGrid />
          <TableOverview tables={definedTables} />
          <DashboardWhatsChanged
            snapshot={{
              healthScore: health.score,
              totalTables: tables.length,
              needsCompaction: tablesNeedingCompaction.length,
              taskFailures,
              runningJobs,
              totalDataBytes: definedTables.reduce(
                (s, t) => s + (t.dataFileSizeInBytes || 0),
                0
              ),
              totalDataRecords: definedTables.reduce(
                (s, t) => s + (t.dataFileRecordCount || 0),
                0
              ),
            }}
          />
          {showHistory ? (
            <DashboardDataDashboards />
          ) : (
            <Button variant="outline" onClick={() => setShowHistory(true)}>
              Load snapshot trends, activity and watchlist
            </Button>
          )}
          <DashboardQuickActions />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <DashboardInsights />
            </div>
            <div className="lg:col-span-1">
              <DashboardRunningJobs />
            </div>
          </div>
          {showHistory && <ActivityFeed />}
          {showHistory && <TableWatchlist />}
        </div>
      </div>
    </div>
  )
}
