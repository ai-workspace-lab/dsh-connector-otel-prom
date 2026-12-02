export const OTEL_PROM_STATUS_CARD_CSS = `
.otel-prom-card {
  --op-bg: #ffffff;
  --op-surface-muted: #f8fafc;
  --op-border: #e2e8f0;
  --op-text: #0f172a;
  --op-text-muted: #64748b;
  --op-accent: #0b57d0;
  --op-accent-soft: rgba(11, 87, 208, 0.08);
  --op-pill-bg: #f1f5f9;
  --op-ok-bg: #ecfdf5;
  --op-ok-text: #047857;
  --op-ok-border: #a7f3d0;
  --op-warn-bg: #fffbeb;
  --op-warn-text: #b45309;
  --op-warn-border: #fde68a;
  --op-err-bg: #fef2f2;
  --op-err-text: #b91c1c;
  --op-err-border: #fecaca;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid var(--op-border);
  background: var(--op-bg);
  color: var(--op-text);
  font-size: 13px;
  line-height: 1.45;
  box-sizing: border-box;
}

body[data-ds-dark-theme] .otel-prom-card {
  --op-bg: #1b2030;
  --op-surface-muted: #22293b;
  --op-border: #2b3347;
  --op-text: #f3f4f6;
  --op-text-muted: #9ca3af;
  --op-accent: #4b8fe8;
  --op-accent-soft: rgba(75, 143, 232, 0.16);
  --op-pill-bg: #141824;
  --op-ok-bg: rgba(16, 185, 129, 0.14);
  --op-ok-text: #6ee7b7;
  --op-ok-border: rgba(16, 185, 129, 0.32);
  --op-warn-bg: rgba(245, 158, 11, 0.14);
  --op-warn-text: #fcd34d;
  --op-warn-border: rgba(245, 158, 11, 0.32);
  --op-err-bg: rgba(239, 68, 68, 0.14);
  --op-err-text: #fca5a5;
  --op-err-border: rgba(239, 68, 68, 0.32);
}

.otel-prom-card__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.otel-prom-card__title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.otel-prom-card__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--op-text);
}

.otel-prom-card__pkg {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  color: var(--op-text-muted);
  word-break: break-all;
}

.otel-prom-card__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.otel-prom-card__status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid var(--op-border);
  background: var(--op-pill-bg);
  color: var(--op-text-muted);
}

.otel-prom-card__status-pill[data-status='configured'] {
  background: var(--op-ok-bg);
  color: var(--op-ok-text);
  border-color: var(--op-ok-border);
}

.otel-prom-card__status-pill[data-status='unconfigured'] {
  background: var(--op-warn-bg);
  color: var(--op-warn-text);
  border-color: var(--op-warn-border);
}

.otel-prom-card__dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
}

.otel-prom-card__refresh {
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid var(--op-border);
  background: var(--op-surface-muted);
  color: var(--op-text);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.otel-prom-card__refresh:hover:not(:disabled) {
  border-color: var(--op-accent);
  color: var(--op-accent);
}

.otel-prom-card__refresh:disabled {
  opacity: 0.6;
  cursor: default;
}

.otel-prom-card__vault-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--op-surface-muted);
  border: 1px solid var(--op-border);
}

.otel-prom-card__label {
  font-size: 11px;
  font-weight: 600;
  color: var(--op-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.02em;
}

.otel-prom-card__vault-path {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  color: var(--op-text);
  word-break: break-all;
}

.otel-prom-card__endpoints {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 8px;
}

.otel-prom-card__endpoint {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--op-surface-muted);
  border: 1px solid var(--op-border);
  min-width: 0;
}

.otel-prom-card__endpoint-host {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12px;
  color: var(--op-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.otel-prom-card__endpoint-host[data-empty='true'] {
  color: var(--op-text-muted);
  font-family: inherit;
}

.otel-prom-card__tools {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.otel-prom-card__tool-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--op-border);
  background: var(--op-accent-soft);
  color: var(--op-accent);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 500;
}

.otel-prom-card__notice {
  padding: 8px 10px;
  border-radius: 8px;
  font-size: 12px;
  border: 1px solid var(--op-warn-border);
  background: var(--op-warn-bg);
  color: var(--op-warn-text);
  word-break: break-word;
}

.otel-prom-card__notice[data-kind='error'] {
  border-color: var(--op-err-border);
  background: var(--op-err-bg);
  color: var(--op-err-text);
}
`
