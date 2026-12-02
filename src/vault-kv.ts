import type {
  ConnectorsServiceLike,
  CredentialsServiceLike,
  ObservabilityAuthConfig,
  ObservabilityAuthType,
  ObservabilityEndpointHosts,
  ObservabilityVaultConfig,
} from './types.js'

export const DEFAULT_VAULT_BASE_URL = 'https://127.0.0.1:8200'
export const DEFAULT_VAULT_MOUNT = 'kv'
export const DEFAULT_OBSERVABILITY_SCOPE = ''
export const DEFAULT_OBSERVABILITY_BINDING = 'hk-commercial'
export const VAULT_SERVER_CONNECTOR_ID = 'vault-server'
export const VAULT_SERVER_CREDENTIAL_KEY = 'connectors/vault-server'
export const OBSERVABILITY_VAULT_SUBPATH = 'observability/datakit'

/**
 * Official Guance Cloud (观测云) OpenAPI region endpoint table.
 */
export const GUANCE_REGION_ENDPOINTS: Readonly<Record<string, string>> = {
  cn1: 'https://openapi.guance.com',
  hangzhou: 'https://openapi.guance.com',
  'cn-hangzhou': 'https://openapi.guance.com',
  cn2: 'https://aws-openapi.guance.com',
  ningxia: 'https://aws-openapi.guance.com',
  aws: 'https://aws-openapi.guance.com',
  'cn-northwest-1': 'https://aws-openapi.guance.com',
  cn4: 'https://cn4-openapi.guance.com',
  guangzhou: 'https://cn4-openapi.guance.com',
  'cn-guangzhou': 'https://cn4-openapi.guance.com',
  cn5: 'https://cn5-openapi.guance.com',
  cn6: 'https://cn6-openapi.guance.one',
  hk: 'https://cn6-openapi.guance.one',
  hongkong: 'https://cn6-openapi.guance.one',
  'hong-kong': 'https://cn6-openapi.guance.one',
  'cn-hk': 'https://cn6-openapi.guance.one',
  'cn-hongkong': 'https://cn6-openapi.guance.one',
  us1: 'https://us1-openapi.guance.com',
  oregon: 'https://us1-openapi.guance.com',
  'us-west-1': 'https://us1-openapi.guance.com',
  eu1: 'https://eu1-openapi.guance.one',
  frankfurt: 'https://eu1-openapi.guance.one',
  'eu-central-1': 'https://eu1-openapi.guance.one',
  ap1: 'https://ap1-openapi.guance.one',
  singapore: 'https://ap1-openapi.guance.one',
  'ap-southeast-1': 'https://ap1-openapi.guance.one',
}

export function resolveGuanceRegionEndpoint(region: string | undefined): string | undefined {
  if (!region) return undefined
  const key = region.trim().toLowerCase().replace(/_/g, '-')
  return key ? GUANCE_REGION_ENDPOINTS[key] : undefined
}

const SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/
const ENV_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
const DEFAULT_TIMEOUT_MS = 10_000
const MAX_TIMEOUT_MS = 60_000
const MAX_VAULT_RESPONSE_BYTES = 1024 * 1024

const SECRET_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{4,}/gi,
  /Basic\s+[A-Za-z0-9+/=]{4,}/gi,
  /(X-Vault-Token\s*[:=]\s*)\S+/gi,
  /((?:DF-API-KEY|X-API-Key|X-Token)\s*[:=]\s*)[^\s,;]+/gi,
  /(Authorization\s*[:=]\s*)\S+(?:\s+\S+)?/gi,
  /\b(?:hvs|hvb|s)\.[A-Za-z0-9._-]{6,}/g,
  /\btkn_[A-Za-z0-9]{8,}\b/g,
  /(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi,
  /([?&](?:access_token|bearer_token|token|password|client_secret|secret|api_key|df_api_key|key)=)[^&\s]+/gi,
]

export class VaultKvError extends Error {
  readonly statusCode: number
  readonly code: string

  constructor(message: string, statusCode = 400, code = 'vault_kv_error') {
    super(message)
    this.name = 'VaultKvError'
    this.statusCode = statusCode
    this.code = code
  }
}

