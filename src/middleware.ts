import { defineMiddleware, getRouteRegistry } from 'vafast'
import {
  checkRequirement,
  normalizeRequirement,
  resolvePermissionConfig,
  stripPathPrefix,
} from './match.js'
import {
  createCachedResolver,
  createRoleResolver,
  toResolver,
} from './resolve.js'
import type { RoleGrantsMap } from './roles.js'
import type {
  PermissionContext,
  PermissionDeniedInfo,
  PermissionRequirement,
  PermissionResolver,
  PermissionSubject,
} from './types.js'

export interface RequirePermissionOptions {
  /** 解析当前主体；可传函数或 `{ resolve }` */
  resolve: PermissionResolver | PermissionResolver['resolve']
  /** 自定义错误文案 */
  message?: string | ((info: PermissionDeniedInfo) => string)
  /** 拒绝时自定义响应；返回 Response 则覆盖默认 JSON */
  onDenied?: (info: PermissionDeniedInfo, req: Request) => Response | void | Promise<Response | void>
}

function defaultDeniedResponse(info: PermissionDeniedInfo, message: string): Response {
  const status = info.reason === 'unauthenticated' ? 401 : 403
  const normalized = normalizeRequirement(info.required)
  return Response.json(
    {
      code: status,
      message,
      required: info.required,
      requiredKeys: normalized.keys,
      mode: normalized.mode,
      currentRole: info.role ?? null,
      grants: info.grants,
    },
    { status },
  )
}

async function deny(
  info: PermissionDeniedInfo,
  req: Request,
  options: Pick<RequirePermissionOptions, 'message' | 'onDenied'>,
): Promise<Response> {
  const fallback =
    info.reason === 'unauthenticated' ? '请先登录' : '权限不足'

  const message =
    typeof options.message === 'function'
      ? options.message(info)
      : options.message ?? fallback

  if (options.onDenied) {
    const custom = await options.onDenied(info, req)
    if (custom instanceof Response) {
      return custom
    }
  }

  return defaultDeniedResponse(info, message)
}

async function authorize(
  req: Request,
  requirement: PermissionRequirement,
  options: RequirePermissionOptions,
): Promise<Response | PermissionSubject> {
  const resolver = toResolver(options.resolve)
  const subject = await resolver.resolve(req)

  if (!subject) {
    return deny(
      {
        required: requirement,
        grants: [],
        reason: 'unauthenticated',
      },
      req,
      options,
    )
  }

  if (!checkRequirement(subject.grants, requirement)) {
    return deny(
      {
        required: requirement,
        grants: subject.grants,
        role: subject.role,
        reason: 'forbidden',
      },
      req,
      options,
    )
  }

  return subject
}

/**
 * 路由级权限中间件：显式声明需求（多数情况用 createPermissionMiddleware + permission: true）
 *
 * @example
 * ```ts
 * middleware: [
 *   authWithApp,
 *   requirePermission('billing.points.adjust', { resolve }),
 * ]
 * ```
 */
export function requirePermission(
  requirement: PermissionRequirement,
  options: RequirePermissionOptions,
) {
  return defineMiddleware<PermissionContext>(async (req, next) => {
    const result = await authorize(req, requirement, options)
    if (result instanceof Response) {
      return result
    }
    return next({
      permission: {
        grants: result.grants,
        role: result.role,
        required: requirement,
      },
    })
  })
}

export interface PermissionMiddlewareOptions extends RequirePermissionOptions {
  /**
   * 生成 permission key 时剥离的 API 前缀（与 webhook.pathPrefix 同类）
   *
   * `/restfulApi/billing/points/adjust` + `pathPrefix: '/restfulApi'`
   * → `billing.points.adjust`
   */
  pathPrefix?: string
}

/**
 * 读取路由 `permission` 声明并校验（底层 API）
 *
 * 推荐业务用 {@link createPermissionMiddleware}，并挂在认证之后：
 * `middleware: [authWithApp, orgPermission]`。
 *
 * 未声明则放行。`permission: true` 时从路径自动生成 key。
 */
