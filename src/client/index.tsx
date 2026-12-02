import { createElement, type ReactElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { OtelPromStatusCard } from './OtelPromStatusCard.js'
import { OTEL_PROM_STATUS_CARD_CSS } from './styles.js'

export {
  OTEL_PROM_PLUGIN_ID,
  OTEL_PROM_STATUS_ENDPOINT,
  OtelPromStatusCard,
  type OtelPromStatusCardProps,
} from './OtelPromStatusCard.js'
export { OTEL_PROM_STATUS_CARD_CSS } from './styles.js'
export * from '../types.js'

interface ClientContextLike {
  slots?: {
    inject(slotName: string, factory: () => () => void): () => void
    register(
      options: Record<string, unknown>,
      component: (props: Record<string, unknown>) => ReactElement | null,
    ): () => void
  }
  effect(fn: () => (() => void) | void, label?: string): void
}

export const inject = ['slots']

export function apply(ctx: Context): void {
  const client = ctx as unknown as ClientContextLike
  if (!client.slots) return

  if (typeof document !== 'undefined') {
    client.effect(() => {
      const styleEl = document.createElement('style')
      styleEl.dataset.plugin = '@ai-workspace-lab/dsh-connector-otel-prom'
      styleEl.textContent = OTEL_PROM_STATUS_CARD_CSS
      document.head.appendChild(styleEl)
      return () => {
        styleEl.remove()
      }
    }, 'dsh-connector-otel-prom: status-card stylesheet')
  }

  client.slots.inject('bot-team.status-cards', () =>
    client.slots!.register(
      {
        name: 'bot-team.status-cards',
        id: 'connector-otel-prom-status',
        order: 30,
      },
      () => createElement(OtelPromStatusCard),
    ),
  )
}