export function redactSecrets(
  input: unknown,
  extraSecrets: readonly (string | undefined)[] = [],
): string {
  let text = input instanceof Error ? input.message : String(input ?? 'Unknown error')

  for (const secret of extraSecrets) {
    if (!secret || secret.length < 3) continue
    text = text.split(secret).join('[REDACTED]')
    const encoded = encodeURIComponent(secret)
    if (encoded !== secret && encoded.length >= 3) {
      text = text.split(encoded).join('[REDACTED]')
    }
  }

  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, (match, prefix?: string) => {
      if (typeof prefix === 'string' && prefix.length > 0 && match.startsWith(prefix)) {
        if (prefix.startsWith('http')) {
          return `${prefix}[REDACTED]@`
        }
        return `${prefix}[REDACTED]`
      }
      return '[REDACTED]'
    })
  }

  return text.slice(0, 1000)
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return normalized === '127.0.0.1' || normalized === 'localhost' || normalized === '::1'
}

export function validateEndpointUrl(rawUrl: string, label = 'URL'): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new VaultKvError(`${label} must not be empty`, 400, 'invalid_url')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new VaultKvError(`Invalid ${label}: ${redactSecrets(trimmed)}`, 400, 'invalid_url')
  }
  if (parsed.username || parsed.password) {
    throw new VaultKvError(
      `${label} must not embed userinfo credentials; configure auth_type instead`,
      400,
      'embedded_credentials_forbidden',
    )
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname))) {
    throw new VaultKvError(
      `${label} must use HTTPS (http:// is only allowed for 127.0.0.1 or localhost)`,
      400,
      'insecure_url',
    )
  }
  return parsed.toString().replace(/\/+$/, '')
}

export function extractSafeHost(rawUrl: string | undefined): string | null {
  if (!rawUrl || !rawUrl.trim()) return null
  try {
    const parsed = new URL(rawUrl.trim())
    return parsed.host || null
  } catch {
    return null
  }
}

export function toEndpointHosts(
  config:
    | Pick<
        ObservabilityVaultConfig,
        'metricsUrl' | 'logsUrl' | 'tracesUrl' | 'alertmanagerUrl' | 'otlpEndpoint' | 'datawayUrl'
      >
    | undefined,
): ObservabilityEndpointHosts {
  const otlpHost = extractSafeHost(config?.otlpEndpoint)
  const datawayHost = extractSafeHost(config?.datawayUrl)
  return {
    metricsHost: extractSafeHost(config?.metricsUrl),
    logsHost: extractSafeHost(config?.logsUrl),
    tracesHost: extractSafeHost(config?.tracesUrl),
    alertmanagerHost: extractSafeHost(config?.alertmanagerUrl),
    ...(otlpHost ? { otlpHost } : {}),
    ...(datawayHost ? { datawayHost } : {}),
  }
}

function validateSegment(value: string, label: string): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed === '.' || trimmed === '..' || !SEGMENT_PATTERN.test(trimmed)) {
    throw new VaultKvError(`Invalid Vault ${label} segment`, 400, 'invalid_vault_path')
  }
  return trimmed
}

export function buildObservabilityVaultLogicalPath(options: {
  readonly mount?: string | undefined
  readonly scope?: string | undefined
  readonly binding?: string | undefined
} = {}): string {
  const mount = validateSegment(options.mount?.trim() || DEFAULT_VAULT_MOUNT, 'mount')
  const rawScope = options.scope !== undefined ? options.scope.trim() : DEFAULT_OBSERVABILITY_SCOPE
  const scope = rawScope ? validateSegment(rawScope, 'scope') : ''
  const binding = validateSegment(options.binding?.trim() || DEFAULT_OBSERVABILITY_BINDING, 'binding')
  return scope
    ? `${mount}/${scope}/${OBSERVABILITY_VAULT_SUBPATH}/${binding}`
    : `${mount}/${OBSERVABILITY_VAULT_SUBPATH}/${binding}`
}

