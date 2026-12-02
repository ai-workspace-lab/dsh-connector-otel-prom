import type {
  AlertEvent,
  AlertmanagerAlert,
  AlertmanagerListAlertsParams,
  AlertmanagerWebhookAlert,
  AlertmanagerWebhookPayload,
  LokiQueryResponse,
  ObservabilityAuthConfig,
  PromqlQueryResponse,
} from './types.js'
import {
  buildAuthHeaders,
  collectAuthSecrets,
  redactSecrets,
  validateEndpointUrl,
} from './vault-kv.js'

const DEFAULT_TIMEOUT_MS = 10_000
const MAX_TIMEOUT_MS = 60_000
const DEFAULT_LOKI_LIMIT = 100
const MAX_LOKI_LIMIT = 5_000
const MAX_ALERTMANAGER_LIMIT = 1_000
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024

export class ObservabilityClientError extends Error {
  readonly statusCode: number
  readonly code: string

  constructor(message: string, statusCode = 500, code = 'observability_client_error') {
    super(message)
    this.name = 'ObservabilityClientError'
    this.statusCode = statusCode
    this.code = code
  }
}

export interface BaseClientOptions {
  readonly baseUrl: string
  readonly auth?: ObservabilityAuthConfig | undefined
  readonly timeoutMs?: number | undefined
  readonly fetchFn?: typeof fetch | undefined
}

export interface RequestCallOptions {
  readonly timeoutMs?: number | undefined
  readonly signal?: AbortSignal | undefined
}

function resolveTimeoutMs(timeoutMs: number | undefined, fallback = DEFAULT_TIMEOUT_MS): number {
  const candidate = timeoutMs ?? fallback
  if (!Number.isFinite(candidate) || candidate <= 0) {
    throw new ObservabilityClientError('timeoutMs must be a positive finite number', 400, 'invalid_timeout')
  }
  return Math.min(Math.trunc(candidate), MAX_TIMEOUT_MS)
}

function requireNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ObservabilityClientError(`${fieldName} must be a non-empty string`, 400, 'invalid_argument')
  }
  return value.trim()
}

function requireTimestampValue(value: string | number | bigint, fieldName: string): string {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      throw new ObservabilityClientError(`${fieldName} must be non-negative`, 400, 'invalid_argument')
    }
    return value.toString()
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new ObservabilityClientError(`${fieldName} must be a finite number`, 400, 'invalid_argument')
    }
    return String(value)
  }
  return requireNonEmptyString(value, fieldName)
}

function resolveBoundedLimit(limit: number | undefined, defaultLimit: number, maxLimit: number): number {
  if (limit === undefined) return defaultLimit
  if (!Number.isFinite(limit) || limit <= 0) {
    throw new ObservabilityClientError('limit must be a positive finite number', 400, 'invalid_limit')
  }
  return Math.min(Math.trunc(limit), maxLimit)
}

