# @ai-workspace-lab/dsh-connector-otel-prom

Optional standalone OpenTelemetry / Prometheus / VictoriaMetrics / Loki / Alertmanager connector plugin for **DeepSeek Harness (`dsh`)** and **XWorkmate**.


## Screenshots

![OTel / PromQL connector status card in XWorkmate](assets/screenshot-1.jpg)

## Quick Prompt（C+V 直接执行）

```text
使用 obs_promql_query 和 obs_alertmanager_alerts 核查最近 30 分钟生产服务活跃告警与 5xx 趋势，列出影响面最大的 Top 3 异常。
```

## TL;DR 快速配置

当 **Bot 团队** 卡片显示 `Vault token is not configured in Host credentials (connectors/vault-server)` 与 `METRICS / LOGS / TRACES / ALERTMANAGER: 未配置` 时，按下面 2 步完成配置：

### 1. 配置 XWorkmate Vault Server 连接器（解决 `Vault token is not configured ...`）

打开 XWorkmate **设置 → 连接器 → Vault Server**（`id: vault-server` / 凭据键 `connectors/vault-server`）：

- `baseUrl`：Vault 服务地址（远端强制 HTTPS；本地调试可用 `http://127.0.0.1:8200` 或 `http://localhost:8200`）
- `namespace`：可选（仅 Vault Enterprise / HCP Cloud 需要）
- 凭据：填入 Vault Token，或通过 `envRef` 引用环境变量（默认 `VAULT_TOKEN`）

### 2. 写入 Vault KV v2 密钥（统一路径 `kv/observability/datakit/hk-commercial`）

默认读取逻辑路径：`kv/observability/datakit/hk-commercial`  
CLI 读取 / 写入命令：`vault kv get -mount="kv" "observability/datakit/hk-commercial"`  
对应 KV v2 API：`<baseUrl>/v1/kv/data/observability/datakit/hk-commercial`

按自己实际部署的后端选填即可（也兼容同一条秘钥中已存在的 `DATAWAY_URL`、`DATAWAY_TOKEN`、`OTEL_EXPORTER_OTLP_ENDPOINT`、`OTEL_EXPORTER_OTLP_HEADERS`、`OTEL_TOKEN` 字段）：

| 字段 | 必填条件 | 说明 |
| --- | --- | --- |
| `region` | 可选 | 观测云站点区域（如 `cn-hongkong` / `hk` / `cn6` 自动映射 `https://cn6-openapi.guance.one`；或从 `DATAWAY_URL` 如 `cn6-openway.guance.com` 自动推断 `cn6`） |
| `metrics_url` | 按需 | Prometheus / VictoriaMetrics / 观测云 OpenAPI（如香港站 `https://cn6-openapi.guance.one`）地址（供 `obs_promql_query`） |
| `logs_url` | 按需 | Loki / VictoriaLogs（`/select/logsql/query`）/ 观测云 OpenAPI 地址（供 `obs_logql_query`） |
| `traces_url` | 按需 | Tempo / Jaeger / VictoriaTraces（`/select/jaeger`）/ 观测云 OpenAPI 地址（供 `obs_trace_query`） |
| `alertmanager_url` | 按需 | Alertmanager / 观测云 OpenAPI 地址（供 `obs_alertmanager_alerts`） |
| `DATAWAY_URL` / `OTEL_EXPORTER_OTLP_ENDPOINT` | 可选 | 观测云 DataWay / OTLP 上报地址（脱敏去除 `?token=`，仅在状态卡片展示脱敏主机名与自动推断 `region`） |
| `auth_type` | 可选（默认 `none`） | 支持 `none` \| `bearer` \| `basic` \| `df-api-key`（别名 `guance`） \| `api-key` |
| `bearer_token` | `auth_type="bearer"` 时必填 | Bearer Token |
| `username` / `password` | `auth_type="basic"` 时必填 | HTTP Basic 凭据 |
| `df_api_key` / `api_key` | `auth_type="df-api-key"` 或 `"api-key"` 时必填 | 观测云 OpenAPI Key（通过 `DF-API-KEY` 请求头发送）或自定义 API Key |
| `auth_header` | 可选（`auth_type="api-key"`） | 自定义 API Key 请求头名称（默认 `DF-API-KEY`） |

> [!NOTE]
> 所有端点远端强制 `https://`，仅 `127.0.0.1` / `localhost` 允许 `http://`；禁止在 URL 中直接内嵌 `username:password@`。

**示例 A（开源栈 Bearer 鉴权）：**

