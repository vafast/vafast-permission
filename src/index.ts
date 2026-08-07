/**
 * @vafast/permission
 *
 * 声明式权限中间件：路由声明 permission key，通过可插拔 Resolver 解析主体 grants。
 * 设计对齐 @vafast/webhook（路由扩展 + 全局中间件 + 目录查询）。
 */

export type {
  PermissionRequirement,
  PermissionConfig,
  PermissionConfigOptions,
  PermissionRouteExtensions,
  PermissionSubject,
  PermissionResolver,
  PermissionContext,
  PermissionDefinition,
  PermissionTreeNode,
  PermissionDeniedInfo,
} from './types.js'

export {
  matchPermission,
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
  normalizeRequirement,
  checkRequirement,
  generatePermissionKey,
  stripPathPrefix,
  resolvePermissionConfig,
  parsePermissionConfig,
} from './match.js'

export {
  defineRoles,
  resolveRoleGrants,
  mergeGrants,
  type RoleGrantsMap,
} from './roles.js'

export {
  toResolver,
  createStaticResolver,
  createRoleResolver,
  createLocalsResolver,
  withResolverCache,
  createCachedResolver,
  type RoleResolverOptions,
  type LocalsResolverOptions,
  type CachedResolverOptions,
} from './resolve.js'

export {
  requirePermission,
  permission,
  createPermissionMiddleware,
  cacheKeyFromUserAndApp,
  type RequirePermissionOptions,
  type PermissionMiddlewareOptions,
  type CreatePermissionMiddlewareOptions,
  type PermissionCacheOptions,
} from './middleware.js'

export {
  getAllPermissionDefinitions,
  getPermissionsByCategory,
  buildPermissionTree,
  getPermissionCatalog,
} from './catalog.js'