export function permission(options: PermissionMiddlewareOptions) {
  const pathPrefix = options.pathPrefix ?? ''

  return defineMiddleware<PermissionContext>(async (req, next) => {
    const url = new URL(req.url)
    const pathname = url.pathname
    const pathForKey = stripPathPrefix(pathname, pathPrefix)

    // Do not authorize against another app or continue on a registry failure.
    const registry = getRouteRegistry(req)
    const lookup = (path: string) => registry.resolve
      ? registry.resolve(req.method, path)
      : registry.get(req.method, path)
    const route = lookup(pathname) ?? (pathForKey !== pathname ? lookup(pathForKey) : undefined)
    const routePermission = route?.permission

    if (routePermission === undefined || routePermission === false) {
      return next()
    }

    const requirement = resolvePermissionConfig(routePermission, pathForKey)
    if (!requirement) {
      return next()
    }

    const result = await authorize(req, requirement, options)
    if (result instanceof Response) {
      return result
    }

    return next({
      permission: {
        grants: result.grants,
        role: result.role,
        required: requirement,
      },
    })
  })
}

/** 可选角色解析缓存（默认不启用，角色变更立即生效） */
export interface PermissionCacheOptions {
  /** 缓存 key；返回 null 表示本次不缓存 */
  cacheKey: (req: Request) => string | null
  /** TTL 毫秒，默认 60_000 */
  ttlMs?: number
}

export interface CreatePermissionMiddlewareOptions
  extends Omit<PermissionMiddlewareOptions, 'resolve'> {
  /** 角色 → grants */
  roles: RoleGrantsMap
  /**
   * 从请求解析角色。
   * 无认证上下文时返回 null；若同时无 getExtraGrants → 401。
   * 无组织角色但有平台等额外权限时，可返回 null，由 getExtraGrants 补 grants。
   */
  getRole: (
    req: Request,
  ) => string | null | undefined | Promise<string | null | undefined>
  /**
   * 额外 grants（与角色表并集）。
   * 典型：平台/应用权限串，与组织角色做 OR。
   */
  getExtraGrants?: (
    req: Request,
    role: string | null | undefined,
  ) => readonly string[] | undefined | Promise<readonly string[] | undefined>
  /**
   * 可选缓存。默认不传 = 不缓存（推荐）。
   * 高 QPS 需要时可传 `{ cacheKey, ttlMs? }`。
   */
  cache?: PermissionCacheOptions
}

/**
 * 从 `__locals.userInfo.id` + `__locals.app.id` 生成缓存 key
 * 供 `cache.cacheKey` 使用
 */
export function cacheKeyFromUserAndApp(req: Request): string | null {
  const locals = (
    req as unknown as {
      __locals?: { userInfo?: { id?: string }; app?: { id?: string } }
    }
  ).__locals
  const userId = locals?.userInfo?.id
  const appId = locals?.app?.id
  return userId && appId ? `${userId}:${appId}` : null
}

/**
 * 一步创建权限中间件（推荐业务封装用这个）
 *
 * 必须挂在**认证之后**（路由组）：
 * `middleware: [authWithApp, orgPermission]`
 *
 * 不要 `server.use(orgPermission)`：全局中间件早于路由 auth，读不到 userInfo/app。
 * （webhook 可以 server.use，因为它在 next() 之后触发；permission 必须在 handler 前拦截。）
 *
 * @example
 * ```ts
 * // 默认不缓存
 * export const orgPermission = createPermissionMiddleware({
 *   pathPrefix: '/billingRestfulApi',
 *   roles: defineRoles({ owner: ['*'], admin: ['*'], member: [] }),
 *   async getRole(req) { ... },
 * })
 *
 * // 需要时开启缓存
 * createPermissionMiddleware({
 *   ...,
 *   cache: { cacheKey: cacheKeyFromUserAndApp, ttlMs: 60_000 },
 * })
 * ```
 */
export function createPermissionMiddleware(
  options: CreatePermissionMiddlewareOptions,
) {
  const { roles, getRole, getExtraGrants, cache, ...rest } = options

  let resolve = createRoleResolver({
    roles,
    getRole,
    getExtraGrants,
  })

  if (cache) {
    resolve = createCachedResolver(resolve, {
      cacheKey: cache.cacheKey,
      ttlMs: cache.ttlMs,
    })
  }

  return permission({
    ...rest,
    resolve,
  })
}