```bash
vault kv put -mount="kv" "observability/datakit/hk-commercial" \
  metrics_url="https://vm.example.com" \
  logs_url="https://loki.example.com" \
  traces_url="https://tempo.example.com" \
  alertmanager_url="https://alertmanager.example.com" \
  auth_type="bearer" \
  bearer_token="<your-bearer-token>"
```

**示例 B（观测云香港站 `observability/datakit/hk-commercial` 追加 OpenAPI 查询字段）：**

```bash
vault kv patch -mount="kv" "observability/datakit/hk-commercial" \
  region="cn-hongkong" \
  metrics_url="https://cn6-openapi.guance.one" \
  logs_url="https://cn6-openapi.guance.one" \
  traces_url="https://cn6-openapi.guance.one" \
  alertmanager_url="https://cn6-openapi.guance.one" \
  auth_type="df-api-key" \
  df_api_key="<your-guance-df-api-key>"
```

**示例 C（本地 OrbStack / Docker Compose 无鉴权）：**

```bash
vault kv put -mount="kv" "observability/datakit/hk-commercial" \
  metrics_url="http://127.0.0.1:8428" \
  logs_url="http://127.0.0.1:3100" \
  alertmanager_url="http://127.0.0.1:9093" \
  auth_type="none"
```

### 3. 可选插件参数与验证

- 可选插件配置项：`vaultUrl`、`vaultNamespace`、`vaultMount`（默认 `kv`）、`defaultScope`（默认空，可按需设隔离前缀）、`defaultBinding`（默认 `hk-commercial`，如切换为 `bj-free`）、`timeoutMs`（默认 `10000`）。
- 验证：刷新 XWorkmate **Bot 团队** 面板卡片，或调用 `GET /plugins/connector-otel-prom/status` 确认已解析出的端点主机名与可用工具（`obs_promql_query`、`obs_logql_query`、`obs_trace_query`、`obs_alertmanager_alerts`）。

## Features

- **Non-built-in / Optional**: Packaged independently (`builtIn: false`, `cordis.patch.yml`) with zero hard dependencies on other optional plugins. Host services (`connectors`, `credentials`, `tools`, `webServer`) are bound dynamically via `ctx.inject`.
- **Vault Server KV v2 Integration**: Resolves observability endpoints and credentials from Vault KV v2 logical path `kv/observability/datakit/<binding>` (default `hk-commercial`, API read `/v1/kv/data/observability/datakit/hk-commercial`), reusing Host `connectors` (`vault-server`) and `credentials` (`connectors/vault-server`) when available, with HTTPS enforcement (`http://127.0.0.1` / `http://localhost` allowed for local tests/OrbStack) and full secret redaction.
- **Supported Vault Secret Fields**: `region`, `metrics_url`, `logs_url`, `traces_url`, `alertmanager_url`, `auth_type` (`none` | `bearer` | `basic` | `df-api-key` | `api-key`), `username`, `password`, `bearer_token`, `df_api_key` / `api_key`, `auth_header`, as well as existing DataKit/OTLP keys (`DATAWAY_URL`, `DATAWAY_TOKEN`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_TOKEN`).
- **Open-Source Standards & Optional Guance Cloud Clients**:
  - **Prometheus / VictoriaMetrics / Guance PromQL**: `queryInstant` (`/api/v1/query`), `queryRange` (`/api/v1/query_range`), or Guance OpenAPI `POST /api/v1/df/query_data_v1`
  - **Loki / VictoriaLogs / Guance Logs**: `queryLogs` (`/loki/api/v1/query_range`, `/select/logsql/query`, or Guance `query_data_v1` DQL)
  - **Jaeger / VictoriaTraces / Tempo / Guance Traces**: `queryTraces` (`/api/traces` or Guance `query_data_v1` DQL)
  - **Alertmanager v2 / Webhook v4 / Guance Abnormal Events**: `listAlerts` (`/api/v2/alerts` or Guance `POST /api/v1/events/abnormal/list`) and `normalizeAlertmanagerWebhook` converting Alertmanager Webhook v4 JSON into portable `AlertEvent[]`
- **Registered DSH Tools**:
  - `obs_promql_query`
  - `obs_logql_query`
  - `obs_trace_query`
  - `obs_alertmanager_alerts`
- **Desktop-Verified Status Route**: `GET /plugins/connector-otel-prom/status` guarded by `webServer.verifyDesktop`, returning configured endpoint hosts (never credentials), Vault binding path, and registered tools.

## Development

```bash
pnpm install
pnpm run check
```
