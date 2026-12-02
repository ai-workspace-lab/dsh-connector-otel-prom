# @ai-workspace-lab/dsh-connector-otel-prom

适用于 **DeepSeek Harness (`dsh`)** 与 **XWorkmate** 的独立可选 OpenTelemetry / Prometheus / VictoriaMetrics / Loki / Alertmanager 连接器插件。

## 核心能力

- **独立非内置**：以独立可选插件交付（`builtIn: false`、`cordis.patch.yml`），对其他可选插件零硬依赖，通过 `ctx.inject` 动态绑定 `connectors`、`credentials`、`tools` 与 `webServer`。
- **Vault Server KV v2 集成**：从 Vault KV v2 逻辑路径 `kv/observability/datakit/<binding>`（默认 `hk-commercial`，API 读取 `/v1/kv/data/observability/datakit/hk-commercial`）解析可观测性端点与鉴权凭据，优先复用 Host `connectors`（`vault-server`）与 `credentials`（`connectors/vault-server`），强制校验 HTTPS（本地测试与 OrbStack 允许 `http://127.0.0.1` / `http://localhost`），并对所有错误与状态输出做完整脱敏。
- **支持的 Vault 字段**：`region`、`metrics_url`、`logs_url`、`traces_url`、`alertmanager_url`、`auth_type`（`none` | `bearer` | `basic` | `df-api-key` | `api-key`）、`username`、`password`、`bearer_token`、`df_api_key` / `api_key`、`auth_header`，以及 DataKit / OTLP 上报键（`DATAWAY_URL`、`DATAWAY_TOKEN`、`OTEL_EXPORTER_OTLP_ENDPOINT`、`OTEL_EXPORTER_OTLP_HEADERS`、`OTEL_TOKEN`）。
- **开源标准与观测云客户端**：
  - **Prometheus / VictoriaMetrics / Guance PromQL**：`queryInstant`、`queryRange` 或观测云 OpenAPI `POST /api/v1/df/query_data_v1`
  - **Loki / VictoriaLogs / Guance 日志**：`queryLogs`（`/loki/api/v1/query_range`、`/select/logsql/query` 或观测云 DQL）
  - **Jaeger / VictoriaTraces / Tempo / Guance 链路**：`queryTraces`（`/api/traces` 或观测云 DQL）
  - **Alertmanager v2 / Webhook v4 / Guance 未恢复事件**：`listAlerts`（`/api/v2/alerts` 或观测云 `POST /api/v1/events/abnormal/list`）与 `normalizeAlertmanagerWebhook`
- **内置注册工具**：
  - `obs_promql_query`
  - `obs_logql_query`
  - `obs_trace_query`
  - `obs_alertmanager_alerts`
- **桌面鉴权状态接口**：`GET /plugins/connector-otel-prom/status` 受 `webServer.verifyDesktop` 保护，仅返回脱敏后的端点 Host 列表、Vault 绑定路径与已注册工具列表，绝不泄露凭据。

## 开发与校验

```bash
pnpm install
pnpm run check
```
