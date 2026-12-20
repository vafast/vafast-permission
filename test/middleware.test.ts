import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  requirePermission,
  permission,
  createPermissionMiddleware,
  cacheKeyFromUserAndApp,
} from '../src/middleware'
import { createStaticResolver } from '../src/resolve'
import { defineRoles } from '../src/roles'
import { createLocalsResolver } from '../src/resolve'

const getRoute = vi.fn()

vi.mock('vafast', () => ({
  defineMiddleware: vi.fn((fn) => fn),
  getRouteRegistry: () => ({ resolve: getRoute }),
}))

function req(url = 'http://localhost/points/adjust', locals?: Record<string, unknown>) {
  const request = new Request(url, { method: 'POST' })
  if (locals) {
    ;(request as unknown as { __locals: Record<string, unknown> }).__locals = locals
  }
  return request
}

describe('requirePermission', () => {
  it('放行并注入 permission 上下文', async () => {
    const mw = requirePermission('billing.points.adjust', {
      resolve: createStaticResolver({
        grants: ['billing.*'],
        role: 'admin',
      }),
    })
    const next = vi.fn().mockResolvedValue(new Response('ok'))
    const res = await mw(req(), next)
    expect(res).toBeInstanceOf(Response)
    expect(next).toHaveBeenCalledWith({
      permission: {
        grants: ['billing.*'],
        role: 'admin',
        required: 'billing.points.adjust',
      },
    })
  })

  it('无主体 → 401', async () => {
    const mw = requirePermission('billing.points.adjust', {
      resolve: () => null,
    })
    const res = await mw(req(), vi.fn())
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.message).toBe('请先登录')
    expect(body.required).toBe('billing.points.adjust')
  })

  it('权限不足 → 403', async () => {
    const mw = requirePermission('billing.points.adjust', {
      resolve: createStaticResolver({ grants: ['billing.points.read'], role: 'member' }),
    })
    const res = await mw(req(), vi.fn())
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.currentRole).toBe('member')
    expect(body.mode).toBe('single')
  })

  it('支持 anyOf', async () => {
    const mw = requirePermission(
      { anyOf: ['billing.points.adjust', 'billing.points.batchAdjust'] },
      {
        resolve: createStaticResolver({ grants: ['billing.points.batchAdjust'] }),
      },
    )
    const next = vi.fn().mockResolvedValue(new Response('ok'))
    await mw(req(), next)
    expect(next).toHaveBeenCalled()
  })

  it('自定义 onDenied', async () => {
    const mw = requirePermission('a.b', {
      resolve: () => null,
      onDenied: () => Response.json({ err: 'custom' }, { status: 418 }),
    })
    const res = await mw(req(), vi.fn())
    expect(res.status).toBe(418)
  })

  it('配合 locals + 角色表（租户场景）', async () => {
    const roles = defineRoles({
      owner: ['*'],
      admin: ['billing.*'],
      member: ['billing.points.read'],
    })
    const mw = requirePermission('billing.points.adjust', {
      resolve: createLocalsResolver({
        getRole: (locals) => locals.orgRole as string | undefined,
        roles,
      }),
    })
    const next = vi.fn().mockResolvedValue(new Response('ok'))
    await mw(req('http://localhost/x', { orgRole: 'admin' }), next)
    expect(next).toHaveBeenCalled()

    const denied = await mw(req('http://localhost/x', { orgRole: 'member' }), vi.fn())
    expect(denied.status).toBe(403)
  })
})

