import type { IncomingMessage, ServerResponse } from 'node:http'

export type ObservabilityAuthType = 'none' | 'bearer' | 'basic' | 'df-api-key' | 'api-key'

export interface ObservabilityAuthConfig {
  readonly authType: ObservabilityAuthType
  readonly username?: string | undefined
  readonly password?: string | undefined
  readonly bearerToken?: string | undefined
  readonly apiKey?: string | undefined
  readonly authHeader?: string | undefined
}

export interface ObservabilityVaultConfig extends ObservabilityAuthConfig {
  readonly logicalPath: string
  readonly apiPath: string
  readonly vaultHost: string
  readonly region?: string | undefined
  readonly metricsUrl?: string | undefined
  readonly logsUrl?: string | undefined
  readonly tracesUrl?: string | undefined
  readonly alertmanagerUrl?: string | undefined
  readonly otlpEndpoint?: string | undefined
  readonly datawayUrl?: string | undefined
  readonly version?: number | undefined
}

export interface ObservabilityEndpointHosts {
  readonly metricsHost: string | null
  readonly logsHost: string | null
  readonly tracesHost: string | null
  readonly alertmanagerHost: string | null
  readonly otlpHost?: string | null | undefined
  readonly datawayHost?: string | null | undefined
}

export interface OtelPromConnectorStatus {
  readonly plugin: string
  readonly connectorId: string
  readonly vaultBindingPath: string
  readonly configured: boolean
  readonly authType: ObservabilityAuthType | null
  readonly region?: string | null | undefined
  readonly endpoints: ObservabilityEndpointHosts
  readonly tools: readonly string[]
  readonly warning?: string | undefined
}

export interface OtelPromPluginConfig {
  readonly vaultUrl: string
  readonly vaultNamespace: string
  readonly vaultMount: string
  readonly defaultScope: string
  readonly defaultBinding: string
  readonly timeoutMs: number
}

export interface ConnectorDefinitionLike {
  readonly id: string
  readonly name: string
  readonly shortDescEn: string
  readonly shortDescZh: string
  readonly category: 'code' | 'communication' | 'productivity' | 'security' | 'cloud' | 'custom'
  readonly source: 'builtin' | 'custom' | 'package'
  readonly packageName?: string | undefined
  readonly authMethods: readonly ('oidc' | 'oauth' | 'token' | 'header' | 'none')[]
  readonly defaultBaseUrl?: string | undefined
  readonly defaultAuthHeader?: string | undefined
  readonly defaultAuthPrefix?: string | undefined
  readonly defaultEnvRef?: string | undefined
  readonly docsUrl?: string | undefined
  readonly fields: readonly {
    readonly key: 'baseUrl' | 'mcpUrl' | 'region' | 'projectId' | 'namespace' | 'headerName' | 'envRef' | 'oauthClientId' | 'oauthScopes'
    readonly labelKey: string
    readonly placeholder?: string | undefined
    readonly required?: boolean | undefined
  }[]
  readonly supportsMcp: boolean
}

export interface ConnectorPackageLike {
  readonly packageName: string
  readonly connectors: readonly ConnectorDefinitionLike[]
}

export interface ConnectorViewLike {
  readonly definition?: {
    readonly id?: string | undefined
    readonly defaultBaseUrl?: string | undefined
    readonly defaultEnvRef?: string | undefined
  } | undefined
  readonly settings?: {
    readonly enabled?: boolean | undefined
    readonly baseUrl?: string | undefined
    readonly namespace?: string | undefined
    readonly envRef?: string | undefined
    readonly authMethod?: string | undefined
  } | undefined
}

export interface ConnectorsServiceLike {
  registerPackage?(pkg: ConnectorPackageLike): () => void
  findDefinition?(id: string): {
    readonly defaultBaseUrl?: string | undefined
    readonly defaultEnvRef?: string | undefined
  } | undefined
  getInstanceSettings?(id: string): {
    readonly enabled?: boolean | undefined
    readonly baseUrl?: string | undefined
    readonly namespace?: string | undefined
    readonly envRef?: string | undefined
    readonly authMethod?: string | undefined
  } | undefined
  listViews?(): Promise<readonly ConnectorViewLike[]>
}

export interface CredentialRecordLike {
  readonly kind?: string | undefined
  readonly key?: string | undefined
  readonly payload?: {
    readonly accessToken?: string | undefined
    readonly tokenType?: string | undefined
  } | undefined
}

export interface CredentialsServiceLike {
  readRecord?(key: string): Promise<CredentialRecordLike | undefined>
  resolve?(ref: string): Promise<{ readonly value?: string | undefined; readonly source?: string | undefined } | undefined>
}

export interface ToolOutputBlock {
  type: string
  [key: string]: unknown
}

