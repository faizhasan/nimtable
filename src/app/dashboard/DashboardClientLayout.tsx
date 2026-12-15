"use client"

import { usePathname } from "next/navigation"

import { DashboardLayout } from "@/components/layouts/dashboard-layout"

import { DashboardProvider, LocalDashboardProvider } from "./OverviewProvider"

function getDashboardTitle(pathname: string): string {
  if (pathname === "/dashboard") return "Dashboard"
  if (pathname.startsWith("/dashboard/activity")) return "Activity Log"
  return "Dashboard"
}

export default function DashboardClientLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const title = getDashboardTitle(pathname)

  const layout = <DashboardLayout title={title}>{children}</DashboardLayout>
  const local = process.env.NEXT_PUBLIC_LOCAL_CATALOG
  if (local) {
    if (pathname === "/dashboard/activity") return layout
    return (
      <LocalDashboardProvider catalog={local}>{layout}</LocalDashboardProvider>
    )
  }
  return <DashboardProvider>{layout}</DashboardProvider>
}
