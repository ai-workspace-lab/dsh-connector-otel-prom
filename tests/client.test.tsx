import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import * as clientPlugin from '../src/client/index.js'
import { OtelPromStatusCard } from '../src/client/OtelPromStatusCard.js'
import { OTEL_PROM_STATUS_CARD_CSS } from '../src/client/styles.js'

describe('dsh-connector-otel-prom client status card', () => {
  it('renders SSR HTML showing configured status, Vault binding path, endpoint hosts, tools, and refresh button', () => {
    const html = renderToStaticMarkup(
      createElement(OtelPromStatusCard, {
        initialStatus: {
          plugin: '@ai-workspace-lab/dsh-connector-otel-prom',
          connectorId: 'otel-prometheus',
          vaultBindingPath:
            'kv/prod/svc.plus/services/sre-agent-loop/integrations/observability/default',
          configured: true,
          authType: 'bearer',
          endpoints: {
            metricsHost: 'prom.internal.svc.plus:9090',
            logsHost: 'loki.internal.svc.plus:3100',
            tracesHost: 'tempo.internal.svc.plus:3200',
            alertmanagerHost: 'am.internal.svc.plus:9093',
          },
          tools: ['obs_promql_query', 'obs_logql_query', 'obs_alertmanager_alerts'],
        },
      }),
    )

    expect(html).toContain('开源可观测性 · OTel / PromQL')
    expect(html).toContain('@ai-workspace-lab/dsh-connector-otel-prom')
    expect(html).toContain('data-status="configured"')
    expect(html).toContain('已配置')
    expect(html).toContain(
      'kv/prod/svc.plus/services/sre-agent-loop/integrations/observability/default',
    )
    expect(html).toContain('prom.internal.svc.plus:9090')
    expect(html).toContain('loki.internal.svc.plus:3100')
    expect(html).toContain('tempo.internal.svc.plus:3200')
    expect(html).toContain('am.internal.svc.plus:9093')
    expect(html).toContain('obs_promql_query')
    expect(html).toContain('obs_logql_query')
    expect(html).toContain('obs_alertmanager_alerts')
    expect(html).toContain('刷新')
  })

  it('renders unconfigured state with empty endpoints and dark theme CSS rules', () => {
    const html = renderToStaticMarkup(
      createElement(OtelPromStatusCard, {
        initialStatus: {
          plugin: '@ai-workspace-lab/dsh-connector-otel-prom',
          connectorId: 'otel-prometheus',
          vaultBindingPath:
            'kv/uat/svc.plus/services/sre-agent-loop/integrations/observability/default',
          configured: false,
          authType: null,
          endpoints: {
            metricsHost: null,
            logsHost: null,
            tracesHost: null,
            alertmanagerHost: null,
          },
          tools: [],
          warning: 'Vault credential not found',
        },
      }),
    )

    expect(html).toContain('data-status="unconfigured"')
    expect(html).toContain('未配置')
    expect(html).toContain(
      'kv/uat/svc.plus/services/sre-agent-loop/integrations/observability/default',
    )
    expect(html).toContain('Vault credential not found')
    expect(OTEL_PROM_STATUS_CARD_CSS).toContain('body[data-ds-dark-theme] .otel-prom-card')
  })

  it('mounts clientPlugin with MockSlots in a real Cordis Context and registers bot-team.status-cards', async () => {
    expect(clientPlugin.inject).toEqual(['slots'])

    const ctx = new Context()
    const injectedSlots: string[] = []
    const registered: Array<{
      readonly options: Record<string, unknown>
      readonly component: (props: Record<string, unknown>) => ReactElement | null
    }> = []

    class MockSlots extends Service {
      constructor(c: Context) {
        super(c, 'slots')
      }
      inject(slotName: string, factory: () => () => void) {
        injectedSlots.push(slotName)
        return factory()
      }
      register(
        options: Record<string, unknown>,
        component: (props: Record<string, unknown>) => ReactElement | null,
      ) {
        registered.push({ options, component })
        return () => {}
      }
    }

    ctx.plugin(MockSlots)
    const fiber = ctx.plugin(clientPlugin)
    await new Promise((r) => setTimeout(r, 20))

    expect(injectedSlots).toEqual(['bot-team.status-cards'])
    expect(registered).toHaveLength(1)
    expect(registered[0]?.options).toEqual({
      name: 'bot-team.status-cards',
      id: 'connector-otel-prom-status',
      order: 30,
    })

    const rendered = renderToStaticMarkup(registered[0]!.component({})!)
    expect(rendered).toContain('开源可观测性 · OTel / PromQL')

    await fiber.dispose()
  })
})
