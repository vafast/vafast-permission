import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineRoles } from '../src/roles'
import {
  createStaticResolver,
  createRoleResolver,
  createLocalsResolver,
  createCachedResolver,
  toResolver,
} from '../src/resolve'

function req(headers?: Record<string, string>, locals?: Record<string, unknown>) {
  const request = new Request('http://localhost/test', {
    headers: headers ?? {},
  })
  if (locals) {
    ;(request as unknown as { __locals: Record<string, unknown> }).__locals = locals
  }
  return request
}

describe('createStaticResolver', () => {
  it('固定主体', async () => {
    const r = createStaticResolver({ grants: ['a.*'], role: 'admin' })
    expect(await r.resolve(req())).toEqual({
      grants: ['a.*'],
      role: 'admin',
    })
  })

  it('函数主体', async () => {
    const r = createStaticResolver((request) => {
      const role = request.headers.get('x-role')
      return role ? { grants: [`${role}.*`], role } : null
    })
    expect(await r.resolve(req({ 'x-role': 'ops' }))).toEqual({
      grants: ['ops.*'],
      role: 'ops',
    })
    expect(await r.resolve(req())).toBeNull()
  })
})

describe('createRoleResolver', () => {
  const roles = defineRoles({
    admin: ['billing.*'],
    member: ['billing.points.read'],
  })

  it('按角色展开 grants', async () => {
    const r = createRoleResolver({
      getRole: (request) => request.headers.get('x-role'),
      roles,
      getExtraGrants: () => ['custom.flag'],
    })
    await expect(r.resolve(req({ 'x-role': 'admin' }))).resolves.toEqual({
      role: 'admin',
      grants: ['billing.*', 'custom.flag'],
      meta: undefined,
    })
  })

  it('无角色且无额外 grants → null', async () => {
    const r = createRoleResolver({
      getRole: () => null,
      roles,
    })
    await expect(r.resolve(req())).resolves.toBeNull()
  })

  it('无角色但有 getExtraGrants → 仍可解析主体', async () => {
    const r = createRoleResolver({
      getRole: () => null,
      roles,
      getExtraGrants: () => ['platform_resource_access:manage'],
    })
    await expect(r.resolve(req())).resolves.toEqual({
      role: undefined,
      grants: ['platform_resource_access:manage'],
      meta: undefined,
    })
  })
})

describe('createLocalsResolver', () => {
  const roles = defineRoles({
    owner: ['*'],
    member: ['billing.points.read'],
  })

  it('从 locals 取角色', async () => {
    const r = createLocalsResolver({
      getRole: (locals) => locals.orgRole as string | undefined,
      roles,
    })
    expect(
      await r.resolve(req({}, { orgRole: 'owner', userInfo: { id: 'u1' } })),
    ).toEqual({ role: 'owner', grants: ['*'] })
  })

  it('叠加直接 grants', async () => {
    const r = createLocalsResolver({
      getRole: (locals) => locals.orgRole as string | undefined,
      getGrants: (locals) => locals.extraGrants as string[],
      roles,
    })
    expect(
      await r.resolve(
        req({}, { orgRole: 'member', extraGrants: ['users.invite'] }),
      ),
    ).toEqual({
      role: 'member',
      grants: ['billing.points.read', 'users.invite'],
    })
  })

  it('mapLocals 优先', async () => {
    const r = createLocalsResolver({
      mapLocals: () => ({ grants: ['x'], role: 'custom' }),
      getRole: () => 'owner',
      roles,
    })
    expect(await r.resolve(req({}, { a: 1 }))).toEqual({
      grants: ['x'],
      role: 'custom',
    })
  })

  it('无 locals 返回 null', async () => {
    const r = createLocalsResolver({
      getRole: (locals) => locals.orgRole as string,
      roles,
    })
    expect(await r.resolve(req())).toBeNull()
  })
})

describe('createCachedResolver', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('缓存命中', async () => {
    const resolve = vi.fn().mockResolvedValue({ grants: ['a'], role: 'r' })
    const cached = createCachedResolver(resolve, {
      cacheKey: () => 'u1:app1',
      ttlMs: 1000,
    })

    await cached.resolve(req())
    await cached.resolve(req())
    expect(resolve).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1001)
    await cached.resolve(req())
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it('clearCache', async () => {
    const resolve = vi.fn().mockResolvedValue({ grants: ['a'] })
    const cached = createCachedResolver(toResolver(resolve), {
      cacheKey: () => 'k',
      ttlMs: 10_000,
    })
    await cached.resolve(req())
    cached.clearCache('k')
    await cached.resolve(req())
    expect(resolve).toHaveBeenCalledTimes(2)
  })
})
