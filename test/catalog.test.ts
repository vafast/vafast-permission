import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  buildPermissionTree,
  getAllPermissionDefinitions,
  getPermissionCatalog,
  getPermissionsByCategory,
} from '../src/catalog'

const filterRoutes = vi.fn()

vi.mock('vafast', () => ({
  filterRoutes: (...args: unknown[]) => filterRoutes(...args),
}))

describe('buildPermissionTree', () => {
  it('按段构建级联', () => {
    const tree = buildPermissionTree([
      'billing.points.adjust',
      'billing.points.read',
      'users.invite',
    ])

    expect(tree.map((n) => n.key)).toEqual(['billing', 'users'])
    const billing = tree[0]!
    expect(billing.path).toBe('billing')
    expect(billing.children).toHaveLength(1)
    expect(billing.children[0]!.key).toBe('points')
    const pointLeaves = billing.children[0]!.children
    expect(pointLeaves.map((n) => n.key).sort()).toEqual(['adjust', 'read'])
    expect(
      pointLeaves.flatMap((n) => n.permissions.map((p) => p.key)).sort(),
    ).toEqual(['billing.points.adjust', 'billing.points.read'])
    expect(tree[1]!.children[0]!.permissions.map((p) => p.key)).toEqual([
      'users.invite',
    ])
  })

  it('忽略 * 与空', () => {
    expect(buildPermissionTree(['*', '', 'a.b'])).toHaveLength(1)
  })
})

describe('getAllPermissionDefinitions / catalog', () => {
  beforeEach(() => {
    filterRoutes.mockReset()
  })

  it('展开路由 permission（含 true 推导）', () => {
    filterRoutes.mockReturnValue([
      {
        method: 'POST',
        path: '/restfulApi/billing/points/adjust',
        name: '调整积分',
        description: '管理员调整',
        permission: true,
      },
      {
        method: 'POST',
        path: '/restfulApi/billing/points/batch',
        name: '批量调整',
        permission: {
          anyOf: ['billing.points.adjust', 'billing.points.batchAdjust'],
        },
      },
    ])

    const defs = getAllPermissionDefinitions('/restfulApi')
    expect(defs).toHaveLength(3)
    expect(defs[0]).toMatchObject({
      key: 'billing.points.adjust',
      name: '调整积分',
      category: 'billing',
      method: 'POST',
    })

    const byCat = getPermissionsByCategory('/restfulApi')
    expect(Object.keys(byCat)).toEqual(['billing'])

    const catalog = getPermissionCatalog('/restfulApi')
    expect(catalog[0]!.key).toBe('billing')
    expect(catalog[0]!.children[0]!.key).toBe('points')
  })

  it('registry 不可用时返回空', () => {
    filterRoutes.mockImplementation(() => {
      throw new Error('not ready')
    })
    expect(getAllPermissionDefinitions()).toEqual([])
    expect(getPermissionCatalog()).toEqual([])
  })
})
