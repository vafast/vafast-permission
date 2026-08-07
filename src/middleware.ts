import { defineMiddleware, getRoute } from 'vafast'
import {
  checkRequirement,
  normalizeRequirement,
  resolvePermissionConfig,
  stripPathPrefix,
} from './match.js'
import { createRoleResolver, toResolver } from './resolve.js'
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
 * 路由级权限中间件：显式声明需求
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
 * 全局权限中间件：读取路由上的 `permission` 声明
 *
 * 未声明则放行。`permission: true` 时从路径自动生成 key。
 *
 * @example
 * ```ts
 * server.use(permission({ resolve, pathPrefix: '/restfulApi' }))
 *
 * defineRoute({
 *   method: 'POST',
 *   path: '/restfulApi/billing/points/adjust',
 *   permission: true, // → billing.points.adjust
 *   handler: ...
 * })
 * ```
 */
export function permission(options: PermissionMiddlewareOptions) {
  const pathPrefix = options.pathPrefix ?? ''

  return defineMiddleware<PermissionContext>(async (req, next) => {
    const url = new URL(req.url)
    const pathname = url.pathname
    const pathForKey = stripPathPrefix(pathname, pathPrefix)

    let routePermission: unknown
    try {
      const route = getRoute(req.method, pathname)
        ?? getRoute(req.method, pathForKey)
      routePermission = route?.permission
    } catch {
      return next()
    }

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

export interface CreatePermissionMiddlewareOptions
  extends Omit<PermissionMiddlewareOptions, 'resolve'> {
  /** 角色 → grants */
  roles: RoleGrantsMap
  /** 从请求解析角色（无角色返回 null → 401） */
  getRole: (
    req: Request,
  ) => string | null | undefined | Promise<string | null | undefined>
  /** 额外 grants（可选） */
  getExtraGrants?: (
    req: Request,
    role: string | null | undefined,
  ) => readonly string[] | undefined | Promise<readonly string[] | undefined>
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
 * export const orgPermission = createPermissionMiddleware({
 *   pathPrefix: '/billingRestfulApi',
 *   roles: defineRoles({ owner: ['*'], admin: ['*'], member: [] }),
 *   async getRole(req) {
 *     const locals = (req as { __locals?: { userInfo?: { id: string }; app?: { id: string } } }).__locals
 *     if (!locals?.userInfo?.id || !locals?.app?.id) return null
 *     const { role } = await getOrgRole(locals.userInfo.id, locals.app.id)
 *     return role
 *   },
 * })
 *
 * defineRoute({
 *   path: '/refund',
 *   middleware: [authWithApp, orgPermission],
 *   children: [
 *     defineRoute({ method: 'POST', path: '/approve', permission: true, handler: ... }),
 *   ],
 * })
 * ```
 */
export function createPermissionMiddleware(
  options: CreatePermissionMiddlewareOptions,
) {
  const { roles, getRole, getExtraGrants, ...rest } = options
  return permission({
    ...rest,
    resolve: createRoleResolver({
      roles,
      getRole,
      getExtraGrants,
    }),
  })
}
