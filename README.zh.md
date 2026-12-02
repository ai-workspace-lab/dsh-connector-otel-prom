# @ai-workspace-lab/dsh-connector-otel-prom

适用于 **DeepSeek Harness (`dsh`)** 与 **XWorkmate** 的独立可选 OpenTelemetry / Prometheus / VictoriaMetrics / Loki / Alertmanager 连接器插件。

## 核心能力

- **独立非内置**：以独立可选插件交付（`builtIn: false`、`cordis.patch.yml`），对其他可选插件零硬依赖，通过 `ctx.inject` 动态绑定 `connectors`、`credentials`、`tools` 与 `webServer`。
- **Vault Server KV v2 集成**：从 Vault KV v2 逻辑路径 `kv/<scope>/svc.plus/services/sre-agent-loop/integrations/observability/<binding>`（API 读取 `/v1/<mount>/data/...`）解析可观测性端点与鉴权凭据，优先复用 Host `connectors`（`vault-server`）与 `credentials`（`connectors/vault-server`），强制校验 HTTPS（本地测试与 OrbStack 允许 `http://127.0.0.1` / `http://localhost`），并对所有错误与状态输出做完整脱敏。
- **支持的 Vault 字段**：`metrics_url`、`logs_url`、`traces_url`、`alertmanager_url`、`auth_type`（`none` | `bearer` | `basic`）、`username`、`password`、`bearer_token`。
- **开源标准客户端**：
  - **Prometheus / VictoriaMetrics PromQL**：`queryInstant`（`/api/v1/query`）、`queryRange`（`/api/v1/query_range`）
  - **Loki LogQL**：`queryLogs`（`/loki/api/v1/query_range`），支持有界 `limit` 与超时控制
  - **Alertmanager v2 与 Webhook v4**：`listAlerts`（`/api/v2/alerts`）与 `normalizeAlertmanagerWebhook`（将 Webhook v4 JSON 规范化为可移植 `AlertEvent[]`）
- **内置注册工具**：
  - `obs_promql_query`
  - `obs_logql_query`
  - `obs_alertmanager_alerts`
- **桌面鉴权状态接口**：`GET /plugins/connector-otel-prom/status` 受 `webServer.verifyDesktop` 保护，仅返回脱敏后的端点 Host 列表、Vault 绑定路径与已注册工具列表，绝不泄露凭据。

## 开发与校验

```bash
pnpm install
pnpm run check
```
