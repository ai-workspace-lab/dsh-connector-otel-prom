import { describe, expect, it, vi } from 'vitest'
import {
  buildAuthHeaders,
  buildObservabilityVaultLogicalPath,
  fetchObservabilityConfigFromVault,
  redactSecrets,
  toVaultKv2ApiPath,
  VaultKvError,
} from '../src/vault-kv.js'
import type { ConnectorsServiceLike, CredentialsServiceLike } from '../src/types.js'

describe('vault-kv path resolution and redaction', () => {
  it('builds observability logical path and KV v2 API read path', () => {
    const defaultLogical = buildObservabilityVaultLogicalPath()
    expect(defaultLogical).toBe('kv/observability/datakit/hk-commercial')
    expect(toVaultKv2ApiPath(defaultLogical)).toBe('/v1/kv/data/observability/datakit/hk-commercial')

    const logical = buildObservabilityVaultLogicalPath({
      scope: 'prod',
      binding: 'cluster-a',
    })
    expect(logical).toBe('kv/prod/observability/datakit/cluster-a')
    expect(toVaultKv2ApiPath(logical)).toBe('/v1/kv/data/prod/observability/datakit/cluster-a')
  })

  it('rejects path traversal or invalid segments', () => {
    expect(() =>
      buildObservabilityVaultLogicalPath({ scope: '../etc', binding: 'default' }),
    ).toThrow(VaultKvError)
    expect(() => toVaultKv2ApiPath('kv/prod/../secret')).toThrow(VaultKvError)
  })

  it('resolves Vault URL, namespace, and token from Host connectors + credentials and parses all fields', async () => {
    const vaultToken = 'hvs.CAESIFakeVaultTokenSecretValue123456'
    const bearerToken = 'obs-bearer-secret-987654'
    const connectors: ConnectorsServiceLike = {
      findDefinition: (id) =>
        id === 'vault-server'
          ? { defaultBaseUrl: 'https://127.0.0.1:8200', defaultEnvRef: 'VAULT_TOKEN' }
          : undefined,
      getInstanceSettings: (id) =>
        id === 'vault-server'
          ? {
              enabled: true,
              baseUrl: 'https://vault.svc.plus:8200/',
              namespace: 'sre/prod',
              envRef: 'VAULT_TOKEN',
            }
          : undefined,
    }
    const credentials: CredentialsServiceLike = {
      readRecord: async (key) =>
        key === 'connectors/vault-server'
          ? { kind: 'api-key', key: vaultToken }
          : undefined,
    }

    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      expect(String(url)).toBe(
        'https://vault.svc.plus:8200/v1/kv/data/staging/observability/datakit/main',
      )
      const headers = new Headers(init?.headers)
      expect(headers.get('X-Vault-Token')).toBe(vaultToken)
      expect(headers.get('X-Vault-Namespace')).toBe('sre/prod')

      return new Response(
        JSON.stringify({
          data: {
            data: {
              metrics_url: 'https://vm.svc.plus/select/0/prometheus',
              logs_url: 'https://loki.svc.plus',
              traces_url: 'https://tempo.svc.plus',
              alertmanager_url: 'https://am.svc.plus',
              auth_type: 'bearer',
              bearer_token: bearerToken,
            },
            metadata: { version: 3 },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })

    const resolved = await fetchObservabilityConfigFromVault({
      connectors,
      credentials,
      scope: 'staging',
      binding: 'main',
      fetchFn: fetchMock,
    })

    expect(resolved.vaultHost).toBe('vault.svc.plus:8200')
    expect(resolved.metricsUrl).toBe('https://vm.svc.plus/select/0/prometheus')
    expect(resolved.logsUrl).toBe('https://loki.svc.plus')
    expect(resolved.tracesUrl).toBe('https://tempo.svc.plus')
    expect(resolved.alertmanagerUrl).toBe('https://am.svc.plus')
    expect(resolved.authType).toBe('bearer')
    expect(resolved.bearerToken).toBe(bearerToken)
    expect(resolved.version).toBe(3)
  })

  it('allows http://127.0.0.1 and http://localhost for local/OrbStack tests but rejects insecure remote HTTP', async () => {
    const credentials: CredentialsServiceLike = {
      resolve: async (ref) => (ref === 'VAULT_TOKEN' ? { value: 'hvs.local-token-abc' } : undefined),
    }

    const localFetch = vi.fn<typeof fetch>(async () => {
      return new Response(
        JSON.stringify({
          data: {
            data: {
              metrics_url: 'http://127.0.0.1:9090',
              logs_url: 'http://localhost:3100',
              alertmanager_url: 'http://localhost:9093',
              auth_type: 'basic',
              username: 'prom-user',
              password: 'super-secret-password',
            },
          },
        }),
        { status: 200 },
      )
    })

    const localCfg = await fetchObservabilityConfigFromVault({
      vaultUrl: 'http://127.0.0.1:8200',
      credentials,
      fetchFn: localFetch,
    })
    expect(localCfg.metricsUrl).toBe('http://127.0.0.1:9090')
    expect(localCfg.logsUrl).toBe('http://localhost:3100')
    expect(localCfg.authType).toBe('basic')
    expect(localCfg.username).toBe('prom-user')
    expect(localCfg.password).toBe('super-secret-password')

    await expect(
      fetchObservabilityConfigFromVault({
        vaultUrl: 'http://vault.prod.internal:8200',
        credentials,
        fetchFn: localFetch,
      }),
    ).rejects.toThrow(/must use HTTPS/i)

    const badEndpointFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          data: {
            data: {
              metrics_url: 'http://prom.internal:9090',
              auth_type: 'none',
            },
          },
        }),
        { status: 200 },
      ),
    )

    await expect(
      fetchObservabilityConfigFromVault({
        vaultUrl: 'https://vault.svc.plus:8200',
        vaultToken: 'hvs.token-xyz-1234',
        fetchFn: badEndpointFetch,
      }),
    ).rejects.toThrow(/metrics_url must use HTTPS/i)
  })

  it('redacts Vault token and bearer/basic credentials from error messages', async () => {
    const secretToken = 'hvs.SuperSensitiveVaultToken999'
    const failingFetch = vi.fn<typeof fetch>(async () => {
      return new Response(`permission denied for token ${secretToken}`, { status: 403 })
    })

    let capturedError: unknown
    try {
      await fetchObservabilityConfigFromVault({
        vaultUrl: 'https://vault.svc.plus:8200',
        vaultToken: secretToken,
        fetchFn: failingFetch,
      })
    } catch (err) {
      capturedError = err
    }

    expect(capturedError).toBeInstanceOf(VaultKvError)
    const msg = (capturedError as Error).message
    expect(msg).not.toContain(secretToken)
    expect(msg).toContain('[REDACTED]')

    const scrubbed = redactSecrets(
      'Authorization: Bearer my-secret-tok and https://alice:pass123@prom.example.com/api?token=abc',
      ['my-secret-tok', 'pass123'],
    )
    expect(scrubbed).not.toContain('my-secret-tok')
    expect(scrubbed).not.toContain('pass123')
    expect(scrubbed).not.toContain('=abc')
  })

  it('supports Guance df-api-key and custom api-key auth_type fields and redacts api_key', async () => {
    const dfKey = 'dfk_super_secret_guance_key_001'
    const fetchGuance = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          data: {
            data: {
              metrics_url: 'https://openapi.guance.com',
              logs_url: 'https://openapi.guance.com',
              traces_url: 'https://openapi.guance.com',
              alertmanager_url: 'https://openapi.guance.com',
              auth_type: 'df-api-key',
              df_api_key: dfKey,
            },
          },
        }),
        { status: 200 },
      ),
    )

    const cfg = await fetchObservabilityConfigFromVault({
      vaultUrl: 'https://vault.svc.plus',
      vaultToken: 'hvs.token-1234',
      fetchFn: fetchGuance,
    })

    expect(cfg.authType).toBe('df-api-key')
    expect(cfg.apiKey).toBe(dfKey)
    expect(buildAuthHeaders(cfg)).toEqual({ 'df-api-key': dfKey })

    const customHeaders = buildAuthHeaders({
      authType: 'api-key',
      authHeader: 'X-Custom-Obs-Key',
      apiKey: 'custom-secret-999',
    })
    expect(customHeaders).toEqual({ 'x-custom-obs-key': 'custom-secret-999' })

    const scrubbed = redactSecrets(`DF-API-KEY: ${dfKey}`, [dfKey])
    expect(scrubbed).not.toContain(dfKey)
    expect(scrubbed).toContain('[REDACTED]')
  })

  it('resolves Guance region="cn-hongkong" / "hk" / "cn6" to https://cn6-openapi.guance.one', async () => {
    const fetchHk = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          data: {
            data: {
              region: 'cn-hongkong',
              auth_type: 'df-api-key',
              df_api_key: 'dfk_hk_secret_001',
            },
          },
        }),
        { status: 200 },
      ),
    )

    const cfg = await fetchObservabilityConfigFromVault({
      vaultUrl: 'https://vault.svc.plus',
      vaultToken: 'hvs.token-1234',
      fetchFn: fetchHk,
    })

    expect(cfg.region).toBe('cn-hongkong')
    expect(cfg.metricsUrl).toBe('https://cn6-openapi.guance.one')
    expect(cfg.logsUrl).toBe('https://cn6-openapi.guance.one')
    expect(cfg.tracesUrl).toBe('https://cn6-openapi.guance.one')
    expect(cfg.alertmanagerUrl).toBe('https://cn6-openapi.guance.one')
  })

  it('parses DataKit/OTLP keys from kv/observability/datakit/hk-commercial, infers cn6 region, and redacts tkn_ tokens', async () => {
    const fakeToken = 'tkn_fake_datakit_hk_commercial_001'
    const fetchDataKit = vi.fn<typeof fetch>(async (url) => {
      expect(String(url)).toBe('https://vault.svc.plus/v1/kv/data/observability/datakit/hk-commercial')
      return new Response(
        JSON.stringify({
          data: {
            data: {
              DATAWAY_TOKEN: fakeToken,
              DATAWAY_URL: `https://cn6-openway.guance.com?token=${fakeToken}`,
              OTEL_EXPORTER_OTLP_ENDPOINT: 'https://cn6-openway.guance.com/v1/write/tracing',
              OTEL_EXPORTER_OTLP_HEADERS: `X-Token=${fakeToken},To-Headless=true`,
              OTEL_TOKEN: fakeToken,
            },
          },
        }),
        { status: 200 },
      )
    })

    const cfg = await fetchObservabilityConfigFromVault({
      vaultUrl: 'https://vault.svc.plus',
      vaultToken: 'hvs.token-1234',
      fetchFn: fetchDataKit,
    })

    expect(cfg.logicalPath).toBe('kv/observability/datakit/hk-commercial')
    expect(cfg.region).toBe('cn6')
    expect(cfg.otlpEndpoint).toBe('https://cn6-openway.guance.com/v1/write/tracing')
    expect(cfg.datawayUrl).toBe('https://cn6-openway.guance.com')
    expect(redactSecrets(`url=https://cn6-openway.guance.com?token=${fakeToken} X-Token=${fakeToken}`)).not.toContain(fakeToken)
  })

  it('includes Vault host and cause code in network failure diagnostics without leaking token', async () => {
    const fakeVaultToken = 'hvs.secret-vault-token-999'
    const fetchNetworkErr = vi.fn<typeof fetch>(async () => {
      throw Object.assign(new TypeError('fetch failed'), {
        cause: { code: 'ECONNREFUSED' },
      })
    })

    await expect(
      fetchObservabilityConfigFromVault({
        vaultUrl: 'http://127.0.0.1:8200',
        vaultToken: fakeVaultToken,
        fetchFn: fetchNetworkErr,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      const vaultErr = err as { code?: string; statusCode?: number; message?: string }
      expect(vaultErr.code).toBe('vault_request_failed')
      expect(vaultErr.statusCode).toBe(502)
      expect(vaultErr.message).toContain('127.0.0.1:8200')
      expect(vaultErr.message).toContain('ECONNREFUSED')
      expect(vaultErr.message).not.toContain(fakeVaultToken)
      return true
    })
  })
})
