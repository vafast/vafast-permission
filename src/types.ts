/**
 * 权限需求：单 key，或 anyOf / allOf 组合
 *
 * @example
 * 'billing.points.adjust'
 * { anyOf: ['billing.points.adjust', 'billing.points.batchAdjust'] }
 * { allOf: ['billing.orders.read', 'billing.orders.refund'] }
 */
export type PermissionRequirement =
  | string
  | { readonly anyOf: readonly string[] }
  | { readonly allOf: readonly string[] }

/**
 * 路由上的 permission 声明（与 PermissionRequirement 同形）
 */
export type PermissionConfig = PermissionRequirement

/**
 * 路由扩展：声明本路由需要的权限
 *
 * @example
 * ```ts
 * import { withContext } from 'vafast'
 * import type { PermissionRouteExtensions } from '@vafast/permission'
 *
 * const defineRoute = withContext<MyContext, PermissionRouteExtensions>()
 *
 * defineRoute({
 *   method: 'POST',
 *   path: '/points/adjust',
 *   permission: 'billing.points.adjust',
 *   handler: ...
 * })
 * ```
 */
export interface PermissionRouteExtensions {
  /** 本路由需要的权限；未声明则全局 permission() 中间件跳过 */
  readonly permission?: PermissionConfig
}

/**
 * 鉴权主体：当前请求持有的权限集合
 */
export interface PermissionSubject {
  /** 已授权的权限 key（可含通配，如 `billing.*` / `*`） */
  readonly grants: readonly string[]
  /** 可选角色标识（诊断 / UI） */
  readonly role?: string
  /** 额外元数据 */
  readonly meta?: Record<string, unknown>
}

/**
 * 解析当前请求的权限主体（类似 webhook 的 storage）
 */
export interface PermissionResolver {
  resolve(
    req: Request,
  ): PermissionSubject | null | Promise<PermissionSubject | null>
}

/**
 * 注入到请求上下文的权限信息
 */
export interface PermissionContext {
  permission: {
    grants: readonly string[]
    role?: string
    required: PermissionRequirement
  }
}

/**
 * 权限目录条目（从路由 registry 收集，供管理端级联选择）
 */
export interface PermissionDefinition {
  key: string
  name: string
  description: string
  category: string
  categoryName?: string
  method: string
  path: string
}

/**
 * 级联树节点（角色授权 UI）
 */
export interface PermissionTreeNode {
  /** 段名，如 billing / points / adjust */
  key: string
  /** 完整前缀，如 billing.points */
  path: string
  /** 子节点 */
  children: PermissionTreeNode[]
  /** 落到该节点的完整权限定义（叶子） */
  permissions: PermissionDefinition[]
}

/**
 * 拒绝时的诊断信息
 */
export interface PermissionDeniedInfo {
  required: PermissionRequirement
  grants: readonly string[]
  role?: string
  reason: 'unauthenticated' | 'forbidden'
}
