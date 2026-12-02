import type { IncomingMessage, ServerResponse } from 'node:http'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  AlertmanagerClient,
  LokiClient,
  PrometheusClient,
  TraceClient,
} from './clients.js'
import type {
  AlertmanagerAlert,
  AlertmanagerListAlertsParams,
  ConnectorDefinitionLike,
  ConnectorsServiceLike,
  CredentialsServiceLike,
  LokiQueryResponse,
  ObservabilityVaultConfig,
  OtelPromConnectorStatus,
  OtelPromPluginConfig,
  PromqlQueryResponse,
  ToolDefinitionLike,
  ToolExecutionContextLike,
  ToolOutputBlock,
  ToolsServiceLike,
  TraceQueryParams,
  TraceQueryResponse,
  WebServerLike,
} from './types.js'
import {
  buildObservabilityVaultLogicalPath,
  DEFAULT_OBSERVABILITY_BINDING,
  DEFAULT_OBSERVABILITY_SCOPE,
  DEFAULT_VAULT_MOUNT,
  fetchObservabilityConfigFromVault,
  redactSecrets,
  toEndpointHosts,
} from './vault-kv.js'

export * from './types.js'
export * from './vault-kv.js'
export * from './clients.js'

export const name = '@ai-workspace-lab/dsh-connector-otel-prom'
export const inject: string[] = []

export const CONNECTOR_ID = 'otel-prometheus'
export const STATUS_ROUTE_PATH = '/plugins/connector-otel-prom/status'
export const REGISTERED_TOOL_NAMES = [
  'obs_promql_query',
  'obs_logql_query',
  'obs_trace_query',
  'obs_alertmanager_alerts',
] as const

export const Config = z.object({
  vaultUrl: z.string().default(''),
  vaultNamespace: z.string().default(''),
  vaultMount: z.string().default(DEFAULT_VAULT_MOUNT),
  defaultScope: z.string().default(DEFAULT_OBSERVABILITY_SCOPE),
  defaultBinding: z.string().default(DEFAULT_OBSERVABILITY_BINDING),
  timeoutMs: z.number().default(10_000),
})

declare module '@deepseek-ai/cordis' {
  interface Context {
    connectorOtelProm: OtelPromConnectorService
  }
}

export const OTEL_PROM_CONNECTOR_DEFINITION: ConnectorDefinitionLike = {
  id: CONNECTOR_ID,
  name: 'Prometheus / VictoriaMetrics / Alertmanager (OTel)',
  shortDescEn: 'OpenTelemetry observability connector (PromQL, Loki LogQL, Alertmanager v2) backed by Vault KV v2.',
  shortDescZh: '基于 Vault KV v2 凭据的 OpenTelemetry 可观测性连接器（PromQL、Loki LogQL 与 Alertmanager v2）。',
  category: 'cloud',
  source: 'package',
  packageName: name,
  authMethods: ['none', 'token', 'header'],
  defaultAuthHeader: 'Authorization',
  defaultAuthPrefix: 'Bearer',
  fields: [
    { key: 'baseUrl', labelKey: 'fieldBaseUrl', placeholder: 'https://prometheus.internal' },
    { key: 'namespace', labelKey: 'fieldNamespace', placeholder: 'prod' },
  ],
  supportsMcp: false,
}

export interface OtelPromServiceDeps {
  readonly fetchFn?: typeof fetch | undefined
  readonly vaultToken?: string | undefined
  readonly env?: Readonly<Record<string, string | undefined>> | undefined
}

export interface PromqlToolInput {
  readonly query: string
  readonly time?: string | number | undefined
  readonly start?: string | number | undefined
  readonly end?: string | number | undefined
  readonly step?: string | number | undefined
  readonly scope?: string | undefined
  readonly binding?: string | undefined
  readonly timeoutMs?: number | undefined
}

export interface LogqlToolInput {
  readonly query: string
  readonly startNs: string | number | bigint
  readonly endNs: string | number | bigint
  readonly limit?: number | undefined
  readonly direction?: 'forward' | 'backward' | undefined
  readonly scope?: string | undefined
  readonly binding?: string | undefined
  readonly timeoutMs?: number | undefined
}

