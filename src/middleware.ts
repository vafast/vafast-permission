import { defineMiddleware, getRoute } from 'vafast'
import {
  checkRequirement,
  normalizeRequirement,
  parsePermissionConfig,
} from './match.js'
import { toResolver } from './resolve.js'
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
 * defineRoute({
 *   method: 'POST',
 *   path: '/points/adjust',
 *   middleware: [
 *     authWithApp,
 *     requirePermission('billing.points.adjust', { resolve }),
 *   ],
 *   handler: ...
 * })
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
   * 从路由 registry 读取 permission 字段时使用的 path 前缀剥离（与 webhook.pathPrefix 同类）
   * 一般不需要；仅当 getRoute 的 path 与 req.pathname 不一致时使用。
   */
  pathPrefix?: string
}

/**
 * 全局权限中间件：读取路由上的 `permission` 声明
 *
 * 未声明 `permission` 的路由直接放行。
 *
 * @example
 * ```ts
 * server.use(permission({ resolve }))
 *
 * defineRoute({
 *   method: 'POST',
 *   path: '/points/adjust',
 *   permission: 'billing.points.adjust',
 *   handler: ...
 * })
 * ```
 */
export function permission(options: PermissionMiddlewareOptions) {
  const pathPrefix = options.pathPrefix ?? ''

  return defineMiddleware<PermissionContext>(async (req, next) => {
    const url = new URL(req.url)
    let path = url.pathname
    if (pathPrefix && path.startsWith(pathPrefix)) {
      path = path.slice(pathPrefix.length) || '/'
    }

    let routePermission: unknown
    try {
      const route = getRoute(req.method, url.pathname)
        ?? getRoute(req.method, path)
      routePermission = route?.permission
    } catch {
      // Server / registry 未就绪时放行，避免开发期误伤
      return next()
    }

    const requirement = parsePermissionConfig(routePermission)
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
