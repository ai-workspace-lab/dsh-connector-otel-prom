# @ai-workspace-lab/dsh-connector-otel-prom

Optional standalone OpenTelemetry / Prometheus / VictoriaMetrics / Loki / Alertmanager connector plugin for **DeepSeek Harness (`dsh`)** and **XWorkmate**.

## Features

- **Non-built-in / Optional**: Packaged independently (`builtIn: false`, `cordis.patch.yml`) with zero hard dependencies on other optional plugins. Host services (`connectors`, `credentials`, `tools`, `webServer`) are bound dynamically via `ctx.inject`.
- **Vault Server KV v2 Integration**: Resolves observability endpoints and credentials from Vault KV v2 logical path `kv/<scope>/svc.plus/services/sre-agent-loop/integrations/observability/<binding>` (API read `/v1/<mount>/data/...`), reusing Host `connectors` (`vault-server`) and `credentials` (`connectors/vault-server`) when available, with HTTPS enforcement (`http://127.0.0.1` / `http://localhost` allowed for local tests/OrbStack) and full secret redaction.
- **Supported Vault Secret Fields**: `metrics_url`, `logs_url`, `traces_url`, `alertmanager_url`, `auth_type` (`none` | `bearer` | `basic`), `username`, `password`, `bearer_token`.
- **Open-Source Standards Clients**:
  - **Prometheus / VictoriaMetrics PromQL**: `queryInstant` (`/api/v1/query`), `queryRange` (`/api/v1/query_range`)
  - **Loki LogQL**: `queryLogs` (`/loki/api/v1/query_range`) with bounded limits
  - **Alertmanager v2 & Webhook v4**: `listAlerts` (`/api/v2/alerts`) and `normalizeAlertmanagerWebhook` converting Alertmanager Webhook v4 JSON into portable `AlertEvent[]`
- **Registered DSH Tools**:
  - `obs_promql_query`
  - `obs_logql_query`
  - `obs_alertmanager_alerts`
- **Desktop-Verified Status Route**: `GET /plugins/connector-otel-prom/status` guarded by `webServer.verifyDesktop`, returning configured endpoint hosts (never credentials), Vault binding path, and registered tools.

## Development

```bash
pnpm install
pnpm run check
```
