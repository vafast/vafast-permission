# @vafast/permission

声明式权限中间件：在路由上声明 permission key，通过**可插拔 Resolver** 解析当前主体的 grants，再做通配匹配。

设计对齐 [`@vafast/webhook`](https://github.com/vafast/vafast-webhook)：路由扩展 + 中间件 + 目录查询。与具体「组织 / 租户」模型解耦，第三方可用 JWT claims、静态角色表或自有 DB。

完整文档：[Permission](https://vafast.dev/middleware/permission)

## 先搞清几个概念

### Permission key

点分字符串，建议 `{domain}.{module}.{action}`：

| key | 含义 |
|-----|------|
| `billing.points.adjust` | 精确权限 |
| `billing.points.*` | 积分模块下全部 |
| `billing.*` | billing 域下全部 |
| `*` | 全部权限 |

**Grant 侧**可带通配；**路由需求**通常写精确 key（也可 `anyOf` / `allOf`）。

### Resolver（类似 webhook 的 storage）

中间件不关心角色从哪来，只调用：

```ts
resolve(req) → { grants, role? } | null
```

- `null` → **401**（未认证 / 无法解析主体）
- 有主体但 grants 不满足 → **403**

### 两种挂法

| API | 场景 |
|-----|------|
| `permission({ resolve })` + 路由字段 `permission` | 全局，像 webhook |
| `requirePermission('a.b', { resolve })` | 单路由显式声明 |

### 与 webhook 对齐：`permission: true`

默认**从路径推导** key（规则同 webhook eventKey）：

| 路径 | pathPrefix | 自动 key |
|------|------------|----------|
| `/billing/points/adjust` | （无） | `billing.points.adjust` |
| `/restfulApi/auth/signIn` | `/restfulApi` | `auth.signIn` |

```typescript
permission: true                    // 推荐：跟路径走
permission: {}                      // 同 true
permission: 'billing.points.adjust' // 显式（改路径也不想动角色表时）
permission: { key: '...' }          // 同上
permission: { anyOf: ['a', 'b'] }   // 组合仍手写
```

## 安装

```bash
npm install @vafast/permission
```

## 快速开始

业务侧封装一次，挂在**认证之后**的路由组上：

```typescript
import { Server, defineRoute, defineRoutes, serve } from 'vafast'
import {
  createPermissionMiddleware,
  defineRoles,
} from '@vafast/permission'

export const orgPermission = createPermissionMiddleware({
  pathPrefix: '/billingRestfulApi', // 与 webhook 一样，有统一前缀才写
  roles: defineRoles({
    owner: ['*'],
    admin: ['billing.*', 'users.*'],
    finance: ['billing.points.*'],
    member: ['billing.points.read'],
  }),
  getRole: (req) => req.headers.get('x-role'), // 业务里改成查 auth
})

const routes = defineRoutes([
  defineRoute({
    path: '/billingRestfulApi',
    middleware: [/* authWithApp, */ orgPermission],
    children: [
      defineRoute({
        method: 'POST',
        path: '/billing/points/adjust',
        permission: true, // → billing.points.adjust
        handler: () => ({ ok: true }),
      }),
    ],
  }),
])

const server = new Server(routes)
serve({ fetch: server.fetch, port: 3000 })
```

> 不要 `server.use(orgPermission)`（会早于路由 auth）。webhook 可以 `server.use`，因为它在 `next()` 后发事件。

## 用法

### 路由字段

```typescript
permission: true
permission: 'billing.points.adjust'
permission: { key: 'billing.points.adjust' }
permission: { anyOf: ['billing.points.adjust', 'billing.points.batchAdjust'] }
permission: { allOf: ['billing.orders.read', 'billing.orders.refund'] }
```

### 与 @vafast/auth-middleware 组合

```typescript
import { authWithApp } from '@vafast/auth-middleware'
import {
  requirePermission,
  createLocalsResolver,
  defineRoles,
  createCachedResolver,
} from '@vafast/permission'

const roles = defineRoles({
  owner: ['*'],
  admin: ['billing.*'],
  member: ['billing.points.read'],
})

// 业务侧先把 orgRole 写入 locals，或在 mapLocals 里调自己的 auth API
const resolve = createCachedResolver(
  createLocalsResolver({
    getRole: (locals) => locals.orgRole as string | undefined,
    roles,
  }),
  {
    cacheKey: (req) => {
      const locals = (req as unknown as { __locals?: { userInfo?: { id?: string }; app?: { id?: string } } }).__locals
      const uid = locals?.userInfo?.id
      const appId = locals?.app?.id
      return uid && appId ? `${uid}:${appId}` : null
    },
    ttlMs: 60_000,
  },
)

defineRoute({
  method: 'POST',
  path: '/points/adjust',
  middleware: [
    authWithApp,
    // 此处应先有一步写入 orgRole；亦可用 createRoleResolver 直接打 auth-server
    requirePermission('billing.points.adjust', { resolve }),
  ],
  handler: () => ({ ok: true }),
})
```

### 管理端级联目录

```typescript
import { getPermissionCatalog, buildPermissionTree } from '@vafast/permission'

// 从已注册路由收集
const catalog = getPermissionCatalog()

// 或纯 key 列表
const tree = buildPermissionTree([
  'billing.points.adjust',
  'billing.points.read',
  'users.invite',
])
```

## API

| 导出 | 说明 |
|------|------|
| `createPermissionMiddleware({ roles, getRole, pathPrefix?, cache? })` | **推荐**：一步创建；`cache` 可选，默认不缓存 |
| `cacheKeyFromUserAndApp` | 常用 cacheKey：`userId:appId` |
| `permission(options)` | 底层全局中间件（自带 resolve 时用） |
| `requirePermission(req, options)` | 路由级中间件（显式 key） |
| `defineRoles` / `resolveRoleGrants` / `mergeGrants` | 角色权限包 |
| `createStaticResolver` / `createRoleResolver` / `createLocalsResolver` | 解析器工厂 |
| `createCachedResolver` / `withResolverCache` | 缓存包装 |
| `matchPermission` / `hasPermission` / `checkRequirement` | 纯函数匹配 |
| `generatePermissionKey` / `resolvePermissionConfig` | 路径推导 |
| `getPermissionCatalog` / `buildPermissionTree` | 目录 / 级联树 |
| `PermissionRouteExtensions` | `withContext` 类型扩展 |

## 注意事项

- 本包做**授权**，不做登录；请先挂认证中间件。
- 推荐 `permission: true`；路径会变但角色表要稳定时再写显式 `key`。
- 通配只支持 grant 侧的 `*` 与 `prefix.*`（与 webhook 订阅通配一致）。
- 全局 `permission()` 依赖 Server 初始化后的 RouteRegistry；未就绪时放行。
- 不绑定任何云厂商或 Ones 组织模型；组织角色只是 Resolver 的一种实现。

## 相关链接

- [文档站点 · Permission](https://vafast.dev/middleware/permission)
- [@vafast/auth-middleware](https://github.com/vafast/vafast-auth-middleware)
- [@vafast/webhook](https://github.com/vafast/vafast-webhook)

## License

MIT
