import { describe, it, expect } from 'vitest'
import { defineRoles, resolveRoleGrants, mergeGrants } from '../src/roles'

describe('defineRoles / resolveRoleGrants', () => {
  const roles = defineRoles({
    owner: ['*'],
    admin: ['billing.*', 'users.*'],
    finance: ['billing.points.*', 'billing.orders.*'],
    member: ['billing.points.read'],
  })

  it('冻结角色表', () => {
    expect(Object.isFrozen(roles)).toBe(true)
    expect(Object.isFrozen(roles.admin)).toBe(true)
  })

  it('解析已知角色', () => {
    expect(resolveRoleGrants('owner', roles)).toEqual(['*'])
    expect(resolveRoleGrants('finance', roles)).toEqual([
      'billing.points.*',
      'billing.orders.*',
    ])
  })

  it('未知 / 空角色返回 []', () => {
    expect(resolveRoleGrants('guest', roles)).toEqual([])
    expect(resolveRoleGrants(null, roles)).toEqual([])
    expect(resolveRoleGrants(undefined, roles)).toEqual([])
  })
})

describe('mergeGrants', () => {
  it('去重并保持顺序', () => {
    expect(mergeGrants(['a', 'b'], ['b', 'c'], undefined, ['a', 'd'])).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
  })

  it('忽略空串', () => {
    expect(mergeGrants(['', 'a'], ['a', ''])).toEqual(['a'])
  })
})