export function toVaultKv2ApiPath(logicalPath: string): string {
  const trimmed = logicalPath.trim().replace(/^\/+|\/+$/g, '')
  if (!trimmed) {
    throw new VaultKvError('Vault logical path must not be empty', 400, 'invalid_vault_path')
  }
  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new VaultKvError('Vault logical path must not contain query or fragment', 400, 'invalid_vault_path')
  }
  const parts = trimmed.split('/').filter((segment) => segment.length > 0)
  for (const part of parts) {
    if (part === '.' || part === '..') {
      throw new VaultKvError('Vault logical path must not contain dot segments', 400, 'invalid_vault_path')
    }
  }
  if (parts[0] === 'v1' && parts.length >= 4 && parts[2] === 'data') {
    return `/${parts.map((part) => encodeURIComponent(part)).join('/')}`
  }
  if (parts.length < 2) {
    throw new VaultKvError(
      'Vault KV v2 logical path must include <mount>/<secret-path>',
      400,
      'invalid_vault_path',
    )
  }
  const [mount, ...secretParts] = parts
  return `/v1/${encodeURIComponent(mount!)}/data/${secretParts.map((part) => encodeURIComponent(part)).join('/')}`
}

export function buildAuthHeaders(
  auth: ObservabilityAuthConfig | undefined,
): Record<string, string> {
  if (!auth || auth.authType === 'none') {
    return {}
  }
  if (auth.authType === 'bearer') {
    if (!auth.bearerToken?.trim()) {
      throw new VaultKvError('Missing bearer_token for bearer authentication', 400, 'missing_auth_secret')
    }
    return {
      authorization: `Bearer ${auth.bearerToken.trim()}`,
    }
  }
  if (auth.authType === 'basic') {
    if (!auth.username || auth.password === undefined || auth.password === '') {
      throw new VaultKvError('Missing username or password for basic authentication', 400, 'missing_auth_secret')
    }
    const encoded = Buffer.from(`${auth.username}:${auth.password}`, 'utf8').toString('base64')
    return {
      authorization: `Basic ${encoded}`,
    }
  }
  if (auth.authType === 'df-api-key') {
    const key = auth.apiKey?.trim() || auth.bearerToken?.trim()
    if (!key) {
      throw new VaultKvError('Missing df_api_key or api_key for df-api-key authentication', 400, 'missing_auth_secret')
    }
    return {
      'df-api-key': key,
    }
  }
  if (auth.authType === 'api-key') {
    const key = auth.apiKey?.trim() || auth.bearerToken?.trim()
    if (!key) {
      throw new VaultKvError('Missing api_key for api-key authentication', 400, 'missing_auth_secret')
    }
    const headerName = (auth.authHeader?.trim() || 'df-api-key').toLowerCase()
    if (!HEADER_NAME_PATTERN.test(headerName)) {
      throw new VaultKvError('Invalid auth_header name for api-key authentication', 400, 'invalid_auth_header')
    }
    return {
      [headerName]: key,
    }
  }
  throw new VaultKvError(`Unsupported auth_type: ${String(auth.authType)}`, 400, 'invalid_auth_type')
}

export function collectAuthSecrets(
  auth: ObservabilityAuthConfig | undefined,
  extraSecrets: readonly (string | undefined)[] = [],
): string[] {
  const secrets: string[] = []
  for (const item of extraSecrets) {
    if (item && item.trim()) secrets.push(item.trim())
  }
  if (auth?.bearerToken?.trim()) {
    secrets.push(auth.bearerToken.trim())
  }
  if (auth?.apiKey?.trim()) {
    secrets.push(auth.apiKey.trim())
  }
  if (auth?.password) {
    secrets.push(auth.password)
    if (auth.username) {
      secrets.push(Buffer.from(`${auth.username}:${auth.password}`, 'utf8').toString('base64'))
    }
  }
  return secrets
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') {
    throw new VaultKvError(`Vault field "${key}" must be a string`, 422, 'invalid_vault_payload')
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function parseAuthType(raw: string | undefined): ObservabilityAuthType {
  if (!raw) return 'none'
  const normalized = raw.toLowerCase()
  if (normalized === 'guance') return 'df-api-key'
  if (
    normalized === 'none' ||
    normalized === 'bearer' ||
    normalized === 'basic' ||
    normalized === 'df-api-key' ||
    normalized === 'api-key'
  ) {
    return normalized
  }
  throw new VaultKvError(
    `Unsupported Vault field auth_type "${raw}"; expected none | bearer | basic | df-api-key | api-key`,
    422,
    'invalid_auth_type',
  )
}

function inferRegionFromGuanceUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    const prefixed = /^([a-z0-9]+)-open(?:way|api)\.(?:guance|dataflux)\.(?:com|one|cn)$/.exec(host)
    if (prefixed?.[1]) {
      return prefixed[1] === 'aws' ? 'cn2' : prefixed[1]
    }
    if (host === 'openway.guance.com' || host === 'openapi.guance.com') {
      return 'cn1'
    }
  } catch {
    return undefined
  }
  return undefined
}

