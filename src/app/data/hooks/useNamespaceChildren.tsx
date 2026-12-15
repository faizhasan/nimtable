import { useQuery } from "@tanstack/react-query"

import { namespaceList, namespacePrefix, tableList } from "./useNamespaces"

export function useNamespaceChildren(
  catalog: string,
  namespace?: string,
  open = true
) {
  const prefix = useQuery(namespacePrefix(catalog))
  const namespaces = useQuery({
    ...namespaceList(catalog, prefix.data, namespace),
    enabled: open && !!catalog && !prefix.isPending,
  })
  const tables = useQuery({
    ...tableList(catalog, namespace || ""),
    enabled: open && !!catalog && !!namespace,
  })
  return {
    data: { namespaces: namespaces.data, tables: tables.data },
    isFetching: namespaces.isFetching || tables.isFetching,
  }
}