export interface AlertmanagerAlertsToolInput extends AlertmanagerListAlertsParams {
  readonly scope?: string | undefined
  readonly binding?: string | undefined
  readonly timeoutMs?: number | undefined
}

export interface TraceQueryToolInput extends TraceQueryParams {
  readonly scope?: string | undefined
  readonly binding?: string | undefined
  readonly timeoutMs?: number | undefined
}

export class OtelPromConnectorService extends Service {
  readonly #config: OtelPromPluginConfig
  readonly #fetchFn: typeof fetch
  readonly #vaultTokenOverride: string | undefined
  readonly #env: Readonly<Record<string, string | undefined>> | undefined
  #connectors: ConnectorsServiceLike | undefined
  #credentials: CredentialsServiceLike | undefined
  #registeredTools: string[] = []

  constructor(
    ctx: Context,
    config: Partial<OtelPromPluginConfig> = {},
    deps: OtelPromServiceDeps = {},
  ) {
    super(ctx, 'connectorOtelProm')
    this.#config = {
      vaultUrl: config.vaultUrl ?? '',
      vaultNamespace: config.vaultNamespace ?? '',
      vaultMount: config.vaultMount || DEFAULT_VAULT_MOUNT,
      defaultScope: config.defaultScope ?? DEFAULT_OBSERVABILITY_SCOPE,
      defaultBinding: config.defaultBinding || DEFAULT_OBSERVABILITY_BINDING,
      timeoutMs: config.timeoutMs ?? 10_000,
    }
    this.#fetchFn = deps.fetchFn ?? fetch
    this.#vaultTokenOverride = deps.vaultToken
    this.#env = deps.env
  }

  bindConnectorsService(service: ConnectorsServiceLike | undefined): void {
    this.#connectors = service
  }

  bindCredentialsService(service: CredentialsServiceLike | undefined): void {
    this.#credentials = service
  }

  setRegisteredTools(tools: readonly string[]): void {
    this.#registeredTools = [...tools]
  }

  getRegisteredTools(): readonly string[] {
    return [...this.#registeredTools]
  }

  getVaultBindingPath(scope?: string, binding?: string): string {
    return buildObservabilityVaultLogicalPath({
      mount: this.#config.vaultMount,
      scope: scope?.trim() || this.#config.defaultScope,
      binding: binding?.trim() || this.#config.defaultBinding,
    })
  }

  async resolveObservabilityConfig(options: {
    readonly scope?: string | undefined
    readonly binding?: string | undefined
    readonly signal?: AbortSignal | undefined
    readonly timeoutMs?: number | undefined
  } = {}): Promise<ObservabilityVaultConfig> {
    return fetchObservabilityConfigFromVault({
      connectors: this.#connectors,
      credentials: this.#credentials,
      vaultUrl: this.#config.vaultUrl || undefined,
      vaultNamespace: this.#config.vaultNamespace || undefined,
      vaultToken: this.#vaultTokenOverride,
      mount: this.#config.vaultMount,
      scope: options.scope?.trim() || this.#config.defaultScope,
      binding: options.binding?.trim() || this.#config.defaultBinding,
      timeoutMs: options.timeoutMs ?? this.#config.timeoutMs,
      signal: options.signal,
      fetchFn: this.#fetchFn,
      env: this.#env,
    })
  }

  async queryPromql(
    input: PromqlToolInput,
    signal?: AbortSignal,
  ): Promise<PromqlQueryResponse> {
    const obsConfig = await this.resolveObservabilityConfig({
      scope: input.scope,
      binding: input.binding,
      signal,
      timeoutMs: input.timeoutMs,
    })
    if (!obsConfig.metricsUrl) {
      throw new Error(`metrics_url is not configured at Vault path "${obsConfig.logicalPath}"`)
    }
    const client = new PrometheusClient({
      baseUrl: obsConfig.metricsUrl,
      auth: obsConfig,
      timeoutMs: input.timeoutMs ?? this.#config.timeoutMs,
      fetchFn: this.#fetchFn,
    })
    if (input.start !== undefined && input.end !== undefined && input.step !== undefined) {
      return client.queryRange(input.query, input.start, input.end, input.step, {
        signal,
        timeoutMs: input.timeoutMs,
      })
    }
    return client.queryInstant(input.query, input.time, {
      signal,
      timeoutMs: input.timeoutMs,
    })
  }

  async queryLogql(
    input: LogqlToolInput,
    signal?: AbortSignal,
  ): Promise<LokiQueryResponse> {
    const obsConfig = await this.resolveObservabilityConfig({
      scope: input.scope,
      binding: input.binding,
      signal,
      timeoutMs: input.timeoutMs,
    })
    if (!obsConfig.logsUrl) {
      throw new Error(`logs_url is not configured at Vault path "${obsConfig.logicalPath}"`)
    }
    const client = new LokiClient({
      baseUrl: obsConfig.logsUrl,
      auth: obsConfig,
      timeoutMs: input.timeoutMs ?? this.#config.timeoutMs,
      fetchFn: this.#fetchFn,
    })
    return client.queryLogs(input.query, input.startNs, input.endNs, input.limit, {
      direction: input.direction,
      signal,
      timeoutMs: input.timeoutMs,
    })
  }

  async listAlerts(
    input: AlertmanagerAlertsToolInput = {},
    signal?: AbortSignal,
  ): Promise<AlertmanagerAlert[]> {
    const obsConfig = await this.resolveObservabilityConfig({
      scope: input.scope,
      binding: input.binding,
      signal,
      timeoutMs: input.timeoutMs,
    })
    if (!obsConfig.alertmanagerUrl) {
      throw new Error(`alertmanager_url is not configured at Vault path "${obsConfig.logicalPath}"`)
    }
    const client = new AlertmanagerClient({
      baseUrl: obsConfig.alertmanagerUrl,
      auth: obsConfig,
      timeoutMs: input.timeoutMs ?? this.#config.timeoutMs,
      fetchFn: this.#fetchFn,
    })
    return client.listAlerts(input, {
      signal,
      timeoutMs: input.timeoutMs,
    })
  }

  async queryTraces(
    input: TraceQueryToolInput = {},
    signal?: AbortSignal,
  ): Promise<TraceQueryResponse> {
    const obsConfig = await this.resolveObservabilityConfig({
      scope: input.scope,
      binding: input.binding,
      signal,
      timeoutMs: input.timeoutMs,
    })
    if (!obsConfig.tracesUrl) {
      throw new Error(`traces_url is not configured at Vault path "${obsConfig.logicalPath}"`)
    }
    const client = new TraceClient({
      baseUrl: obsConfig.tracesUrl,
      auth: obsConfig,
      timeoutMs: input.timeoutMs ?? this.#config.timeoutMs,
      fetchFn: this.#fetchFn,
    })
    return client.queryTraces(input, {
      signal,
      timeoutMs: input.timeoutMs,
    })
  }

  async getStatus(options: {
    readonly scope?: string | undefined
    readonly binding?: string | undefined
  } = {}): Promise<OtelPromConnectorStatus> {
    const vaultBindingPath = this.getVaultBindingPath(options.scope, options.binding)
    const tools = this.getRegisteredTools()

    try {
      const obsConfig = await this.resolveObservabilityConfig(options)
      return {
        plugin: name,
        connectorId: CONNECTOR_ID,
        vaultBindingPath: obsConfig.logicalPath,
        configured: Boolean(
          obsConfig.metricsUrl ||
            obsConfig.logsUrl ||
            obsConfig.tracesUrl ||
            obsConfig.alertmanagerUrl ||
            obsConfig.otlpEndpoint ||
            obsConfig.datawayUrl,
        ),
        authType: obsConfig.authType,
        region: obsConfig.region ?? null,
        endpoints: toEndpointHosts(obsConfig),
        tools,
      }
    } catch (err) {
      return {
        plugin: name,
        connectorId: CONNECTOR_ID,
        vaultBindingPath,
        configured: false,
        authType: null,
        endpoints: toEndpointHosts(undefined),
        tools,
        warning: redactSecrets(err, [this.#vaultTokenOverride]),
      }
    }
  }
}

function formatToolOutput(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return ''
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

function renderToolOutput(_args: unknown, value: unknown): ToolOutputBlock[] {
  return [{ type: 'text', text: formatToolOutput(value) }]
}

function asRecord(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error('Tool arguments must be a JSON object')
  }
  return args as Record<string, unknown>
}

function optionalString(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key]
  if (val === undefined || val === null) return undefined
  if (typeof val === 'string') return val.trim() || undefined
  throw new Error(`Argument "${key}" must be a string`)
}

function optionalNumber(obj: Record<string, unknown>, key: string): number | undefined {
  const val = obj[key]
  if (val === undefined || val === null) return undefined
  if (typeof val === 'number' && Number.isFinite(val)) return val
  throw new Error(`Argument "${key}" must be a finite number`)
}

function optionalBoolean(obj: Record<string, unknown>, key: string): boolean | undefined {
  const val = obj[key]
  if (val === undefined || val === null) return undefined
  if (typeof val === 'boolean') return val
  throw new Error(`Argument "${key}" must be a boolean`)
}

function optionalTimestamp(obj: Record<string, unknown>, key: string): string | number | undefined {
  const val = obj[key]
  if (val === undefined || val === null) return undefined
  if (typeof val === 'string') return val.trim() || undefined
  if (typeof val === 'number' && Number.isFinite(val)) return val
  throw new Error(`Argument "${key}" must be a string or finite number`)
}

export function createObservabilityToolDefinitions(
  service: OtelPromConnectorService,
): ToolDefinitionLike[] {
  return [
    {
      name: 'obs_promql_query',
      description:
        'Execute an instant or range PromQL query against Prometheus or VictoriaMetrics using Vault KV v2 credentials.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'PromQL expression to evaluate.' },
          time: { type: 'string', description: 'Optional evaluation timestamp (RFC3339 or Unix seconds) for instant queries.' },
          start: { type: 'string', description: 'Optional range start timestamp (RFC3339 or Unix seconds).' },
          end: { type: 'string', description: 'Optional range end timestamp (RFC3339 or Unix seconds).' },
          step: { type: 'string', description: 'Optional range step duration (e.g. 60s or 1m).' },
          scope: { type: 'string', description: 'Vault observability scope override.' },
          binding: { type: 'string', description: 'Vault observability binding name override.' },
        },
        required: ['query'],
      },
      output: {
        schema: {},
        render: renderToolOutput,
      },
      execute: async (args: unknown, exec?: ToolExecutionContextLike) => {
        const input = asRecord(args)
        const query = optionalString(input, 'query')
        if (!query) throw new Error('Missing required argument "query"')
        return service.queryPromql(
          {
            query,
            time: optionalTimestamp(input, 'time'),
            start: optionalTimestamp(input, 'start'),
            end: optionalTimestamp(input, 'end'),
            step: optionalTimestamp(input, 'step'),
            scope: optionalString(input, 'scope'),
            binding: optionalString(input, 'binding'),
          },
          exec?.signal,
        )
      },
    },
    {
      name: 'obs_logql_query',
      description:
        'Query Grafana Loki logs via LogQL (/loki/api/v1/query_range) using Vault KV v2 credentials.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'LogQL stream selector and pipeline query.' },
          startNs: { type: 'string', description: 'Start timestamp in nanoseconds (or RFC3339).' },
          endNs: { type: 'string', description: 'End timestamp in nanoseconds (or RFC3339).' },
          limit: { type: 'integer', description: 'Maximum log entries to return (1..5000).' },
          direction: { type: 'string', enum: ['forward', 'backward'], description: 'Log scan direction.' },
          scope: { type: 'string', description: 'Vault observability scope override.' },
          binding: { type: 'string', description: 'Vault observability binding name override.' },
        },
        required: ['query', 'startNs', 'endNs'],
      },
      output: {
        schema: {},
        render: renderToolOutput,
      },
      execute: async (args: unknown, exec?: ToolExecutionContextLike) => {
        const input = asRecord(args)
        const query = optionalString(input, 'query')
        const startNs = optionalTimestamp(input, 'startNs')
        const endNs = optionalTimestamp(input, 'endNs')
        if (!query) throw new Error('Missing required argument "query"')
        if (startNs === undefined) throw new Error('Missing required argument "startNs"')
        if (endNs === undefined) throw new Error('Missing required argument "endNs"')
        const direction = optionalString(input, 'direction')
        if (direction !== undefined && direction !== 'forward' && direction !== 'backward') {
          throw new Error('Argument "direction" must be "forward" or "backward"')
        }
        return service.queryLogql(
          {
            query,
            startNs,
            endNs,
            limit: optionalNumber(input, 'limit'),
            direction,
            scope: optionalString(input, 'scope'),
            binding: optionalString(input, 'binding'),
          },
          exec?.signal,
        )
      },
    },
    {
      name: 'obs_trace_query',
      description:
        'Query distributed traces from Jaeger, VictoriaTraces, Tempo, or Guance Cloud (观测云) OpenAPI using Vault KV v2 credentials.',
      parameters: {
        type: 'object',
        properties: {
          traceId: { type: 'string', description: 'Exact trace ID to inspect.' },
          service: { type: 'string', description: 'Service name filter.' },
          operation: { type: 'string', description: 'Operation / span name filter.' },
          startMs: { type: 'integer', description: 'Start timestamp in epoch milliseconds.' },
          endMs: { type: 'integer', description: 'End timestamp in epoch milliseconds.' },
          limit: { type: 'integer', description: 'Maximum traces/spans to return (1..200).' },
          scope: { type: 'string', description: 'Vault observability scope override.' },
          binding: { type: 'string', description: 'Vault observability binding name override.' },
        },
      },
      output: {
        schema: {},
        render: renderToolOutput,
      },
      execute: async (args: unknown, exec?: ToolExecutionContextLike) => {
        const input = args === undefined ? {} : asRecord(args)
        return service.queryTraces(
          {
            traceId: optionalString(input, 'traceId'),
            service: optionalString(input, 'service'),
            operation: optionalString(input, 'operation'),
            startMs: optionalNumber(input, 'startMs'),
            endMs: optionalNumber(input, 'endMs'),
            limit: optionalNumber(input, 'limit'),
            scope: optionalString(input, 'scope'),
            binding: optionalString(input, 'binding'),
          },
          exec?.signal,
        )
      },
    },
    {
      name: 'obs_alertmanager_alerts',
      description:
        'List alerts from Prometheus Alertmanager v2 API (/api/v2/alerts) or Guance Cloud abnormal events using Vault KV v2 credentials.',
      parameters: {
        type: 'object',
        properties: {
          active: { type: 'boolean', description: 'Include active alerts.' },
          silenced: { type: 'boolean', description: 'Include silenced alerts.' },
          inhibited: { type: 'boolean', description: 'Include inhibited alerts.' },
          unprocessed: { type: 'boolean', description: 'Include unprocessed alerts.' },
          filter: {
            type: 'array',
            items: { type: 'string' },
            description: 'Alertmanager matcher filters (e.g. severity="critical").',
          },
          receiver: { type: 'string', description: 'Filter by receiver regex.' },
          limit: { type: 'integer', description: 'Maximum alerts to return (1..1000).' },
          scope: { type: 'string', description: 'Vault observability scope override.' },
          binding: { type: 'string', description: 'Vault observability binding name override.' },
        },
      },
      output: {
        schema: {},
        render: renderToolOutput,
      },
      execute: async (args: unknown, exec?: ToolExecutionContextLike) => {
        const input = args === undefined ? {} : asRecord(args)
        const rawFilter = input.filter
        let filter: string[] | undefined
        if (rawFilter !== undefined) {
          if (!Array.isArray(rawFilter) || !rawFilter.every((v) => typeof v === 'string')) {
            throw new Error('Argument "filter" must be an array of strings')
          }
          filter = rawFilter
        }
        return service.listAlerts(
          {
            active: optionalBoolean(input, 'active'),
            silenced: optionalBoolean(input, 'silenced'),
            inhibited: optionalBoolean(input, 'inhibited'),
            unprocessed: optionalBoolean(input, 'unprocessed'),
            filter,
            receiver: optionalString(input, 'receiver'),
            limit: optionalNumber(input, 'limit'),
            scope: optionalString(input, 'scope'),
            binding: optionalString(input, 'binding'),
          },
          exec?.signal,
        )
      },
    },
  ]
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function parseQuery(rawUrl: string | undefined): URLSearchParams {
  if (!rawUrl) return new URLSearchParams()
  try {
    return new URL(rawUrl, 'http://127.0.0.1').searchParams
  } catch {
    return new URLSearchParams()
  }
}

