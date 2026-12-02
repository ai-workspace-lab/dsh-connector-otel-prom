import type { IncomingMessage, ServerResponse } from 'node:http'
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import {
  apply as applyOtelProm,
  CONNECTOR_ID,
  name as pluginName,
  REGISTERED_TOOL_NAMES,
  STATUS_ROUTE_PATH,
} from '../src/index.js'
import type {
  ConnectorPackageLike,
  ToolDefinitionLike,
} from '../src/types.js'

function createMockResponse() {
  let statusCode = 0
  let rawBody = ''
  const headers: Record<string, string> = {}
  const res = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v
    },
    end(chunk?: string) {
      rawBody = chunk ?? ''
    },
    get statusCode() {
      return statusCode
    },
    set statusCode(code: number) {
      statusCode = code
    },
  } as unknown as ServerResponse

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => (rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {}),
  }
}

describe('dsh-connector-otel-prom Cordis plugin', () => {
  it('loads standalone without optional services and binds connectors, credentials, tools, and webServer via ctx.inject', async () => {
    const ctx = new Context()
    const registeredPackages = new Map<string, ConnectorPackageLike>()
    const registeredTools = new Map<string, ToolDefinitionLike>()
    const routes = new Map<
      string,
      (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
    >()

    let allowDesktop = true
    const vaultToken = 'hvs.CordisTestVaultTokenSecret'
    const promBearerToken = 'prom-cordis-secret-token-xyz'

    class MockConnectors extends Service {
      constructor(c: Context) {
        super(c, 'connectors')
      }
      registerPackage(pkg: ConnectorPackageLike) {
        registeredPackages.set(pkg.packageName, pkg)
        return () => {
          registeredPackages.delete(pkg.packageName)
        }
      }
      getInstanceSettings(id: string) {
        if (id === 'vault-server') {
          return {
            enabled: true,
            baseUrl: 'https://vault.internal.svc.plus:8200',
            namespace: 'prod',
            envRef: 'VAULT_TOKEN',
          }
        }
        return { enabled: false }
      }
    }

    class MockCredentials extends Service {
      constructor(c: Context) {
        super(c, 'credentials')
      }
      async readRecord(key: string) {
        if (key === 'connectors/vault-server') {
          return { kind: 'api-key', key: vaultToken }
        }
        return undefined
      }
    }

    class MockTools extends Service {
      constructor(c: Context) {
        super(c, 'tools')
      }
      register(def: ToolDefinitionLike) {
        registeredTools.set(def.name, def)
        return () => {
          registeredTools.delete(def.name)
        }
      }
    }

    class MockWebServer extends Service {
      constructor(c: Context) {
        super(c, 'webServer')
      }
      register(route: {
        kind: 'exact'
        path: string
        handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
      }) {
        routes.set(route.path, route.handler)
        return () => {
          routes.delete(route.path)
        }
      }
      async verifyDesktop() {
        return allowDesktop
      }
    }

    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const target = String(url)
      if (target.startsWith('https://vault.internal.svc.plus:8200/v1/kv/data/')) {
        return new Response(
          JSON.stringify({
            data: {
              data: {
                metrics_url: 'https://prom.internal.svc.plus:9090',
                logs_url: 'https://loki.internal.svc.plus:3100',
                traces_url: 'https://tempo.internal.svc.plus:3200',
                alertmanager_url: 'https://am.internal.svc.plus:9093',
                auth_type: 'bearer',
                bearer_token: promBearerToken,
              },
            },
          }),
          { status: 200 },
        )
      }
      if (target.startsWith('https://prom.internal.svc.plus:9090/api/v1/query')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: { resultType: 'vector', result: [{ value: [1700000000, '1'] }] },
          }),
          { status: 200 },
        )
      }
      if (target.startsWith('https://loki.internal.svc.plus:3100/loki/api/v1/query_range')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: {
              resultType: 'streams',
              result: [{ stream: { app: 'api' }, values: [['1700000000000000000', 'ready']] }],
            },
          }),
          { status: 200 },
        )
      }
      if (target.startsWith('https://am.internal.svc.plus:9093/api/v2/alerts')) {
        return new Response(
          JSON.stringify([
            {
              fingerprint: 'fp-1',
              labels: { alertname: 'HighLatency', severity: 'warning' },
              annotations: { summary: 'p99 > 500ms' },
              startsAt: '2026-12-02T07:00:00Z',
              status: { state: 'active' },
            },
          ]),
          { status: 200 },
        )
      }
      if (target.startsWith('https://tempo.internal.svc.plus:3200/api/traces/')) {
        return new Response(
          JSON.stringify({ data: [{ traceID: 'trace-plugin-1', spans: [] }] }),
          { status: 200 },
        )
      }
      return new Response('not found', { status: 404 })
    })

    // Register plugin first without optional services to prove zero hard deps
    applyOtelProm(ctx, {}, { fetchFn: fetchMock })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(ctx.get('connectorOtelProm')).toBeDefined()
    expect(registeredPackages.size).toBe(0)
    expect(registeredTools.size).toBe(0)
    expect(routes.size).toBe(0)

    // Now mount optional Host services dynamically
    ctx.plugin(MockConnectors)
    ctx.plugin(MockCredentials)
    ctx.plugin(MockTools)
    ctx.plugin(MockWebServer)
    await new Promise((resolve) => setTimeout(resolve, 0))

    // 1. ConnectorPackage registered
    const pkg = registeredPackages.get(pluginName)
    expect(pkg).toBeDefined()
    expect(pkg?.connectors[0]?.id).toBe(CONNECTOR_ID)
    expect(pkg?.connectors[0]?.category).toBe('cloud')

    // 2. Tools registered and executable
    expect([...registeredTools.keys()]).toEqual([...REGISTERED_TOOL_NAMES])

    const promTool = registeredTools.get('obs_promql_query')!
    const promResult = await promTool.execute({ query: 'up' })
    expect(promTool.output.schema).toEqual({})
    expect(promTool.output.render({ query: 'up' }, promResult)[0]?.text).toContain('"vector"')

    const lokiTool = registeredTools.get('obs_logql_query')!
    const lokiResult = await lokiTool.execute({
      query: '{app="api"}',
      startNs: '1700000000000000000',
      endNs: '1700000060000000000',
      limit: 50,
    })
    expect(lokiTool.output.render({}, lokiResult)[0]?.text).toContain('"streams"')

    const amTool = registeredTools.get('obs_alertmanager_alerts')!
    const amResult = await amTool.execute({ active: true })
    expect(amTool.output.render({}, amResult)[0]?.text).toContain('HighLatency')

    const traceTool = registeredTools.get('obs_trace_query')!
    const traceResult = await traceTool.execute({ traceId: 'trace-plugin-1' })
    expect(traceTool.output.render({}, traceResult)[0]?.text).toContain('trace-plugin-1')

    // 3. HTTP status route guarded by verifyDesktop (200 vs 403) and zero secret leakage
    const statusHandler = routes.get(STATUS_ROUTE_PATH)
    expect(statusHandler).toBeTypeOf('function')

    const okMock = createMockResponse()
    await statusHandler!(
      {
        method: 'GET',
        url: STATUS_ROUTE_PATH,
        headers: { host: '127.0.0.1' },
      } as IncomingMessage,
      okMock.res,
    )
    expect(okMock.getStatus()).toBe(200)
    const statusBody = okMock.getBody()
    expect(statusBody.plugin).toBe(pluginName)
    expect(statusBody.connectorId).toBe(CONNECTOR_ID)
    expect(statusBody.vaultBindingPath).toBe(
      'kv/prod/svc.plus/services/sre-agent-loop/integrations/observability/default',
    )
    expect(statusBody.configured).toBe(true)
    expect(statusBody.authType).toBe('bearer')
    expect(statusBody.endpoints).toEqual({
      metricsHost: 'prom.internal.svc.plus:9090',
      logsHost: 'loki.internal.svc.plus:3100',
      tracesHost: 'tempo.internal.svc.plus:3200',
      alertmanagerHost: 'am.internal.svc.plus:9093',
    })
    expect(statusBody.tools).toEqual([...REGISTERED_TOOL_NAMES])
    const serialized = JSON.stringify(statusBody)
    expect(serialized).not.toContain(vaultToken)
    expect(serialized).not.toContain(promBearerToken)

    // 403 when verifyDesktop rejects
    allowDesktop = false
    const forbiddenMock = createMockResponse()
    await statusHandler!(
      {
        method: 'GET',
        url: STATUS_ROUTE_PATH,
        headers: { host: '127.0.0.1' },
      } as IncomingMessage,
      forbiddenMock.res,
    )
    expect(forbiddenMock.getStatus()).toBe(403)
    expect(forbiddenMock.getBody()).toEqual({ error: 'Forbidden' })

    // 405 when method is not GET
    allowDesktop = true
    const methodMock = createMockResponse()
    await statusHandler!(
      {
        method: 'POST',
        url: STATUS_ROUTE_PATH,
        headers: { host: '127.0.0.1' },
      } as IncomingMessage,
      methodMock.res,
    )
    expect(methodMock.getStatus()).toBe(405)
    expect(methodMock.getBody()).toEqual({ error: 'Method Not Allowed' })
  })

  it('returns 200 with configured=false on status when Vault credentials are missing and cleans up on plugin dispose', async () => {
    const ctx = new Context()
    const registeredPackages = new Map<string, ConnectorPackageLike>()
    const registeredTools = new Map<string, ToolDefinitionLike>()
    const routes = new Map<
      string,
      (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
    >()

    class MockConnectors extends Service {
      constructor(c: Context) {
        super(c, 'connectors')
      }
      registerPackage(pkg: ConnectorPackageLike) {
        registeredPackages.set(pkg.packageName, pkg)
        return () => {
          registeredPackages.delete(pkg.packageName)
        }
      }
    }

    class MockTools extends Service {
      constructor(c: Context) {
        super(c, 'tools')
      }
      register(def: ToolDefinitionLike) {
        registeredTools.set(def.name, def)
        return () => {
          registeredTools.delete(def.name)
        }
      }
    }

    class MockWebServer extends Service {
      constructor(c: Context) {
        super(c, 'webServer')
      }
      register(route: {
        kind: 'exact'
        path: string
        handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
      }) {
        routes.set(route.path, route.handler)
        return () => {
          routes.delete(route.path)
        }
      }
      async verifyDesktop() {
        return true
      }
    }

    ctx.plugin(MockConnectors)
    ctx.plugin(MockTools)
    ctx.plugin(MockWebServer)
    const fiber = ctx.plugin({ name: pluginName, inject: [], apply: applyOtelProm })
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(registeredPackages.has(pluginName)).toBe(true)
    expect(registeredTools.size).toBe(REGISTERED_TOOL_NAMES.length)
    expect(routes.has(STATUS_ROUTE_PATH)).toBe(true)

    const statusMock = createMockResponse()
    await routes.get(STATUS_ROUTE_PATH)!(
      {
        method: 'GET',
        url: `${STATUS_ROUTE_PATH}?scope=uat&binding=edge`,
        headers: { host: '127.0.0.1' },
      } as IncomingMessage,
      statusMock.res,
    )
    expect(statusMock.getStatus()).toBe(200)
    const body = statusMock.getBody()
    expect(body.configured).toBe(false)
    expect(body.vaultBindingPath).toBe(
      'kv/uat/svc.plus/services/sre-agent-loop/integrations/observability/edge',
    )
    expect(body.endpoints).toEqual({
      metricsHost: null,
      logsHost: null,
      tracesHost: null,
      alertmanagerHost: null,
    })
    expect(body.tools).toEqual([...REGISTERED_TOOL_NAMES])

    await fiber.dispose()
    expect(registeredPackages.has(pluginName)).toBe(false)
    expect(registeredTools.size).toBe(0)
    expect(routes.has(STATUS_ROUTE_PATH)).toBe(false)
  })
})
