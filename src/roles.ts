/**
 * 角色 → 权限包定义
 *
 * @example
 * ```ts
 * const roles = defineRoles({
 *   owner: ['*'],
 *   admin: ['billing.*', 'users.*'],
 *   finance: ['billing.points.*', 'billing.orders.*'],
 *   member: ['billing.points.read'],
 * })
 * ```
 */
export type RoleGrantsMap = Readonly<Record<string, readonly string[]>>

/**
 * 定义角色权限包（冻结浅拷贝，避免运行时被改）
 */
export function defineRoles(map: Record<string, readonly string[]>): RoleGrantsMap {
  const frozen: Record<string, readonly string[]> = {}
  for (const [role, grants] of Object.entries(map)) {
    frozen[role] = Object.freeze([...grants])
  }
  return Object.freeze(frozen)
}

/**
 * 按角色取出 grants；未知角色返回空数组
 */
export function resolveRoleGrants(
  role: string | null | undefined,
  roles: RoleGrantsMap,
): readonly string[] {
  if (!role) return []
  return roles[role] ?? []
}

/**
 * 合并多组 grants 并去重（保持首次出现顺序）
 */
export function mergeGrants(
  ...groups: Array<readonly string[] | undefined | null>
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const group of groups) {
    if (!group) continue
    for (const key of group) {
      if (!key || seen.has(key)) continue
      seen.add(key)
      result.push(key)
    }
  }
  return result
}