export function applyOtelPromRoutes(
  server: WebServerLike,
  service: OtelPromConnectorService,
): () => void {
  if (typeof server.register !== 'function') {
    return () => {}
  }

  const verify = async (req: IncomingMessage): Promise<boolean> => {
    if (typeof server.verifyDesktop === 'function') {
      return server.verifyDesktop(req)
    }
    const host = (req.headers.host ?? '').toLowerCase()
    return host.startsWith('127.0.0.1') || host.startsWith('localhost')
  }

  return server.register({
    kind: 'exact',
    path: STATUS_ROUTE_PATH,
    handler: async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      if (!(await verify(req))) {
        sendJson(res, 403, { error: 'Forbidden' })
        return
      }
      if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
        sendJson(res, 405, { error: 'Method Not Allowed' })
        return
      }
      const query = parseQuery(req.url)
      const scope = query.get('scope')?.trim() || undefined
      const binding = query.get('binding')?.trim() || undefined
      const status = await service.getStatus({ scope, binding })
      sendJson(res, 200, status)
    },
  })
}

function bindOptionalService<T>(
  ctx: Context,
  serviceName: string,
  onReady: (service: T, subCtx: Context) => (() => void) | void,
): void {
  const injectFn = (ctx as unknown as {
    inject?: (deps: string[], cb: (c: Context) => void) => void
  }).inject
  if (typeof injectFn !== 'function') {
    return
  }
  injectFn.call(ctx, [serviceName], (subCtx: Context) => {
    const instance = (
      (subCtx as unknown as { get?: (k: string) => unknown }).get?.(serviceName) ??
      (subCtx as unknown as Record<string, unknown>)[serviceName]
    ) as T | undefined
    if (!instance) return
    const dispose = onReady(instance, subCtx)
    if (typeof dispose === 'function') {
      subCtx.effect(() => dispose, `dsh-connector-otel-prom: ${serviceName}`)
    }
  })
}

