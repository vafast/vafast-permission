import { describe, it, expect } from 'vitest'
import {
  matchPermission,
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
  checkRequirement,
  normalizeRequirement,
  parsePermissionConfig,
} from '../src/match'

describe('matchPermission', () => {
  it('精确匹配', () => {
    expect(matchPermission('billing.points.adjust', 'billing.points.adjust')).toBe(true)
    expect(matchPermission('billing.points.read', 'billing.points.adjust')).toBe(false)
  })

  it('* 匹配一切', () => {
    expect(matchPermission('*', 'billing.points.adjust')).toBe(true)
    expect(matchPermission('*', 'a')).toBe(true)
  })

  it('前缀通配 billing.*', () => {
    expect(matchPermission('billing.*', 'billing')).toBe(true)
    expect(matchPermission('billing.*', 'billing.points')).toBe(true)
    expect(matchPermission('billing.*', 'billing.points.adjust')).toBe(true)
    expect(matchPermission('billing.*', 'users.invite')).toBe(false)
    expect(matchPermission('billing.points.*', 'billing.points.adjust')).toBe(true)
    expect(matchPermission('billing.points.*', 'billing.orders.refund')).toBe(false)
  })

  it('空串不匹配', () => {
    expect(matchPermission('', 'a')).toBe(false)
    expect(matchPermission('a', '')).toBe(false)
  })
})

describe('hasPermission / any / all', () => {
  const grants = ['billing.points.*', 'users.invite']

  it('hasPermission', () => {
    expect(hasPermission(grants, 'billing.points.adjust')).toBe(true)
    expect(hasPermission(grants, 'users.invite')).toBe(true)
    expect(hasPermission(grants, 'users.delete')).toBe(false)
  })

  it('hasAnyPermission', () => {
    expect(hasAnyPermission(grants, ['users.delete', 'users.invite'])).toBe(true)
    expect(hasAnyPermission(grants, ['users.delete', 'users.ban'])).toBe(false)
    expect(hasAnyPermission(grants, [])).toBe(true)
  })

  it('hasAllPermissions', () => {
    expect(hasAllPermissions(grants, ['billing.points.adjust', 'users.invite'])).toBe(true)
    expect(hasAllPermissions(grants, ['billing.points.adjust', 'users.delete'])).toBe(false)
    expect(hasAllPermissions(grants, [])).toBe(true)
  })
})

describe('checkRequirement', () => {
  const grants = ['billing.*']

  it('single', () => {
    expect(checkRequirement(grants, 'billing.points.adjust')).toBe(true)
    expect(checkRequirement(grants, 'users.invite')).toBe(false)
  })

  it('anyOf', () => {
    expect(checkRequirement(grants, { anyOf: ['users.invite', 'billing.points.read'] })).toBe(true)
    expect(checkRequirement(grants, { anyOf: ['users.invite', 'users.delete'] })).toBe(false)
  })

  it('allOf', () => {
    expect(checkRequirement(grants, { allOf: ['billing.a', 'billing.b'] })).toBe(true)
    expect(checkRequirement(grants, { allOf: ['billing.a', 'users.b'] })).toBe(false)
  })
})

describe('normalizeRequirement / parsePermissionConfig', () => {
  it('normalize', () => {
    expect(normalizeRequirement('a.b')).toEqual({ mode: 'single', keys: ['a.b'] })
    expect(normalizeRequirement({ anyOf: ['a', 'b'] })).toEqual({ mode: 'anyOf', keys: ['a', 'b'] })
    expect(normalizeRequirement({ allOf: ['a'] })).toEqual({ mode: 'allOf', keys: ['a'] })
  })

  it('parse', () => {
    expect(parsePermissionConfig('billing.points.adjust')).toBe('billing.points.adjust')
    expect(parsePermissionConfig({ anyOf: ['a', 'b'] })).toEqual({ anyOf: ['a', 'b'] })
    expect(parsePermissionConfig({ allOf: ['a'] })).toEqual({ allOf: ['a'] })
    expect(parsePermissionConfig('')).toBeNull()
    expect(parsePermissionConfig(null)).toBeNull()
    expect(parsePermissionConfig({ anyOf: [1] })).toBeNull()
    expect(parsePermissionConfig({})).toBeNull()
  })
})
