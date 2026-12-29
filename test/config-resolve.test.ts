import { describe, expect, it } from 'vitest'
import { tryResolveConnection, resolveConnection } from '../src/config-resolve'
import { ConnectionManager } from '../src/connection'
import type { Config } from '../src/config'

describe('resolveConnection', () => {
  it('config 提供时直接用 config', () => {
    expect(resolveConnection({ baseUrl: 'http://a', apiKey: 'k1' }, {})).toEqual({
      baseUrl: 'http://a',
      apiKey: 'k1'
    })
  })

  it('config 缺失时回退到环境变量（密钥可完全不入配置文件）', () => {
    expect(
      resolveConnection({}, { N8N_BASE_URL: 'http://env', N8N_API_KEY: 'envkey' })
    ).toEqual({ baseUrl: 'http://env', apiKey: 'envkey' })
  })

  it('config 优先于环境变量', () => {
    expect(
      resolveConnection({ baseUrl: 'http://cfg', apiKey: 'cfgk' }, {
        N8N_BASE_URL: 'http://env',
        N8N_API_KEY: 'envkey'
      })
    ).toEqual({ baseUrl: 'http://cfg', apiKey: 'cfgk' })
  })

  it('启用沙箱且无 baseUrl 时用沙箱端点', () => {
    expect(
      resolveConnection({ apiKey: 'k', sandbox: { enabled: true, hostPort: 5679 } }, {})
    ).toEqual({ baseUrl: 'http://127.0.0.1:5679', apiKey: 'k' })
  })

  it('baseUrl 缺失时响亮报错', () => {
    expect(() => resolveConnection({ apiKey: 'k' }, {})).toThrow(/baseUrl/)
  })

  it('apiKey 缺失时响亮报错（即使 baseUrl 有）', () => {
    expect(() => resolveConnection({ baseUrl: 'http://a' }, {})).toThrow(/apiKey/)
  })

  it('忽略空白字符串', () => {
    expect(
      resolveConnection({ baseUrl: '  ', apiKey: '  ' }, { N8N_BASE_URL: 'http://e', N8N_API_KEY: 'ek' })
    ).toEqual({ baseUrl: 'http://e', apiKey: 'ek' })
  })

  it('不从环境变量借密钥来配 config 地址（避免跨实例错配）', () => {
    expect(
      tryResolveConnection({ baseUrl: 'http://cfg' }, { N8N_BASE_URL: 'http://env', N8N_API_KEY: 'envkey' })
    ).toBeUndefined()
    expect(() =>
      resolveConnection({ baseUrl: 'http://cfg' }, { N8N_BASE_URL: 'http://env', N8N_API_KEY: 'envkey' })
    ).toThrow(/apiKey/)
  })

  it('不从 config 借密钥来配环境变量地址', () => {
    expect(
      tryResolveConnection({ apiKey: 'cfgkey' }, { N8N_BASE_URL: 'http://env' })
    ).toBeUndefined()
    expect(() =>
      resolveConnection({ apiKey: 'cfgkey' }, { N8N_BASE_URL: 'http://env' })
    ).toThrow(/apiKey/)
  })

  it('config/env 的 baseUrl 必须是合法 http(s) 地址，否则视为未配置或明确报错', () => {
    expect(tryResolveConnection({ baseUrl: 'ftp://cfg', apiKey: 'k' }, {})).toBeUndefined()
    expect(() => resolveConnection({ baseUrl: 'ftp://cfg', apiKey: 'k' }, {})).toThrow(/http/)

    expect(
      tryResolveConnection({}, { N8N_BASE_URL: 'not a url', N8N_API_KEY: 'k' })
    ).toBeUndefined()
    expect(() =>
      resolveConnection({}, { N8N_BASE_URL: 'not a url', N8N_API_KEY: 'k' })
    ).toThrow(/无效/)

    // 合法地址去掉结尾斜杠
    expect(resolveConnection({ baseUrl: 'https://n8n.test/', apiKey: 'k' }, {})).toEqual({
      baseUrl: 'https://n8n.test',
      apiKey: 'k'
    })
  })
})

describe('ConnectionManager：来源与成对解析', () => {
  const base: Config = {
    allowedWebhookPaths: [],
    timeoutMs: 1000,
    useTestWebhook: false,
    persistState: false,
    sandbox: {
      enabled: false,
      image: '',
      containerName: '',
      hostPort: 5679,
      containerPort: 5678,
      dataVolume: '',
      timezone: ''
    }
  }

  it('config 地址缺密钥时不会被环境变量密钥「补上」', () => {
    const manager = new ConnectionManager(
      { ...base, baseUrl: 'http://cfg' },
      { N8N_BASE_URL: 'http://env', N8N_API_KEY: 'envkey' }
    )
    expect(manager.resolve()).toBeUndefined()
    expect(manager.status()).toMatchObject({ configured: false, baseUrl: null, source: null })
  })

  it('完全来自环境变量时来源如实报告为 env', () => {
    const manager = new ConnectionManager(base, {
      N8N_BASE_URL: 'http://env',
      N8N_API_KEY: 'envkey'
    })
    expect(manager.resolve()).toEqual({ baseUrl: 'http://env', apiKey: 'envkey' })
    expect(manager.status()).toMatchObject({ configured: true, baseUrl: 'http://env', source: 'env' })
  })
})