function stripUrlQuery(validatedUrl: string): string {
  const parsed = new URL(validatedUrl)
  parsed.search = ''
  parsed.hash = ''
  return parsed.toString().replace(/\/+$/, '')
}

function extractHeaderSecretValues(rawHeaders: string | undefined): string[] {
  if (!rawHeaders) return []
  const secrets: string[] = []
  for (const segment of rawHeaders.split(',')) {
    const eqIdx = segment.indexOf('=')
    if (eqIdx <= 0) continue
    const key = segment.slice(0, eqIdx).trim().toLowerCase()
    const val = segment.slice(eqIdx + 1).trim()
    if (val && (key.includes('token') || key.includes('key') || key.includes('auth') || key.includes('secret'))) {
      secrets.push(val)
    }
  }
  return secrets
}

export function parseVaultKv2ObservabilityData(
  payload: unknown,
  paths: {
    readonly logicalPath: string
    readonly apiPath: string
    readonly vaultHost: string
  },
): ObservabilityVaultConfig {
  if (!payload || typeof payload !== 'object') {
    throw new VaultKvError('Invalid Vault KV v2 response payload', 502, 'invalid_vault_payload')
  }
  const outer = (payload as { readonly data?: unknown }).data
  if (!outer || typeof outer !== 'object') {
    throw new VaultKvError('Vault KV v2 response missing data envelope', 404, 'vault_secret_missing')
  }
  const secretData = (outer as { readonly data?: unknown }).data
  if (!secretData || typeof secretData !== 'object' || Array.isArray(secretData)) {
    throw new VaultKvError('Vault KV v2 response missing data.data secret map', 404, 'vault_secret_missing')
  }

  const record = secretData as Record<string, unknown>
  const explicitRegion = readOptionalString(record, 'region')
  const rawMetricsUrl = readOptionalString(record, 'metrics_url')
  const rawLogsUrl = readOptionalString(record, 'logs_url')
  const rawTracesUrl = readOptionalString(record, 'traces_url')
  const rawAlertmanagerUrl = readOptionalString(record, 'alertmanager_url')
  const rawDatawayUrl = readOptionalString(record, 'DATAWAY_URL') ?? readOptionalString(record, 'dataway_url')
  const rawOtlpEndpoint =
    readOptionalString(record, 'OTEL_EXPORTER_OTLP_ENDPOINT') ??
    readOptionalString(record, 'otel_exporter_otlp_endpoint')
  const rawOtlpHeaders =
    readOptionalString(record, 'OTEL_EXPORTER_OTLP_HEADERS') ??
    readOptionalString(record, 'otel_exporter_otlp_headers')
  const datawayToken = readOptionalString(record, 'DATAWAY_TOKEN') ?? readOptionalString(record, 'dataway_token')
  const otelToken = readOptionalString(record, 'OTEL_TOKEN') ?? readOptionalString(record, 'otel_token')

  const authType = parseAuthType(readOptionalString(record, 'auth_type'))
  const username = readOptionalString(record, 'username')
  const password = readOptionalString(record, 'password')
  const bearerToken = readOptionalString(record, 'bearer_token')
  const apiKey = readOptionalString(record, 'df_api_key') ?? readOptionalString(record, 'api_key')
  const authHeader = readOptionalString(record, 'auth_header')

  if (authHeader && !HEADER_NAME_PATTERN.test(authHeader)) {
    throw new VaultKvError('Vault field "auth_header" must be a valid HTTP header name', 422, 'invalid_auth_header')
  }

  const secretsToRedact = [
    bearerToken,
    password,
    apiKey,
    datawayToken,
    otelToken,
    ...extractHeaderSecretValues(rawOtlpHeaders),
  ]

  const resolveRegionalEndpoint = (raw: string | undefined, label: string): string | undefined => {
    const regionalUrl = resolveGuanceRegionEndpoint(explicitRegion)
    if (!raw) {
      return regionalUrl && authType === 'df-api-key' ? regionalUrl : undefined
    }
    const validated = validateEndpointUrl(raw, label)
    if (regionalUrl) {
      const parsed = new URL(validated)
      if (parsed.hostname.toLowerCase() === 'openapi.guance.com') {
        const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '')
        return `${regionalUrl}${cleanPath}`
      }
    }
    return validated
  }

  let metricsUrl: string | undefined
  let logsUrl: string | undefined
  let tracesUrl: string | undefined
  let alertmanagerUrl: string | undefined
  let datawayUrl: string | undefined
  let otlpEndpoint: string | undefined
  try {
    metricsUrl = resolveRegionalEndpoint(rawMetricsUrl, 'metrics_url')
    logsUrl = resolveRegionalEndpoint(rawLogsUrl, 'logs_url')
    tracesUrl = resolveRegionalEndpoint(rawTracesUrl, 'traces_url')
    alertmanagerUrl = resolveRegionalEndpoint(rawAlertmanagerUrl, 'alertmanager_url')
    datawayUrl = rawDatawayUrl ? stripUrlQuery(validateEndpointUrl(rawDatawayUrl, 'DATAWAY_URL')) : undefined
    otlpEndpoint = rawOtlpEndpoint
      ? stripUrlQuery(validateEndpointUrl(rawOtlpEndpoint, 'OTEL_EXPORTER_OTLP_ENDPOINT'))
      : undefined
  } catch (err) {
    if (err instanceof VaultKvError) {
      throw new VaultKvError(redactSecrets(err.message, secretsToRedact), err.statusCode, err.code)
    }
    throw err
  }

  const region =
    explicitRegion ??
    inferRegionFromGuanceUrl(datawayUrl) ??
    inferRegionFromGuanceUrl(otlpEndpoint) ??
    inferRegionFromGuanceUrl(metricsUrl)

  if (authType === 'bearer' && !bearerToken) {
    throw new VaultKvError(
      'Vault secret sets auth_type="bearer" but bearer_token is missing',
      422,
      'missing_auth_secret',
    )
  }
  if (authType === 'basic' && (!username || !password)) {
    throw new VaultKvError(
      'Vault secret sets auth_type="basic" but username or password is missing',
      422,
      'missing_auth_secret',
    )
  }
  if ((authType === 'df-api-key' || authType === 'api-key') && !(apiKey || bearerToken)) {
    throw new VaultKvError(
      `Vault secret sets auth_type="${authType}" but df_api_key / api_key is missing`,
      422,
      'missing_auth_secret',
    )
  }

  const metadata = (outer as { readonly metadata?: unknown }).metadata
  const version =
    metadata && typeof metadata === 'object' && typeof (metadata as { version?: unknown }).version === 'number'
      ? (metadata as { version: number }).version
      : undefined

  return {
    logicalPath: paths.logicalPath,
    apiPath: paths.apiPath,
    vaultHost: paths.vaultHost,
    region,
    metricsUrl,
    logsUrl,
    tracesUrl,
    alertmanagerUrl,
    otlpEndpoint,
    datawayUrl,
    authType,
    username,
    password,
    bearerToken,
    apiKey,
    authHeader,
    version,
  }
}

