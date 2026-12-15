import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import type { LoadTableResult } from "@/lib/data-loader"
import { formatBytes } from "@/lib/utils"

type Observation = { time: number; snapshots: number; manifests: number | null }
type Point = { time: number; value: number | null }

const date = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
})
const percent = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 2,
})

function Metric({
  label,
  points,
  format = (n) => n.toLocaleString(),
  hint,
}: {
  label: string
  points: Point[]
  format?: (value: number) => string
  hint: string
}) {
  const last = points.at(-1)
  const values = points.filter((point) => point.value != null)
  const first = values[0]
  const sameDay =
    last && first && date.format(first.time) === date.format(last.time)
  const tick = (time: number) =>
    sameDay
      ? new Date(time).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      : date.format(time)
  return (
    <div className="min-w-0 rounded-lg border bg-card p-4 shadow-sm">
      <div className="text-xs font-medium text-muted-foreground" title={hint}>
        {label}
      </div>
      <div className="mt-1 text-lg font-semibold tabular-nums tracking-tight">
        {last?.value == null ? "—" : format(last.value)}
      </div>
      {values.length > 1 && last ? (
        <div className="mt-2 text-primary">
          <ResponsiveContainer width="100%" height={54}>
            <AreaChart
              data={points}
              margin={{ top: 5, bottom: 4, left: 2, right: 2 }}
            >
              <XAxis
                hide
                dataKey="time"
                type="number"
                domain={["dataMin", "dataMax"]}
              />
              <YAxis hide domain={["auto", "auto"]} />
              <Tooltip
                labelFormatter={(time) =>
                  new Date(Number(time)).toLocaleString()
                }
                formatter={(value) => [format(Number(value)), label]}
                contentStyle={{
                  fontSize: 11,
                  color: "var(--foreground)",
                  background: "var(--card)",
                  borderRadius: 6,
                }}
                itemStyle={{ color: "var(--foreground)" }}
                isAnimationActive={false}
              />
              <Area
                dataKey="value"
                stroke="currentColor"
                strokeWidth={1.75}
                fill="currentColor"
                fillOpacity={0.08}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
          <div className="flex justify-between text-[10px] text-muted-foreground">
            <span>{tick(first.time)}</span>
            <span>{tick(last.time)}</span>
          </div>
        </div>
      ) : (
        last?.value == null && (
          <p className="mt-3 text-xs text-muted-foreground">
            {label === "Manifests"
              ? "Refresh to count manifests"
              : "No cached value"}
          </p>
        )
      )}
    </div>
  )
}

function snapshotMetrics(metadata: LoadTableResult["metadata"]) {
  const byId = new Map(metadata.snapshots?.map((s) => [s["snapshot-id"], s]))
  const current = byId.get(metadata["current-snapshot-id"] ?? "")
  const log = metadata["snapshot-log"]?.slice(-180) ?? []
  if (current && log.at(-1)?.["snapshot-id"] !== current["snapshot-id"])
    log.push(current)
  return log.map((entry) => {
    const summary = byId.get(entry["snapshot-id"])?.summary
    const metric = (key: string) =>
      summary?.[key] == null ? null : Number(summary[key])
    const bytes = metric("total-files-size")
    const files = metric("total-data-files")
    const deletes = metric("total-delete-files")
    const total = files != null && deletes != null ? files + deletes : null
    return {
      time: entry["timestamp-ms"],
      bytes,
      files,
      deletes,
      records: metric("total-records"),
      average: total && bytes != null ? bytes / total : null,
      ratio: files && deletes != null ? deletes / files : null,
    }
  })
}

export function TableHealth({
  catalog,
  namespace,
  table,
  metadata,
}: {
  catalog: string
  namespace: string
  table: string
  metadata: LoadTableResult["metadata"]
}) {
  const { data: history = [], isError } = useQuery<Observation[]>({
    queryKey: ["table-history", catalog, namespace, table],
    queryFn: async ({ signal }) => {
      const key = [catalog, namespace, table].map(encodeURIComponent).join("/")
      const response = await fetch(`/acc-api/local/history/${key}`, { signal })
      if (!response.ok) throw new Error("Cannot read local table history")
      return response.json()
    },
  })
  const samples = useMemo(() => snapshotMetrics(metadata), [metadata])
  const series = (key: keyof (typeof samples)[number]) =>
    samples.map((s) => ({ time: s.time, value: s[key] }))
  return (
    <section aria-label="Table health" className="@container space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">Table health</h3>
        <span className="text-xs text-muted-foreground">
          {isError
            ? "Local refresh history unavailable"
            : `Trends from ${samples.length} cached snapshot${samples.length === 1 ? "" : "s"} · Snapshot and manifest counts recorded at refresh`}
        </span>
      </div>
      <div className="grid gap-3 @sm:grid-cols-2 @3xl:grid-cols-4">
        <Metric
          label="Total file size"
          points={series("bytes")}
          format={formatBytes}
          hint="Total bytes in data and delete files"
        />
        <Metric
          label="Physical records"
          points={series("records")}
          hint="Data file records before applying deletes"
        />
        <Metric
          label="Data files"
          points={series("files")}
          hint="Active data files"
        />
        <Metric
          label="Avg file size"
          points={series("average")}
          format={formatBytes}
          hint="Total bytes divided by data and delete files"
        />
        <Metric
          label="Snapshots"
          points={history.map((h) => ({ time: h.time, value: h.snapshots }))}
          hint="Snapshots retained at each local refresh"
        />
        <Metric
          label="Manifests"
          points={history.map((h) => ({ time: h.time, value: h.manifests }))}
          hint="Data and delete manifests in the current snapshot at each refresh"
        />
        <Metric
          label="Delete files"
          points={series("deletes")}
          hint="Position and equality delete files"
        />
        <Metric
          label="Delete ratio"
          points={series("ratio")}
          format={percent.format}
          hint="Delete files divided by data files"
        />
      </div>
    </section>
  )
}