describe('permission() 全局中间件', () => {
  beforeEach(() => {
    getRoute.mockReset()
  })

  it('无 permission 声明则放行', async () => {
    getRoute.mockReturnValue({ method: 'POST', path: '/health' })
    const mw = permission({
      resolve: () => null,
    })
    const next = vi.fn().mockResolvedValue(new Response('ok'))
    await mw(req('http://localhost/health'), next)
    expect(next).toHaveBeenCalledWith()
  })

  it('有声明时校验', async () => {
    getRoute.mockReturnValue({
      method: 'POST',
      path: '/points/adjust',
      permission: 'billing.points.adjust',
    })
    const mw = permission({
      resolve: createStaticResolver({ grants: ['billing.*'], role: 'admin' }),
    })
    const next = vi.fn().mockResolvedValue(new Response('ok'))
    await mw(req(), next)
    expect(next).toHaveBeenCalledWith({
      permission: {
        grants: ['billing.*'],
        role: 'admin',
        required: 'billing.points.adjust',
      },
    })
  })

  it('permission: true 从路径推导', async () => {
    getRoute.mockReturnValue({
      method: 'POST',
      path: '/restfulApi/billing/points/adjust',
      permission: true,
    })
    const mw = permission({
      resolve: createStaticResolver({ grants: ['billing.*'] }),
      pathPrefix: '/restfulApi',
    })
    const next = vi.fn().mockResolvedValue(new Response('ok'))
    await mw(req('http://localhost/restfulApi/billing/points/adjust'), next)
    expect(next).toHaveBeenCalledWith({
      permission: {
        grants: ['billing.*'],
        role: undefined,
        required: 'billing.points.adjust',
      },
    })
  })

  it('registry 查询失败时不能跳过授权', async () => {
    getRoute.mockImplementation(() => {
      throw new Error('RouteRegistry not initialized')
    })
    const mw = permission({ resolve: () => null })
    const next = vi.fn().mockResolvedValue(new Response('ok'))
    await expect(mw(req(), next)).rejects.toThrow('RouteRegistry not initialized')
    expect(next).not.toHaveBeenCalled()
  })
})

describe('createPermissionMiddleware', () => {
  beforeEach(() => {
    getRoute.mockReset()
    vi.useRealTimers()
  })

  it('角色表 + getRole 一步挂载', async () => {
    getRoute.mockReturnValue({
      method: 'POST',
      path: '/billingRestfulApi/refund/approve',
      permission: true,
    })

    const mw = createPermissionMiddleware({
      pathPrefix: '/billingRestfulApi',
      roles: defineRoles({
        owner: ['*'],
        admin: ['refund.*'],
        member: [],
      }),
      getRole: async (request) => request.headers.get('x-role'),
    })

    const next = vi.fn().mockResolvedValue(new Response('ok'))
    const allowed = await mw(
      req('http://localhost/billingRestfulApi/refund/approve', undefined),
      next,
    )
    // 无 x-role → 401
    expect(allowed.status).toBe(401)

    const reqAdmin = new Request('http://localhost/billingRestfulApi/refund/approve', {
      method: 'POST',
      headers: { 'x-role': 'admin' },
    })
    await mw(reqAdmin, next)
    expect(next).toHaveBeenCalledWith({
      permission: {
        grants: ['refund.*'],
        role: 'admin',
        required: 'refund.approve',
      },
    })
  })

  it('默认不缓存；传入 cache 后复用 getRole', async () => {
    vi.useFakeTimers()
    getRoute.mockReturnValue({
      method: 'POST',
      path: '/api/x',
      permission: true,
    })

    const getRole = vi.fn().mockResolvedValue('admin')
    const mw = createPermissionMiddleware({
      pathPrefix: '/api',
      roles: defineRoles({ admin: ['*'] }),
      getRole,
      cache: { cacheKey: cacheKeyFromUserAndApp, ttlMs: 1000 },
    })

    const makeReq = () => {
      const request = new Request('http://localhost/api/x', { method: 'POST' })
      ;(request as unknown as { __locals: unknown }).__locals = {
        userInfo: { id: 'u1' },
        app: { id: 'a1' },
      }
      return request
    }

    const next = vi.fn().mockResolvedValue(new Response('ok'))
    await mw(makeReq(), next)
    await mw(makeReq(), next)
    expect(getRole).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1001)
    await mw(makeReq(), next)
    expect(getRole).toHaveBeenCalledTimes(2)
  })

  it('cacheKeyFromUserAndApp', () => {
    const request = new Request('http://localhost/')
    expect(cacheKeyFromUserAndApp(request)).toBeNull()
    ;(request as unknown as { __locals: unknown }).__locals = {
      userInfo: { id: 'u1' },
      app: { id: 'a1' },
    }
    expect(cacheKeyFromUserAndApp(request)).toBe('u1:a1')
  })
})