export function apply(
  ctx: Context,
  config: Partial<OtelPromPluginConfig> = {},
  deps: OtelPromServiceDeps = {},
): void {
  const service = new OtelPromConnectorService(ctx, config, deps)

  bindOptionalService<CredentialsServiceLike>(ctx, 'credentials', (credentials) => {
    service.bindCredentialsService(credentials)
    return () => {
      service.bindCredentialsService(undefined)
    }
  })

  bindOptionalService<ConnectorsServiceLike>(ctx, 'connectors', (connectors) => {
    service.bindConnectorsService(connectors)
    const disposePkg =
      typeof connectors.registerPackage === 'function'
        ? connectors.registerPackage({
            packageName: name,
            connectors: [OTEL_PROM_CONNECTOR_DEFINITION],
          })
        : undefined
    return () => {
      disposePkg?.()
      service.bindConnectorsService(undefined)
    }
  })

  bindOptionalService<ToolsServiceLike>(ctx, 'tools', (tools) => {
    if (typeof tools.register !== 'function') return undefined
    const defs = createObservabilityToolDefinitions(service)
    const disposers = defs.map((def) => tools.register(def))
    service.setRegisteredTools(defs.map((def) => def.name))
    return () => {
      for (const dispose of disposers) {
        dispose()
      }
      service.setRegisteredTools([])
    }
  })

  bindOptionalService<WebServerLike>(ctx, 'webServer', (webServer) => {
    return applyOtelPromRoutes(webServer, service)
  })
}
