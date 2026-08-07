import type { PermissionResolver, PermissionSubject } from './types.js'
import {
  defineRoles,
  mergeGrants,
  resolveRoleGrants,
  type RoleGrantsMap,
} from './roles.js'

type ResolveFn = PermissionResolver['resolve']

/** 把函数或对象统一成 PermissionResolver */
export function toResolver(
  resolve: PermissionResolver | ResolveFn,
): PermissionResolver {
  if (typeof resolve === 'function') {
    return { resolve }
  }
  return resolve
}

/**
 * 静态 / 同步函数解析器
 *
 * @example
 * ```ts
 * createStaticResolver({ grants: ['billing.*'], role: 'admin' })
 * createStaticResolver((req) => {
 *   const role = req.headers.get('x-role')
 *   return role ? { grants: roles[role] ?? [], role } : null
 * })
 * ```
 */
export function createStaticResolver(
  subject:
    | PermissionSubject
    | null
    | ((req: Request) => PermissionSubject | null | Promise<PermissionSubject | null>),
): PermissionResolver {
  if (typeof subject === 'function') {
    return { resolve: subject }
  }
  return {
    resolve: () => subject,
  }
}

export interface RoleResolverOptions {
  /** 从请求解析角色 */
  getRole: (
    req: Request,
  ) => string | null | undefined | Promise<string | null | undefined>
  /** 角色 → grants */
  roles: RoleGrantsMap
  /** 额外 grants（例如用户级覆盖） */
  getExtraGrants?: (
    req: Request,
    role: string | null | undefined,
  ) => readonly string[] | undefined | Promise<readonly string[] | undefined>
  /** 附加 meta */
  getMeta?: (
    req: Request,
    role: string | null | undefined,
  ) => Record<string, unknown> | undefined | Promise<Record<string, unknown> | undefined>
}

/**
 * 基于角色表的解析器
 */
export function createRoleResolver(
  options: RoleResolverOptions,
): PermissionResolver {
  const { getRole, roles, getExtraGrants, getMeta } = options
  return {
    async resolve(req) {
      const role = await getRole(req)
      const extra = getExtraGrants
        ? await getExtraGrants(req, role)
        : undefined
      const base = resolveRoleGrants(role, roles)
      const grants = mergeGrants(base, extra)
      const meta = getMeta ? await getMeta(req, role) : undefined

      // 无角色且无额外 grants → 无主体（401）
      // 无组织角色但有 getExtraGrants（如平台权限）→ 仍可授权
      if (!role && grants.length === 0) return null

      return {
        role: role ?? undefined,
        grants,
        meta,
      }
    },
  }
}

export interface LocalsResolverOptions<TLocals extends Record<string, unknown> = Record<string, unknown>> {
  /** 从 locals 取角色 */
  getRole?: (locals: TLocals, req: Request) => string | null | undefined
  /** 从 locals 取直接 grants（可与角色叠加） */
  getGrants?: (locals: TLocals, req: Request) => readonly string[] | undefined
  /** 角色表；配合 getRole 使用 */
  roles?: RoleGrantsMap
  /**
   * 完整自定义映射；提供后优先于 getRole/getGrants
   */
  mapLocals?: (
    locals: TLocals,
    req: Request,
  ) => PermissionSubject | null | undefined
  /** 无 locals / 映射失败时是否返回 null（默认 true） */
  requireLocals?: boolean
}

function getLocals<T>(req: Request): T | undefined {
  const target = req as unknown as { __locals?: T }
  return target.__locals
}

/**
 * 从 vafast 请求上下文 `__locals` 解析主体
 *
 * 典型配合 `@vafast/auth-middleware`：先 `authWithApp`，再挂权限中间件。
 *
 * @example
 * ```ts
 * const roles = defineRoles({
 *   owner: ['*'],
 *   admin: ['billing.*', 'users.*'],
 *   member: ['billing.points.read'],
 * })
 *
 * const resolve = createLocalsResolver({
 *   getRole: (locals) => locals.orgRole as string | undefined,
 *   roles,
 * })
 * ```
 */
export function createLocalsResolver<
  TLocals extends Record<string, unknown> = Record<string, unknown>,
>(options: LocalsResolverOptions<TLocals> = {}): PermissionResolver {
  const {
    getRole,
    getGrants,
    roles = defineRoles({}),
    mapLocals,
    requireLocals = true,
  } = options

  return {
    resolve(req) {
      const locals = getLocals<TLocals>(req)
      if (!locals) {
        return requireLocals ? null : { grants: [] }
      }

      if (mapLocals) {
        return mapLocals(locals, req) ?? null
      }

      const role = getRole?.(locals, req) ?? undefined
      const direct = getGrants?.(locals, req)
      const fromRole = resolveRoleGrants(role, roles)
      const grants = mergeGrants(fromRole, direct)

      if (!role && grants.length === 0) {
        return null
      }

      return { role, grants }
    },
  }
}

export interface CachedResolverOptions {
  /** 缓存 key；返回 null 表示不缓存本次 */
  cacheKey: (req: Request) => string | null
  /** 缓存 TTL，默认 60s */
  ttlMs?: number
}

/**
 * 为 resolver 增加内存缓存（适合远程查角色）
 */
export function withResolverCache(
  resolver: PermissionResolver | ResolveFn,
  options: CachedResolverOptions,
): PermissionResolver {
  const inner = toResolver(resolver)
  const ttlMs = options.ttlMs ?? 60_000
  const cache = new Map<string, { subject: PermissionSubject | null; expireAt: number }>()

  return {
    async resolve(req) {
      const key = options.cacheKey(req)
      const now = Date.now()
      if (key) {
        const hit = cache.get(key)
        if (hit && hit.expireAt > now) {
          return hit.subject
        }
      }

      const subject = await inner.resolve(req)
      if (key) {
        cache.set(key, { subject, expireAt: now + ttlMs })
      }
      return subject
    },
  }
}

/**
 * 清除 withResolverCache 产生的缓存时使用独立实例即可；
 * 此辅助用于测试或角色变更后主动丢弃某个 key。
 */
export function createCachedResolver(
  resolver: PermissionResolver | ResolveFn,
  options: CachedResolverOptions,
): PermissionResolver & { clearCache: (key?: string) => void } {
  const inner = toResolver(resolver)
  const ttlMs = options.ttlMs ?? 60_000
  const cache = new Map<string, { subject: PermissionSubject | null; expireAt: number }>()

  return {
    async resolve(req) {
      const key = options.cacheKey(req)
      const now = Date.now()
      if (key) {
        const hit = cache.get(key)
        if (hit && hit.expireAt > now) {
          return hit.subject
        }
      }
      const subject = await inner.resolve(req)
      if (key) {
        cache.set(key, { subject, expireAt: now + ttlMs })
      }
      return subject
    },
    clearCache(key) {
      if (key) {
        cache.delete(key)
        return
      }
      cache.clear()
    },
  }
}
