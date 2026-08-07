/**
 * @vafast/permission 推荐写法：createPermissionMiddleware（挂在「认证」之后）
 */
import { Server, defineRoute, defineRoutes, defineMiddleware, serve } from 'vafast'
import {
  createPermissionMiddleware,
  defineRoles,
  getPermissionCatalog,
} from '../src/index.ts'

/** 示例用假认证：生产环境换成 authWithApp */
const fakeAuth = defineMiddleware(async (_req, next) => {
  return next({
    userInfo: { id: 'u1', appId: 'a1' },
    app: { id: 'a1', name: 'demo', status: 'active' },
  })
})

const orgPermission = createPermissionMiddleware({
  roles: defineRoles({
    owner: ['*'],
    admin: ['billing.*', 'users.*'],
    finance: ['billing.points.*', 'billing.orders.*'],
    member: ['billing.points.read'],
  }),
  getRole: (req) => req.headers.get('x-role'),
})

const routes = defineRoutes([
  defineRoute({
    method: 'GET',
    path: '/health',
    name: '健康检查',
    handler: () => ({ ok: true }),
  }),
  defineRoute({
    path: '/api',
    middleware: [fakeAuth, orgPermission],
    children: [
      defineRoute({
        method: 'GET',
        path: '/billing/points/read',
        name: '积分余额',
        permission: true,
        handler: () => ({ balance: 100 }),
      }),
      defineRoute({
        method: 'POST',
        path: '/billing/points/adjust',
        name: '调整积分',
        permission: true,
        handler: () => ({ adjusted: true }),
      }),
      defineRoute({
        method: 'GET',
        path: '/admin/permissions',
        name: '权限目录',
        permission: { key: 'users.invite' },
        handler: () => getPermissionCatalog(),
      }),
    ],
  }),
])

const server = new Server(routes)

const port = Number(process.env.PORT || 3456)
serve({ fetch: server.fetch, port })
console.log(`permission example on http://localhost:${port}`)
console.log('Try: curl -H "x-role: finance" http://localhost:3456/api/billing/points/read')
