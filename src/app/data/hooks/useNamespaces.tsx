import { queryOptions, useQueries } from "@tanstack/react-query"

import { listTableNames, loadNamespaceChildren } from "@/lib/data-loader"

export interface Namespace {
  id: string
  name: string
  catalog: string
  tableCount?: number
  tables: string[]
}

export function namespacePrefix(catalog: string) {
  return queryOptions({
    queryKey: ["namespace-prefix", catalog],
    queryFn: () => localStorage.getItem(`namespace-prefix:${catalog}`) || "",
    staleTime: Infinity,
  })
}

export function namespaceList(
  catalog: string,
  prefix?: string,
  parent?: string
) {
  return queryOptions({
    queryKey: [
      "namespaces",
      catalog,
      "children",
      parent,
      parent ? undefined : prefix,
    ],
    queryFn: () => loadNamespaceChildren(catalog, parent, prefix),
  })
}

export function tableList(catalog: string, namespace: string) {
  return queryOptions({
    queryKey: ["namespaces", catalog, "tables", namespace],
    queryFn: ({ signal }) => listTableNames(catalog, namespace, signal),
  })
}

export function useNamespaces(catalogs: string[], selectedNamespace = "all") {
  const prefixes = useQueries({ queries: catalogs.map(namespacePrefix) })
  const namespaceQueries = useQueries({
    queries: catalogs.map((catalog, index) => ({
      ...namespaceList(catalog, prefixes[index].data),
      enabled: !!catalog && !prefixes[index].isPending,
    })),
  })

  const roots = namespaceQueries.flatMap((query, index) =>
    (query.data ?? []).map((ns) => ({
      id: ns.name,
      name: ns.shortName,
      catalog: catalogs[index],
    }))
  )
  const lists = useQueries({
    queries: roots.map(({ catalog, id, name }) => ({
      ...tableList(catalog, id),
      enabled: selectedNamespace === "all" || selectedNamespace === name,
    })),
  })

  return {
    namespaces: roots.map((root, index) => ({
      ...root,
      tables: lists[index].data ?? [],
      tableCount: lists[index].data?.length,
      failed: lists[index].isError,
    })),
    isLoading:
      prefixes.some((query) => query.isPending) ||
      namespaceQueries.some((query) => query.isLoading) ||
      lists.some((query) => query.isLoading),
    error:
      namespaceQueries.some((query) => query.error) ||
      lists.some((query) => query.error),
  }
}