export interface ToolExecutionContextLike {
  readonly signal?: AbortSignal | undefined
}

export interface ToolDefinitionLike {
  readonly name: string
  readonly description?: string | undefined
  readonly parameters?: Record<string, unknown> | undefined
  readonly output: {
    readonly schema: Record<string, unknown>
    readonly render: (args: unknown, value: unknown) => ToolOutputBlock[]
  }
  readonly timeoutMs?: number | undefined
  execute(args: unknown, exec?: ToolExecutionContextLike): Promise<unknown>
}

export interface ToolsServiceLike {
  register(definition: ToolDefinitionLike): () => void
}

export interface WebRouteLike {
  readonly kind: 'exact'
  readonly path: string
  readonly handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
}

export interface WebServerLike {
  register?(route: WebRouteLike): () => void
  verifyDesktop?(req: IncomingMessage): Promise<boolean>
}

export interface PromqlQueryResponse {
  readonly status: 'success' | 'error'
  readonly data?: {
    readonly resultType: 'matrix' | 'vector' | 'scalar' | 'string' | string
    readonly result: unknown
  } | undefined
  readonly errorType?: string | undefined
  readonly error?: string | undefined
  readonly warnings?: readonly string[] | undefined
}

export interface LokiStreamEntry {
  readonly stream: Readonly<Record<string, string>>
  readonly values: readonly (readonly [string, string])[]
}

export interface LokiQueryResponse {
  readonly status: 'success' | 'error'
  readonly data?: {
    readonly resultType: 'streams' | 'matrix' | 'vector' | string
    readonly result: readonly LokiStreamEntry[] | readonly unknown[]
    readonly stats?: Record<string, unknown> | undefined
  } | undefined
  readonly errorType?: string | undefined
  readonly error?: string | undefined
}

export interface AlertmanagerAlertStatus {
  readonly state: string
  readonly inhibitedBy?: readonly string[] | undefined
  readonly silencedBy?: readonly string[] | undefined
}

export interface AlertmanagerAlert {
  readonly fingerprint: string
  readonly labels: Readonly<Record<string, string>>
  readonly annotations: Readonly<Record<string, string>>
  readonly startsAt: string
  readonly endsAt?: string | undefined
  readonly updatedAt?: string | undefined
  readonly generatorURL?: string | undefined
  readonly receivers?: readonly { readonly name: string }[] | undefined
  readonly status?: AlertmanagerAlertStatus | undefined
}

export interface AlertmanagerListAlertsParams {
  readonly active?: boolean | undefined
  readonly silenced?: boolean | undefined
  readonly inhibited?: boolean | undefined
  readonly unprocessed?: boolean | undefined
  readonly filter?: readonly string[] | undefined
  readonly receiver?: string | undefined
  readonly limit?: number | undefined
}

export interface AlertmanagerWebhookAlert {
  readonly status?: string | undefined
  readonly labels?: Readonly<Record<string, unknown>> | undefined
  readonly annotations?: Readonly<Record<string, unknown>> | undefined
  readonly startsAt?: string | undefined
  readonly endsAt?: string | undefined
  readonly generatorURL?: string | undefined
  readonly fingerprint?: string | undefined
}

export interface AlertmanagerWebhookPayload {
  readonly version?: string | undefined
  readonly groupKey?: string | undefined
  readonly truncatedAlerts?: number | undefined
  readonly status?: string | undefined
  readonly receiver?: string | undefined
  readonly groupLabels?: Readonly<Record<string, unknown>> | undefined
  readonly commonLabels?: Readonly<Record<string, unknown>> | undefined
  readonly commonAnnotations?: Readonly<Record<string, unknown>> | undefined
  readonly externalURL?: string | undefined
  readonly alerts: readonly AlertmanagerWebhookAlert[]
}

export interface AlertEvent {
  readonly source: 'alertmanager-webhook-v4'
  readonly fingerprint: string
  readonly status: 'firing' | 'resolved' | string
  readonly alertname: string
  readonly severity?: string | undefined
  readonly labels: Readonly<Record<string, string>>
  readonly annotations: Readonly<Record<string, string>>
  readonly startsAt: string
  readonly endsAt?: string | undefined
  readonly generatorURL?: string | undefined
  readonly receiver?: string | undefined
  readonly groupKey?: string | undefined
  readonly externalURL?: string | undefined
}

export interface TraceQueryParams {
  readonly traceId?: string | undefined
  readonly service?: string | undefined
  readonly operation?: string | undefined
  readonly startMs?: number | undefined
  readonly endMs?: number | undefined
  readonly limit?: number | undefined
}

export interface TraceQueryResponse {
  readonly backend: 'jaeger' | 'tempo' | 'guance'
  readonly traces: readonly unknown[]
  readonly raw?: unknown
}