async function fetchJsonWithGuard<T>(options: {
  readonly url: string
  readonly auth?: ObservabilityAuthConfig | undefined
  readonly timeoutMs: number
  readonly signal?: AbortSignal | undefined
  readonly fetchFn: typeof fetch
  readonly serviceLabel: string
}): Promise<T> {
  const secrets = collectAuthSecrets(options.auth)
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...buildAuthHeaders(options.auth),
  }

  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort(new Error(`${options.serviceLabel} request timed out after ${options.timeoutMs}ms`))
  }, options.timeoutMs)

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

  try {
    const response = await options.fetchFn(options.url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    })

    const rawText = await response.text()
    if (Buffer.byteLength(rawText, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new ObservabilityClientError(
        `${options.serviceLabel} response exceeded maximum allowed size (${MAX_RESPONSE_BYTES} bytes)`,
        502,
        'response_too_large',
      )
    }

    if (!response.ok) {
      const detail = redactSecrets(rawText.slice(0, 300), secrets)
      throw new ObservabilityClientError(
        `${options.serviceLabel} returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
        response.status,
        'http_error',
      )
    }

    try {
      return (rawText ? JSON.parse(rawText) : {}) as T
    } catch {
      throw new ObservabilityClientError(
        `${options.serviceLabel} returned invalid JSON response`,
        502,
        'invalid_json',
      )
    }
  } catch (err) {
    if (err instanceof ObservabilityClientError) {
      throw new ObservabilityClientError(
        redactSecrets(err.message, secrets),
        err.statusCode,
        err.code,
      )
    }
    const isTimeout = err instanceof Error && err.name === 'AbortError'
    throw new ObservabilityClientError(
      redactSecrets(err, secrets),
      isTimeout ? 504 : 502,
      isTimeout ? 'request_timeout' : 'request_failed',
    )
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onParentAbort)
  }
}

/**
 * Prometheus & VictoriaMetrics PromQL HTTP API v1 client.
 */
export class PrometheusClient {
  readonly #baseUrl: string
  readonly #auth: ObservabilityAuthConfig | undefined
  readonly #defaultTimeoutMs: number
  readonly #fetchFn: typeof fetch

  constructor(options: BaseClientOptions) {
    this.#baseUrl = validateEndpointUrl(options.baseUrl, 'metrics_url')
    this.#auth = options.auth
    this.#defaultTimeoutMs = resolveTimeoutMs(options.timeoutMs)
    this.#fetchFn = options.fetchFn ?? fetch
  }

  async queryInstant(
    query: string,
    time?: string | number,
    options: RequestCallOptions = {},
  ): Promise<PromqlQueryResponse> {
    const cleanQuery = requireNonEmptyString(query, 'query')
    const params = new URLSearchParams({ query: cleanQuery })
    if (time !== undefined && String(time).trim() !== '') {
      params.set('time', requireTimestampValue(time, 'time'))
    }

    const result = await fetchJsonWithGuard<PromqlQueryResponse>({
      url: `${this.#baseUrl}/api/v1/query?${params.toString()}`,
      auth: this.#auth,
      timeoutMs: resolveTimeoutMs(options.timeoutMs, this.#defaultTimeoutMs),
      signal: options.signal,
      fetchFn: this.#fetchFn,
      serviceLabel: 'PromQL',
    })

    if (result.status === 'error') {
      const secrets = collectAuthSecrets(this.#auth)
      throw new ObservabilityClientError(
        redactSecrets(result.error || result.errorType || 'PromQL query failed', secrets),
        400,
        result.errorType || 'promql_error',
      )
    }

    return result
  }

  async queryRange(
    query: string,
    start: string | number,
    end: string | number,
    step: string | number,
    options: RequestCallOptions = {},
  ): Promise<PromqlQueryResponse> {
    const cleanQuery = requireNonEmptyString(query, 'query')
    const cleanStart = requireTimestampValue(start, 'start')
    const cleanEnd = requireTimestampValue(end, 'end')
    const cleanStep = typeof step === 'number'
      ? requireTimestampValue(step, 'step')
      : requireNonEmptyString(step, 'step')

    const params = new URLSearchParams({
      query: cleanQuery,
      start: cleanStart,
      end: cleanEnd,
      step: cleanStep,
    })

    const result = await fetchJsonWithGuard<PromqlQueryResponse>({
      url: `${this.#baseUrl}/api/v1/query_range?${params.toString()}`,
      auth: this.#auth,
      timeoutMs: resolveTimeoutMs(options.timeoutMs, this.#defaultTimeoutMs),
      signal: options.signal,
      fetchFn: this.#fetchFn,
      serviceLabel: 'PromQL',
    })

    if (result.status === 'error') {
      const secrets = collectAuthSecrets(this.#auth)
      throw new ObservabilityClientError(
        redactSecrets(result.error || result.errorType || 'PromQL range query failed', secrets),
        400,
        result.errorType || 'promql_error',
      )
    }

    return result
  }
}

/**
 * Grafana Loki LogQL HTTP API client.
 */
export class LokiClient {
  readonly #baseUrl: string
  readonly #auth: ObservabilityAuthConfig | undefined
  readonly #defaultTimeoutMs: number
  readonly #fetchFn: typeof fetch

  constructor(options: BaseClientOptions) {
    this.#baseUrl = validateEndpointUrl(options.baseUrl, 'logs_url')
    this.#auth = options.auth
    this.#defaultTimeoutMs = resolveTimeoutMs(options.timeoutMs)
    this.#fetchFn = options.fetchFn ?? fetch
  }

  async queryLogs(
    query: string,
    startNs: string | number | bigint,
    endNs: string | number | bigint,
    limit = DEFAULT_LOKI_LIMIT,
    options: RequestCallOptions & { readonly direction?: 'forward' | 'backward' | undefined } = {},
  ): Promise<LokiQueryResponse> {
    const cleanQuery = requireNonEmptyString(query, 'query')
    const cleanStart = requireTimestampValue(startNs, 'startNs')
    const cleanEnd = requireTimestampValue(endNs, 'endNs')
    const boundedLimit = resolveBoundedLimit(limit, DEFAULT_LOKI_LIMIT, MAX_LOKI_LIMIT)

    const params = new URLSearchParams({
      query: cleanQuery,
      start: cleanStart,
      end: cleanEnd,
      limit: String(boundedLimit),
    })
    if (options.direction === 'forward' || options.direction === 'backward') {
      params.set('direction', options.direction)
    }

    const result = await fetchJsonWithGuard<LokiQueryResponse>({
      url: `${this.#baseUrl}/loki/api/v1/query_range?${params.toString()}`,
      auth: this.#auth,
      timeoutMs: resolveTimeoutMs(options.timeoutMs, this.#defaultTimeoutMs),
      signal: options.signal,
      fetchFn: this.#fetchFn,
      serviceLabel: 'Loki',
    })

    if (result.status === 'error') {
      const secrets = collectAuthSecrets(this.#auth)
      throw new ObservabilityClientError(
        redactSecrets(result.error || result.errorType || 'Loki LogQL query failed', secrets),
        400,
        result.errorType || 'logql_error',
      )
    }

    return result
  }
}

/**
 * Prometheus Alertmanager v2 API client.
 */
export class AlertmanagerClient {
  readonly #baseUrl: string
  readonly #auth: ObservabilityAuthConfig | undefined
  readonly #defaultTimeoutMs: number
  readonly #fetchFn: typeof fetch

  constructor(options: BaseClientOptions) {
    this.#baseUrl = validateEndpointUrl(options.baseUrl, 'alertmanager_url')
    this.#auth = options.auth
    this.#defaultTimeoutMs = resolveTimeoutMs(options.timeoutMs)
    this.#fetchFn = options.fetchFn ?? fetch
  }

  async listAlerts(
    params: AlertmanagerListAlertsParams = {},
    options: RequestCallOptions = {},
  ): Promise<AlertmanagerAlert[]> {
    const search = new URLSearchParams()
    if (params.active !== undefined) search.set('active', String(Boolean(params.active)))
    if (params.silenced !== undefined) search.set('silenced', String(Boolean(params.silenced)))
    if (params.inhibited !== undefined) search.set('inhibited', String(Boolean(params.inhibited)))
    if (params.unprocessed !== undefined) search.set('unprocessed', String(Boolean(params.unprocessed)))
    if (params.receiver?.trim()) search.set('receiver', params.receiver.trim())
    if (Array.isArray(params.filter)) {
      for (const expr of params.filter) {
        if (typeof expr === 'string' && expr.trim() !== '') {
          search.append('filter', expr.trim())
        }
      }
    }

    const qs = search.toString()
    const url = qs ? `${this.#baseUrl}/api/v2/alerts?${qs}` : `${this.#baseUrl}/api/v2/alerts`
    const payload = await fetchJsonWithGuard<unknown>({
      url,
      auth: this.#auth,
      timeoutMs: resolveTimeoutMs(options.timeoutMs, this.#defaultTimeoutMs),
      signal: options.signal,
      fetchFn: this.#fetchFn,
      serviceLabel: 'Alertmanager',
    })

    if (!Array.isArray(payload)) {
      throw new ObservabilityClientError(
        'Alertmanager /api/v2/alerts response must be a JSON array',
        502,
        'invalid_alertmanager_response',
      )
    }

    const boundedLimit =
      params.limit !== undefined
        ? resolveBoundedLimit(params.limit, MAX_ALERTMANAGER_LIMIT, MAX_ALERTMANAGER_LIMIT)
        : MAX_ALERTMANAGER_LIMIT

    return (payload as AlertmanagerAlert[]).slice(0, boundedLimit)
  }
}

function toStringRecord(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {}
  }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (value === undefined || value === null) continue
    out[key] = typeof value === 'string' ? value : String(value)
  }
  return out
}

function normalizeWebhookAlert(
  alert: AlertmanagerWebhookAlert,
  envelope: AlertmanagerWebhookPayload,
): AlertEvent {
  const labels = toStringRecord(alert.labels)
  const annotations = toStringRecord(alert.annotations)
  const status = (typeof alert.status === 'string' && alert.status.trim())
    || (typeof envelope.status === 'string' && envelope.status.trim())
    || 'firing'
  const alertname = labels.alertname ?? ''
  const severity = labels.severity && labels.severity.trim() ? labels.severity : undefined

  return {
    source: 'alertmanager-webhook-v4',
    fingerprint: typeof alert.fingerprint === 'string' ? alert.fingerprint : '',
    status,
    alertname,
    ...(severity ? { severity } : {}),
    labels,
    annotations,
    startsAt: typeof alert.startsAt === 'string' ? alert.startsAt : '',
    ...(typeof alert.endsAt === 'string' && alert.endsAt.trim() ? { endsAt: alert.endsAt } : {}),
    ...(typeof alert.generatorURL === 'string' && alert.generatorURL.trim()
      ? { generatorURL: alert.generatorURL }
      : {}),
    ...(typeof envelope.receiver === 'string' && envelope.receiver.trim()
      ? { receiver: envelope.receiver }
      : {}),
    ...(typeof envelope.groupKey === 'string' && envelope.groupKey.trim()
      ? { groupKey: envelope.groupKey }
      : {}),
    ...(typeof envelope.externalURL === 'string' && envelope.externalURL.trim()
      ? { externalURL: envelope.externalURL }
      : {}),
  }
}

/**
 * Normalizes an Alertmanager Webhook v4 JSON payload into portable AlertEvent records.
 */
export function normalizeAlertmanagerWebhook(payload: unknown): AlertEvent[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ObservabilityClientError(
      'Alertmanager webhook payload must be a JSON object',
      400,
      'invalid_webhook_payload',
    )
  }
  const envelope = payload as Partial<AlertmanagerWebhookPayload>
  if (!Array.isArray(envelope.alerts)) {
    throw new ObservabilityClientError(
      'Alertmanager webhook payload must include an alerts array',
      400,
      'invalid_webhook_payload',
    )
  }

  return envelope.alerts
    .filter((item): item is AlertmanagerWebhookAlert => Boolean(item && typeof item === 'object'))
    .slice(0, MAX_ALERTMANAGER_LIMIT)
    .map((alert) => normalizeWebhookAlert(alert, envelope as AlertmanagerWebhookPayload))
}