export interface ResolveVaultConnectionOptions {
  readonly connectors?: ConnectorsServiceLike | undefined
  readonly credentials?: CredentialsServiceLike | undefined
  readonly vaultUrl?: string | undefined
  readonly vaultToken?: string | undefined
  readonly vaultNamespace?: string | undefined
  readonly env?: Readonly<Record<string, string | undefined>> | undefined
}

export interface ResolvedVaultConnection {
  readonly baseUrl: string
  readonly vaultHost: string
  readonly token: string
  readonly namespace?: string | undefined
  readonly source: string
}

export async function resolveVaultConnection(
  options: ResolveVaultConnectionOptions = {},
): Promise<ResolvedVaultConnection> {
  const connectors = options.connectors
  const credentials = options.credentials

  const def = connectors?.findDefinition?.(VAULT_SERVER_CONNECTOR_ID)
  const settings = connectors?.getInstanceSettings?.(VAULT_SERVER_CONNECTOR_ID)
  let viewBaseUrl: string | undefined
  let viewNamespace: string | undefined
  let viewEnvRef: string | undefined
  let viewDefaultBaseUrl: string | undefined
  let viewDefaultEnvRef: string | undefined

  if (typeof connectors?.listViews === 'function') {
    try {
      const views = await connectors.listViews()
      const view = views.find((item) => item.definition?.id === VAULT_SERVER_CONNECTOR_ID)
      viewBaseUrl = view?.settings?.baseUrl
      viewNamespace = view?.settings?.namespace
      viewEnvRef = view?.settings?.envRef
      viewDefaultBaseUrl = view?.definition?.defaultBaseUrl
      viewDefaultEnvRef = view?.definition?.defaultEnvRef
    } catch {
      // Ignore view lookup failure and fall back to settings/defaults
    }
  }

  const rawBaseUrl =
    options.vaultUrl?.trim() ||
    settings?.baseUrl?.trim() ||
    viewBaseUrl?.trim() ||
    options.env?.VAULT_ADDR?.trim() ||
    def?.defaultBaseUrl?.trim() ||
    viewDefaultBaseUrl?.trim() ||
    DEFAULT_VAULT_BASE_URL

  const baseUrl = validateEndpointUrl(rawBaseUrl, 'Vault baseUrl')
  const vaultHost = extractSafeHost(baseUrl) ?? 'unknown'
  const namespace =
    options.vaultNamespace?.trim() ||
    settings?.namespace?.trim() ||
    viewNamespace?.trim() ||
    options.env?.VAULT_NAMESPACE?.trim() ||
    undefined

  let token = options.vaultToken?.trim()
  let source = token ? 'explicit-config' : ''

  if (!token && credentials && typeof credentials.readRecord === 'function') {
    const record = await credentials.readRecord(VAULT_SERVER_CREDENTIAL_KEY).catch(() => undefined)
    if (record?.kind === 'api-key' && record.key?.trim()) {
      token = record.key.trim()
      source = 'dsh-credentials:connectors/vault-server'
    } else if (record?.kind === 'grant' && record.payload?.accessToken?.trim()) {
      token = record.payload.accessToken.trim()
      source = 'dsh-credentials:connectors/vault-server'
    }
  }

  const envRef =
    settings?.envRef?.trim() ||
    viewEnvRef?.trim() ||
    def?.defaultEnvRef?.trim() ||
    viewDefaultEnvRef?.trim() ||
    'VAULT_TOKEN'

  if (!token && credentials && typeof credentials.resolve === 'function' && ENV_REF_PATTERN.test(envRef)) {
    const resolved = await credentials.resolve(envRef).catch(() => undefined)
    if (resolved?.value?.trim()) {
      token = resolved.value.trim()
      source = `dsh-credentials:env:${envRef}`
    }
  }

  if (!token && options.env && ENV_REF_PATTERN.test(envRef)) {
    const envVal = options.env[envRef]?.trim()
    if (envVal) {
      token = envVal
      source = `env:${envRef}`
    }
  }

  if (!token) {
    throw new VaultKvError(
      'Vault token is not configured in Host credentials (connectors/vault-server)',
      401,
      'vault_token_missing',
    )
  }

  return {
    baseUrl,
    vaultHost,
    token,
    namespace,
    source,
  }
}

