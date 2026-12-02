import { describe, expect, it, vi } from 'vitest'
import {
  AlertmanagerClient,
  LokiClient,
  normalizeAlertmanagerWebhook,
  ObservabilityClientError,
  PrometheusClient,
  TraceClient,
} from '../src/clients.js'

describe('observability standards clients', () => {
  it('executes PromQL instant and range queries with Bearer auth', async () => {
    const calls: string[] = []
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      calls.push(String(url))
      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer prom-secret-token-123')

      if (String(url).includes('/api/v1/query_range')) {
        return new Response(
          JSON.stringify({
            status: 'success',
            data: {
              resultType: 'matrix',
              result: [{ metric: { job: 'api' }, values: [[1700000000, '0.42']] }],
            },
          }),
          { status: 200 },
        )
      }

      return new Response(
        JSON.stringify({
          status: 'success',
          data: {
            resultType: 'vector',
            result: [{ metric: { job: 'api' }, value: [1700000000, '1'] }],
          },
        }),
        { status: 200 },
      )
    })

    const client = new PrometheusClient({
      baseUrl: 'https://prom.example.com',
      auth: { authType: 'bearer', bearerToken: 'prom-secret-token-123' },
      fetchFn: fetchMock,
    })

    const instant = await client.queryInstant('up{job="api"}', '1700000000')
    expect(instant.status).toBe('success')
    expect(instant.data?.resultType).toBe('vector')
    expect(calls[0]).toBe(
      'https://prom.example.com/api/v1/query?query=up%7Bjob%3D%22api%22%7D&time=1700000000',
    )

    const range = await client.queryRange('rate(http_requests_total[5m])', 1700000000, 1700003600, '60s')
    expect(range.status).toBe('success')
    expect(range.data?.resultType).toBe('matrix')
    expect(calls[1]).toBe(
      'https://prom.example.com/api/v1/query_range?query=rate%28http_requests_total%5B5m%5D%29&start=1700000000&end=1700003600&step=60s',
    )
  })

  it('executes Loki LogQL range queries with bounded limit and Basic auth', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const headers = new Headers(init?.headers)
      const expectedBasic = Buffer.from('loki-user:loki-secret-pass', 'utf8').toString('base64')
      expect(headers.get('authorization')).toBe(`Basic ${expectedBasic}`)

      const parsed = new URL(String(url))
      expect(parsed.pathname).toBe('/loki/api/v1/query_range')
      expect(parsed.searchParams.get('query')).toBe('{app="gateway"} |= "error"')
      expect(parsed.searchParams.get('start')).toBe('1700000000000000000')
      expect(parsed.searchParams.get('end')).toBe('1700003600000000000')
      // Clamped to MAX_LOKI_LIMIT (5000)
      expect(parsed.searchParams.get('limit')).toBe('5000')

      return new Response(
        JSON.stringify({
          status: 'success',
          data: {
            resultType: 'streams',
            result: [
              {
                stream: { app: 'gateway' },
                values: [['1700000001000000000', 'upstream timeout']],
              },
            ],
          },
        }),
        { status: 200 },
      )
    })

    const client = new LokiClient({
      baseUrl: 'https://loki.example.com',
      auth: {
        authType: 'basic',
        username: 'loki-user',
        password: 'loki-secret-pass',
      },
      fetchFn: fetchMock,
    })

    const res = await client.queryLogs(
      '{app="gateway"} |= "error"',
      '1700000000000000000',
      '1700003600000000000',
      99_999,
    )
    expect(res.status).toBe('success')
    expect(res.data?.result).toHaveLength(1)
  })

  it('lists Alertmanager v2 alerts and normalizes Alertmanager Webhook v4 payloads', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const parsed = new URL(String(url))
      expect(parsed.pathname).toBe('/api/v2/alerts')
      expect(parsed.searchParams.get('active')).toBe('true')
      expect(parsed.searchParams.getAll('filter')).toEqual(['severity="critical"', 'env="prod"'])

      return new Response(
        JSON.stringify([
          {
            fingerprint: 'fp-1234',
            labels: { alertname: 'HighErrorRate', severity: 'critical' },
            annotations: { summary: '5xx > 5%' },
            startsAt: '2026-12-02T07:00:00Z',
            generatorURL: 'https://prom.example.com/graph',
            status: { state: 'active' },
          },
          {
            fingerprint: 'fp-5678',
            labels: { alertname: 'DiskFull', severity: 'warning' },
            annotations: { summary: 'Disk > 90%' },
            startsAt: '2026-12-02T07:05:00Z',
            status: { state: 'active' },
          },
        ]),
        { status: 200 },
      )
    })

    const am = new AlertmanagerClient({
      baseUrl: 'https://am.example.com',
      fetchFn: fetchMock,
    })

    const alerts = await am.listAlerts({
      active: true,
      filter: ['severity="critical"', 'env="prod"'],
      limit: 1,
    })
    expect(alerts).toHaveLength(1)
    expect(alerts[0]?.fingerprint).toBe('fp-1234')

    const events = normalizeAlertmanagerWebhook({
      version: '4',
      groupKey: '{}:{alertname="HighErrorRate"}',
      status: 'firing',
      receiver: 'sre-pager',
      externalURL: 'https://am.example.com',
      alerts: [
        {
          status: 'firing',
          fingerprint: 'fp-1234',
          labels: { alertname: 'HighErrorRate', severity: 'critical', instance: 'node-1' },
          annotations: { summary: '5xx spike' },
          startsAt: '2026-12-02T07:00:00Z',
          endsAt: '0001-01-01T00:00:00Z',
          generatorURL: 'https://prom.example.com/graph?g0.expr=up',
        },
        {
          status: 'resolved',
          fingerprint: 'fp-9999',
          labels: { alertname: 'PodRestarting' },
          annotations: {},
          startsAt: '2026-12-02T06:00:00Z',
          endsAt: '2026-12-02T06:30:00Z',
        },
      ],
    })

    expect(events).toHaveLength(2)
    expect(events[0]).toEqual({
      source: 'alertmanager-webhook-v4',
      fingerprint: 'fp-1234',
      status: 'firing',
      alertname: 'HighErrorRate',
      severity: 'critical',
      labels: { alertname: 'HighErrorRate', severity: 'critical', instance: 'node-1' },
      annotations: { summary: '5xx spike' },
      startsAt: '2026-12-02T07:00:00Z',
      endsAt: '0001-01-01T00:00:00Z',
      generatorURL: 'https://prom.example.com/graph?g0.expr=up',
      receiver: 'sre-pager',
      groupKey: '{}:{alertname="HighErrorRate"}',
      externalURL: 'https://am.example.com',
    })
    expect(events[1]?.status).toBe('resolved')
    expect(events[1]?.alertname).toBe('PodRestarting')
  })

  it('enforces timeoutMs via AbortController and redacts credentials from errors', async () => {
    const secret = 'prom-ultra-secret-bearer-token'
    const slowFetch = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error(`Aborted request with Bearer ${secret}`)
            err.name = 'AbortError'
            reject(err)
          })
        }),
    )

    const client = new PrometheusClient({
      baseUrl: 'http://127.0.0.1:9090',
      auth: { authType: 'bearer', bearerToken: secret },
      timeoutMs: 25,
      fetchFn: slowFetch,
    })

    let err: unknown
    try {
      await client.queryInstant('up')
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(ObservabilityClientError)
    expect((err as ObservabilityClientError).code).toBe('request_timeout')
    expect((err as Error).message).not.toContain(secret)
    expect((err as Error).message).toContain('[REDACTED]')
  })

  it('queries Guance Cloud (观测云) metrics, logs, traces, and abnormal alerts via DF-API-KEY', async () => {
    const dfKey = 'dfk_guance_secret_key_xyz'
    const calls: Array<{ url: string; method: string; dfApiKey: string | null; body: unknown }> = []

    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      const target = String(url)
      const headers = new Headers(init?.headers)
      const parsedBody = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
      calls.push({
        url: target,
        method: init?.method ?? 'GET',
        dfApiKey: headers.get('df-api-key'),
        body: parsedBody,
      })

      if (target === 'https://openapi.guance.com/api/v1/df/query_data_v1') {
        const firstQuery = (parsedBody?.queries as Array<{ qtype?: string; query?: { q?: string } }> | undefined)?.[0]
        if (firstQuery?.qtype === 'promql') {
          return new Response(
            JSON.stringify({
              code: 200,
              content: {
                data: [
                  {
                    series: [
                      {
                        name: 'up',
                        columns: ['time', 'up'],
                        values: [
                          [1700000000000, 1],
                          [1700000060000, 1],
                        ],
                        tags: { host: 'node-1' },
                      },
                    ],
                  },
                ],
              },
            }),
            { status: 200 },
          )
        }
        if (firstQuery?.qtype === 'dql' && String(firstQuery.query?.q ?? '').startsWith('T::')) {
          return new Response(
            JSON.stringify({
              code: 200,
              content: {
                data: [
                  {
                    series: [
                      {
                        name: 'tracing',
                        columns: ['time', 'trace_id', 'span_id', 'service', 'operation', 'duration'],
                        values: [[1700000001000, 'trace-abc-1', 'span-1', 'accounts', 'POST /login', 42000]],
                        tags: { env: 'prod' },
                      },
                    ],
                  },
                ],
              },
            }),
            { status: 200 },
          )
        }
        return new Response(
          JSON.stringify({
            code: 200,
            content: {
              data: [
                {
                  series: [
                    {
                      name: 'logging',
                      columns: ['time', 'service', 'status', 'message'],
                      values: [[1700000001000, 'accounts', 'error', 'upstream timeout']],
                      tags: { host: 'node-1' },
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200 },
        )
      }

      if (target === 'https://openapi.guance.com/api/v1/events/abnormal/list') {
        return new Response(
          JSON.stringify({
            code: 200,
            content: {
              total_count: 1,
              data: [
                {
                  __docid: 'evn_001',
                  date: 1700000000000,
                  status: 'critical',
                  lastStatus: 'critical',
                  title: 'Accounts 5xx High',
                  message: '5xx error rate > 5%',
                  df_source: 'monitor',
                  customTags: { service: 'accounts', env: 'prod' },
                },
              ],
            },
          }),
          { status: 200 },
        )
      }

      return new Response('not found', { status: 404 })
    })

    const auth = { authType: 'df-api-key' as const, apiKey: dfKey }

    const prom = new PrometheusClient({ baseUrl: 'https://openapi.guance.com', auth, fetchFn: fetchMock })
    const promRes = await prom.queryRange('up{host="node-1"}', 1700000000, 1700000060, '60s')
    expect(promRes.status).toBe('success')
    expect(promRes.data?.resultType).toBe('matrix')

    const logs = new LokiClient({ baseUrl: 'https://openapi.guance.com', auth, fetchFn: fetchMock })
    const logRes = await logs.queryLogs('L::`default`:(time, service, status, message)', '1700000000000000000', '1700000060000000000', 20)
    expect(logRes.status).toBe('success')
    expect(logRes.data?.resultType).toBe('streams')
    expect(logRes.data?.result).toHaveLength(1)

    const traces = new TraceClient({ baseUrl: 'https://openapi.guance.com', auth, fetchFn: fetchMock })
    const traceRes = await traces.queryTraces({ traceId: 'trace-abc-1', service: 'accounts', startMs: 1700000000000, endMs: 1700000060000 })
    expect(traceRes.backend).toBe('guance')
    expect(traceRes.traces).toHaveLength(1)

    const alertsClient = new AlertmanagerClient({ baseUrl: 'https://openapi.guance.com', auth, fetchFn: fetchMock })
    const alerts = await alertsClient.listAlerts({ active: true, limit: 10 })
    expect(alerts).toHaveLength(1)
    expect(alerts[0]?.fingerprint).toBe('evn_001')
    expect(alerts[0]?.labels.alertname).toBe('Accounts 5xx High')
    expect(alerts[0]?.labels.severity).toBe('critical')

    expect(calls.every((c) => c.dfApiKey === dfKey && c.method === 'POST')).toBe(true)
  })

  it('queries VictoriaTraces/Jaeger standard traces_url and VictoriaLogs /select/logsql endpoints', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const target = String(url)
      if (target === 'https://traces.svc.plus/select/jaeger/api/traces/trace-123') {
        return new Response(
          JSON.stringify({ data: [{ traceID: 'trace-123', spans: [{ spanID: 's1', operationName: 'GET /health' }] }] }),
          { status: 200 },
        )
      }
      if (target === 'https://logs.svc.plus/select/logsql/query') {
        return new Response(
          '{"_time":"2026-12-02T10:00:00Z","_msg":"db connection timeout","service":"accounts"}\n',
          { status: 200 },
        )
      }
      return new Response('not found', { status: 404 })
    })

    const traceClient = new TraceClient({
      baseUrl: 'https://traces.svc.plus/select/jaeger',
      fetchFn: fetchMock,
    })
    const traceRes = await traceClient.queryTraces({ traceId: 'trace-123' })
    expect(traceRes.backend).toBe('jaeger')
    expect(traceRes.traces).toHaveLength(1)

    const vlogsClient = new LokiClient({
      baseUrl: 'https://logs.svc.plus/select/logsql/query',
      fetchFn: fetchMock,
    })
    const logsRes = await vlogsClient.queryLogs('error', '1700000000000000000', '1700000060000000000', 50)
    expect(logsRes.status).toBe('success')
    expect(logsRes.data?.result).toHaveLength(1)
  })

  it('detects Guance .guance.one Hong Kong endpoints (cn6-openapi.guance.one) even with api-key auth', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe('https://cn6-openapi.guance.one/api/v1/df/query_data_v1')
      expect(init?.method).toBe('POST')
      return new Response(
        JSON.stringify({
          code: 200,
          content: {
            data: [{ series: [{ name: 'up', columns: ['time', 'up'], values: [[1700000000000, 1]] }] }],
          },
        }),
        { status: 200 },
      )
    })

    const prom = new PrometheusClient({
      baseUrl: 'https://cn6-openapi.guance.one',
      auth: { authType: 'api-key', apiKey: 'hk-key-secret' },
      fetchFn: fetchMock,
    })
    const res = await prom.queryInstant('up')
    expect(res.status).toBe('success')
  })
})
