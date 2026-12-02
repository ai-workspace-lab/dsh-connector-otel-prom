import { useCallback, useEffect, useState, type ReactElement } from 'react'
import type { OtelPromConnectorStatus } from '../types.js'

export const OTEL_PROM_PLUGIN_ID = '@ai-workspace-lab/dsh-connector-otel-prom'
export const OTEL_PROM_STATUS_ENDPOINT = '/plugins/connector-otel-prom/status'

export interface OtelPromStatusCardProps {
  readonly initialStatus?: OtelPromConnectorStatus | null | undefined
  readonly fetchFn?: typeof fetch | undefined
}

const DEFAULT_ENDPOINTS = [
  { key: 'metricsHost', label: 'Metrics' },
  { key: 'logsHost', label: 'Logs' },
  { key: 'tracesHost', label: 'Traces' },
  { key: 'alertmanagerHost', label: 'Alertmanager' },
] as const

const EXTRA_ENDPOINTS = [
  { key: 'otlpHost', label: 'OTLP' },
  { key: 'datawayHost', label: 'DataWay' },
] as const

export function OtelPromStatusCard({
  initialStatus = null,
  fetchFn,
}: OtelPromStatusCardProps = {}): ReactElement {
  const [status, setStatus] = useState<OtelPromConnectorStatus | null>(initialStatus)
  const [loading, setLoading] = useState<boolean>(initialStatus === null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const caller = fetchFn ?? (typeof fetch === 'function' ? fetch : undefined)
    if (!caller) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const response = await caller(OTEL_PROM_STATUS_ENDPOINT, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }
      const payload = (await response.json()) as OtelPromConnectorStatus
      setStatus(payload)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [fetchFn])

  useEffect(() => {
    if (initialStatus !== null) return
    void refresh()
  }, [initialStatus, refresh])

  const configured = status?.configured === true
  const statusKind = status === null ? 'loading' : configured ? 'configured' : 'unconfigured'
  const statusLabel = status === null ? '加载中' : configured ? '已配置' : '未配置'
  const tools = status?.tools ?? []

  return (
    <section
      className="otel-prom-card"
      data-plugin={OTEL_PROM_PLUGIN_ID}
      aria-label="开源可观测性 · OTel / PromQL"
    >
      <header className="otel-prom-card__header">
        <div className="otel-prom-card__title-group">
          <h3 className="otel-prom-card__title">开源可观测性 · OTel / PromQL</h3>
          <span className="otel-prom-card__pkg">{OTEL_PROM_PLUGIN_ID}</span>
        </div>

        <div className="otel-prom-card__actions">
          <span className="otel-prom-card__status-pill" data-status={statusKind}>
            <span className="otel-prom-card__dot" aria-hidden="true" />
            <span>{statusLabel}</span>
          </span>
          <button
            type="button"
            className="otel-prom-card__refresh"
            onClick={() => void refresh()}
            disabled={loading}
          >
            {loading ? '刷新中…' : '刷新'}
          </button>
        </div>
      </header>

      <div className="otel-prom-card__vault-row">
        <span className="otel-prom-card__label">Vault KV v2</span>
        <code className="otel-prom-card__vault-path">
          {status?.vaultBindingPath ?? '—'}
        </code>
      </div>

      <div className="otel-prom-card__endpoints">
        {DEFAULT_ENDPOINTS.map(({ key, label }) => {
          const host = status?.endpoints?.[key] ?? null
          return (
            <div key={key} className="otel-prom-card__endpoint" data-endpoint={key}>
              <span className="otel-prom-card__label">{label}</span>
              <span
                className="otel-prom-card__endpoint-host"
                data-empty={host ? 'false' : 'true'}
                title={host ?? undefined}
              >
                {host ?? '未配置'}
              </span>
            </div>
          )
        })}
        {EXTRA_ENDPOINTS.map(({ key, label }) => {
          const host = status?.endpoints?.[key] ?? null
          if (!host) return null
          return (
            <div key={key} className="otel-prom-card__endpoint" data-endpoint={key}>
              <span className="otel-prom-card__label">{label}</span>
              <span className="otel-prom-card__endpoint-host" data-empty="false" title={host}>
                {host}
              </span>
            </div>
          )
        })}
      </div>

      <div className="otel-prom-card__tools" aria-label="Registered observability tools">
        <span className="otel-prom-card__label">Tools</span>
        {tools.length > 0 ? (
          tools.map((toolName) => (
            <span key={toolName} className="otel-prom-card__tool-pill">
              {toolName}
            </span>
          ))
        ) : (
          <span className="otel-prom-card__endpoint-host" data-empty="true">
            未注册工具
          </span>
        )}
      </div>

      {error ? (
        <div className="otel-prom-card__notice" data-kind="error" role="alert">
          状态读取失败：{error}
        </div>
      ) : status?.warning ? (
        <div className="otel-prom-card__notice" data-kind="warning">
          {status.warning}
        </div>
      ) : null}
    </section>
  )
}
