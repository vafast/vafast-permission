import { filterRoutes } from 'vafast'
import { normalizeRequirement, parsePermissionConfig } from './match.js'
import type {
  PermissionDefinition,
  PermissionTreeNode,
} from './types.js'

function extractCategory(path: string): string {
  const segments = path.split('/').filter(Boolean)
  return segments[0] || 'unknown'
}

/**
 * 收集所有声明了 permission 的路由（扁平列表，按 key 展开）
 *
 * 一条路由若为 anyOf/allOf，会展开为多条定义（共享 name/path）。
 */
export function getAllPermissionDefinitions(
  pathPrefix = '',
): PermissionDefinition[] {
  let routes: Array<Record<string, unknown>>
  try {
    routes = filterRoutes('permission') as Array<Record<string, unknown>>
  } catch {
    return []
  }

  const result: PermissionDefinition[] = []

  for (const route of routes) {
    const requirement = parsePermissionConfig(route.permission)
    if (!requirement) continue

    const { keys } = normalizeRequirement(requirement)
    const path = typeof route.path === 'string' ? route.path : ''
    let categoryPath = path
    if (pathPrefix && categoryPath.startsWith(pathPrefix)) {
      categoryPath = categoryPath.slice(pathPrefix.length) || '/'
    }
    const category = extractCategory(categoryPath)

    for (const key of keys) {
      result.push({
        key,
        name: typeof route.name === 'string' ? route.name : key,
        description: typeof route.description === 'string' ? route.description : '',
        category,
        categoryName: undefined,
        method: typeof route.method === 'string' ? route.method : '',
        path,
      })
    }
  }

  return result
}

/**
 * 按 category 分组
 */
export function getPermissionsByCategory(
  pathPrefix = '',
): Record<string, PermissionDefinition[]> {
  const all = getAllPermissionDefinitions(pathPrefix)
  const map: Record<string, PermissionDefinition[]> = {}
  for (const item of all) {
    if (!map[item.category]) map[item.category] = []
    map[item.category].push(item)
  }
  return map
}

/**
 * 从权限 key 列表构建级联树（角色授权 UI）
 *
 * @example
 * buildPermissionTree(['billing.points.adjust', 'billing.points.read', 'users.invite'])
 */
export function buildPermissionTree(
  keys: readonly string[],
  definitions?: readonly PermissionDefinition[],
): PermissionTreeNode[] {
  const defMap = new Map<string, PermissionDefinition[]>()
  if (definitions) {
    for (const def of definitions) {
      const list = defMap.get(def.key) ?? []
      list.push(def)
      defMap.set(def.key, list)
    }
  }

  interface MutableNode {
    key: string
    path: string
    childMap: Map<string, MutableNode>
    permissions: PermissionDefinition[]
  }

  const root = new Map<string, MutableNode>()

  for (const key of keys) {
    if (!key || key === '*') continue
    const segments = key.split('.').filter(Boolean)
    if (segments.length === 0) continue

    let map = root
    let fullPath = ''

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]!
      fullPath = fullPath ? `${fullPath}.${segment}` : segment
      let node = map.get(segment)
      if (!node) {
        node = {
          key: segment,
          path: fullPath,
          childMap: new Map(),
          permissions: [],
        }
        map.set(segment, node)
      }
      if (i === segments.length - 1) {
        const defs = defMap.get(key) ?? [
          {
            key,
            name: key,
            description: '',
            category: segments[0]!,
            method: '',
            path: '',
          },
        ]
        for (const def of defs) {
          const exists = node.permissions.some(
            (p) =>
              p.key === def.key &&
              p.path === def.path &&
              p.method === def.method,
          )
          if (!exists) {
            node.permissions.push(def)
          }
        }
      }
      map = node.childMap
    }
  }

  function toTree(map: Map<string, MutableNode>): PermissionTreeNode[] {
    return [...map.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((n) => ({
        key: n.key,
        path: n.path,
        children: toTree(n.childMap),
        permissions: n.permissions,
      }))
  }

  return toTree(root)
}

/**
 * 从路由 registry 构建权限级联树
 */
export function getPermissionCatalog(pathPrefix = ''): PermissionTreeNode[] {
  const defs = getAllPermissionDefinitions(pathPrefix)
  const keys = [...new Set(defs.map((d) => d.key))]
  return buildPermissionTree(keys, defs)
}
