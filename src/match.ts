import type { PermissionRequirement } from './types.js'

/**
 * 判断单个 grant 是否覆盖 required
 *
 * 规则（与 webhook eventKey 通配一致）：
 * - `*` 匹配一切
 * - 精确相等匹配
 * - `billing.*` 匹配 `billing` 以及 `billing.` 前缀的任意下级
 */
export function matchPermission(grant: string, required: string): boolean {
  if (!grant || !required) return false
  if (grant === '*') return true
  if (grant === required) return true
  if (grant.endsWith('.*')) {
    const prefix = grant.slice(0, -2)
    if (!prefix) return true
    return required === prefix || required.startsWith(`${prefix}.`)
  }
  return false
}

/**
 * grants 中是否有任意一项覆盖 required
 */
export function hasPermission(
  grants: readonly string[],
  required: string,
): boolean {
  return grants.some((grant) => matchPermission(grant, required))
}

/**
 * grants 是否满足 anyOf（至少一个）
 */
export function hasAnyPermission(
  grants: readonly string[],
  keys: readonly string[],
): boolean {
  if (keys.length === 0) return true
  return keys.some((key) => hasPermission(grants, key))
}

/**
 * grants 是否满足 allOf（全部）
 */
export function hasAllPermissions(
  grants: readonly string[],
  keys: readonly string[],
): boolean {
  if (keys.length === 0) return true
  return keys.every((key) => hasPermission(grants, key))
}

/**
 * 规范化 requirement，便于日志与响应
 */
export function normalizeRequirement(requirement: PermissionRequirement): {
  mode: 'single' | 'anyOf' | 'allOf'
  keys: readonly string[]
} {
  if (typeof requirement === 'string') {
    return { mode: 'single', keys: [requirement] }
  }
  if ('anyOf' in requirement) {
    return { mode: 'anyOf', keys: requirement.anyOf }
  }
  return { mode: 'allOf', keys: requirement.allOf }
}

/**
 * 校验 grants 是否满足 requirement
 */
export function checkRequirement(
  grants: readonly string[],
  requirement: PermissionRequirement,
): boolean {
  if (typeof requirement === 'string') {
    return hasPermission(grants, requirement)
  }
  if ('anyOf' in requirement) {
    return hasAnyPermission(grants, requirement.anyOf)
  }
  return hasAllPermissions(grants, requirement.allOf)
}

/**
 * 从路径生成 permission key（与 webhook generateEventKey 同规则）
 *
 * `/billing/points/adjust` → `billing.points.adjust`
 * `/health` → `health`
 */
export function generatePermissionKey(path: string): string {
  const segments = path.split('/').filter(Boolean)
  if (segments.length === 0) return 'unknown'
  if (segments.length === 1) return segments[0]!
  return `${segments[0]}.${segments.slice(1).join('.')}`
}

/**
 * 去掉 pathPrefix 后再用于 key 生成
 */
export function stripPathPrefix(path: string, pathPrefix = ''): string {
  if (!pathPrefix) return path
  if (path.startsWith(pathPrefix)) {
    return path.slice(pathPrefix.length) || '/'
  }
  return path
}

/**
 * 将路由上的 permission 声明解析为可校验的 PermissionRequirement
 *
 * | 声明 | 结果 |
 * |------|------|
 * | `true` / `{}` | 从路径推导 |
 * | `'a.b'` | 显式单 key |
 * | `{ key: 'a.b' }` | 显式单 key |
 * | `{ anyOf }` / `{ allOf }` | 组合 |
 *
 * @param pathForKey 已去掉 pathPrefix 的路径（用于推导）
 */
export function resolvePermissionConfig(
  value: unknown,
  pathForKey: string,
): PermissionRequirement | null {
  if (value === true) {
    return generatePermissionKey(pathForKey)
  }

  if (typeof value === 'string' && value.length > 0) {
    return value
  }

  if (!value || typeof value !== 'object') {
    return null
  }

  const obj = value as Record<string, unknown>

  if ('anyOf' in obj) {
    if (Array.isArray(obj.anyOf) && obj.anyOf.every((k) => typeof k === 'string')) {
      return { anyOf: obj.anyOf as string[] }
    }
    return null
  }

  if ('allOf' in obj) {
    if (Array.isArray(obj.allOf) && obj.allOf.every((k) => typeof k === 'string')) {
      return { allOf: obj.allOf as string[] }
    }
    return null
  }

  if (typeof obj.key === 'string') {
    return obj.key.length > 0 ? obj.key : null
  }

  // `{}` 或未给 key → 与 webhook: {} 一样，启用并从路径推导
  return generatePermissionKey(pathForKey)
}

/**
 * 无路径上下文时解析（无法处理 `true` / `{}` 推导）
 * 目录或测试若已有 path，请用 resolvePermissionConfig
 */
export function parsePermissionConfig(
  value: unknown,
): PermissionRequirement | null {
  if (value === true) return null
  if (typeof value === 'string' && value.length > 0) return value
  if (!value || typeof value !== 'object') return null

  const obj = value as Record<string, unknown>
  if (Array.isArray(obj.anyOf) && obj.anyOf.every((k) => typeof k === 'string')) {
    return { anyOf: obj.anyOf as string[] }
  }
  if (Array.isArray(obj.allOf) && obj.allOf.every((k) => typeof k === 'string')) {
    return { allOf: obj.allOf as string[] }
  }
  if (typeof obj.key === 'string' && obj.key.length > 0) {
    return obj.key
  }
  return null
}
