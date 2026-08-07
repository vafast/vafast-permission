/**
 * @vafast/permission 最小示例
 */
import { Server, defineRoute, defineRoutes, serve } from 'vafast'
import {
  permission,
  defineRoles,
  createRoleResolver,
  getPermissionCatalog,
  requirePermission,
} from '../src/index.ts'

const roles = defineRoles({
  owner: ['*'],
  admin: ['billing.*', 'users.*'],
  finance: ['billing.points.*', 'billing.orders.*'],
  member: ['billing.points.read'],
})

const resolve = createRoleResolver({
  getRole: (req) => req.headers.get('x-role'),
  roles,
})

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/health',
    name: '健康检查',
    handler: () => ({ ok: true }),
  }),
  defineRoute({
    method: 'GET',
    path: '/billing/points',
    name: '积分余额',
    description: '只读',
    permission: 'billing.points.read',
    handler: () => ({ balance: 100 }),
  }),
  defineRoute({
    method: 'POST',
    path: '/billing/points/adjust',
    name: '调整积分',
    description: '管理操作',
    permission: 'billing.points.adjust',
    handler: () => ({ adjusted: true }),
  }),
  defineRoute({
    method: 'POST',
    path: '/users/invite',
    name: '邀请成员',
    permission: 'users.invite',
    middleware: [requirePermission('users.invite', { resolve })],
    handler: () => ({ invited: true }),
  }),
  defineRoute({
    method: 'GET',
    path: '/admin/permissions',
    name: '权限目录',
    description: '给管理端级联选择器用',
    permission: 'users.invite',
    handler: () => getPermissionCatalog(),
  }),
])

const server = new Server(routes)
server.use(permission({ resolve }))

const port = Number(process.env.PORT || 3456)
serve({ fetch: server.fetch, port })
console.log(`permission example on http://localhost:${port}`)
console.log('Try: curl -H "x-role: finance" http://localhost:3456/billing/points')

export { server, roles }