export interface FetchVaultObservabilityOptions extends ResolveVaultConnectionOptions {
  readonly mount?: string | undefined
  readonly scope?: string | undefined
  readonly binding?: string | undefined
  readonly logicalPath?: string | undefined
  readonly timeoutMs?: number | undefined
  readonly signal?: AbortSignal | undefined
  readonly fetchFn?: typeof fetch | undefined
}

function resolveBoundedTimeout(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined) return DEFAULT_TIMEOUT_MS
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new VaultKvError('timeoutMs must be a positive finite number', 400, 'invalid_timeout')
  }
  return Math.min(Math.trunc(timeoutMs), MAX_TIMEOUT_MS)
}

export async function fetchObservabilityConfigFromVault(
  options: FetchVaultObservabilityOptions = {},
): Promise<ObservabilityVaultConfig> {
  const logicalPath = options.logicalPath
    ? options.logicalPath.trim().replace(/^\/+|\/+$/g, '')
    : buildObservabilityVaultLogicalPath({
        mount: options.mount,
        scope: options.scope,
        binding: options.binding,
      })
  const apiPath = toVaultKv2ApiPath(logicalPath)
  const connection = await resolveVaultConnection(options)
  const timeoutMs = resolveBoundedTimeout(options.timeoutMs)
  const fetchFn = options.fetchFn ?? fetch

  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new Error(`Vault request timed out after ${timeoutMs}ms`))
  }, timeoutMs)

  const onParentAbort = (): void => {
    controller.abort(options.signal?.reason)
  }
  if (options.signal) {
    if (options.signal.aborted) {
      clearTimeout(timer)
      controller.abort(options.signal.reason)
    } else {
      options.signal.addEventListener('abort', onParentAbort, { once: true })
    }
  }

  const secretsToRedact = [connection.token]
  const requestUrl = `${connection.baseUrl}${apiPath}`

  try {
    const response = await fetchFn(requestUrl, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        'X-Vault-Token': connection.token,
        ...(connection.namespace ? { 'X-Vault-Namespace': connection.namespace } : {}),
      },
      signal: controller.signal,
    })

    const rawText = await response.text()
    if (Buffer.byteLength(rawText, 'utf8') > MAX_VAULT_RESPONSE_BYTES) {
      throw new VaultKvError('Vault KV v2 response exceeded maximum allowed size', 502, 'vault_response_too_large')
    }

    if (!response.ok) {
      const safeDetail = redactSecrets(rawText.slice(0, 300), secretsToRedact)
      throw new VaultKvError(
        `Vault KV v2 read failed (HTTP ${response.status})${safeDetail ? `: ${safeDetail}` : ''}`,
        response.status,
        response.status === 404 ? 'vault_secret_not_found' : 'vault_http_error',
      )
    }

    let parsed: unknown
    try {
      parsed = rawText ? (JSON.parse(rawText) as unknown) : {}
    } catch {
      throw new VaultKvError('Vault KV v2 response is not valid JSON', 502, 'invalid_vault_json')
    }

    return parseVaultKv2ObservabilityData(parsed, {
      logicalPath,
      apiPath,
      vaultHost: connection.vaultHost,
    })
  } catch (err) {
    if (err instanceof VaultKvError) {
      throw new VaultKvError(redactSecrets(err.message, secretsToRedact), err.statusCode, err.code)
    }
    const isTimeout = err instanceof Error && err.name === 'AbortError'
    if (isTimeout) {
      throw new VaultKvError(
        redactSecrets(err, secretsToRedact),
        504,
        'vault_timeout',
      )
    }
    const cause = err instanceof Error ? (err as Error & { readonly cause?: unknown }).cause : undefined
    let causeDetail = ''
    if (cause && typeof cause === 'object') {
      const code = typeof (cause as { code?: unknown }).code === 'string' ? (cause as { code: string }).code : undefined
      const msg = typeof (cause as { message?: unknown }).message === 'string' ? (cause as { message: string }).message : undefined
      const detail = code || msg
      if (detail) {
        causeDetail = ` (${redactSecrets(detail, secretsToRedact)})`
      }
    }
    throw new VaultKvError(
      `Vault request to ${connection.vaultHost} failed${causeDetail}: ${redactSecrets(err, secretsToRedact)}`,
      502,
      'vault_request_failed',
    )
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onParentAbort)
  }
}
