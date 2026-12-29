/**
 * 连接信息解析（纯函数，便于测试）。
 *
 * 密钥卫生：n8n 的 API Key 可以从**环境变量**读取，这样它可以完全不落配置文件、
 * 更不会被误提交到 Git。地址与密钥**按来源成对解析**：
 *  1. config.baseUrl → 只用 config.apiKey
 *  2. env.N8N_BASE_URL → 只用 env.N8N_API_KEY
 *  3. 沙箱端点（若启用）→ config.apiKey，其次 env.N8N_API_KEY
 *
 * 绝不允许把 A 来源的地址配上 B 来源的密钥（例如 config.baseUrl + env.N8N_API_KEY）；
 * 地址来源缺少对应密钥时视为「未配置」，而不是跨来源回退。
 */
export interface ResolvableConnection {
  baseUrl?: string
  apiKey?: string
  sandbox?: { enabled?: boolean; hostPort?: number }
}

export interface ResolvedConnection {
  baseUrl: string
  apiKey: string
}

interface ConnectionCandidate {
  baseUrl?: string
  apiKey?: string
  source?: 'config' | 'env' | 'sandbox'
  /** 来源里给了地址但不是合法的 http(s) URL（用于给出明确错误）。 */
  invalidBaseUrl?: string
}

/** 只接受 http/https 地址，并去掉结尾斜杠。 */
function parseHttpBaseUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    return raw.replace(/\/+$/, '')
  } catch {
    return undefined
  }
}

/** 先选定地址来源，再从**同一来源**取密钥。 */
function resolveCandidate(
  config: ResolvableConnection,
  env: Record<string, string | undefined>
): ConnectionCandidate {
  const configBaseRaw = firstNonEmpty(config.baseUrl)
  if (configBaseRaw) {
    const baseUrl = parseHttpBaseUrl(configBaseRaw)
    return {
      baseUrl,
      invalidBaseUrl: baseUrl ? undefined : configBaseRaw,
      apiKey: firstNonEmpty(config.apiKey),
      source: 'config'
    }
  }
  const envBaseRaw = firstNonEmpty(env.N8N_BASE_URL)
  if (envBaseRaw) {
    const baseUrl = parseHttpBaseUrl(envBaseRaw)
    return {
      baseUrl,
      invalidBaseUrl: baseUrl ? undefined : envBaseRaw,
      apiKey: firstNonEmpty(env.N8N_API_KEY),
      source: 'env'
    }
  }
  if (config.sandbox?.enabled) {
    const endpoint = sandboxEndpoint(config)
    return {
      baseUrl: endpoint ? parseHttpBaseUrl(endpoint) : undefined,
      // 走到这里说明没有显式地址；沙箱端点是插件自己生成的，用哪边的密钥都不会配错实例。
      apiKey: firstNonEmpty(config.apiKey, env.N8N_API_KEY),
      source: 'sandbox'
    }
  }
  return {}
}

/**
 * 宽松解析：任一项缺失时返回 `undefined`（用于「是否已配置」判断与 HUD 状态展示）。
 */
export function tryResolveConnection(
  config: ResolvableConnection,
  env: Record<string, string | undefined> = process.env
): ResolvedConnection | undefined {
  const candidate = resolveCandidate(config, env)
  if (!candidate.baseUrl || !candidate.apiKey) return undefined
  return { baseUrl: candidate.baseUrl, apiKey: candidate.apiKey }
}

/**
 * 严格解析：缺失时**响亮报错**（DSH 约定：配置错误要在加载时失败）。
 * 仅在明确需要连接、且希望失败可见的场合使用。
 */
export function resolveConnection(
  config: ResolvableConnection,
  env: Record<string, string | undefined> = process.env
): ResolvedConnection {
  const candidate = resolveCandidate(config, env)
  if (candidate.invalidBaseUrl !== undefined) {
    throw new Error(
      `n8n baseUrl 无效（必须是 http:// 或 https:// 开头的合法 URL）：${candidate.invalidBaseUrl}`
    )
  }
  if (!candidate.baseUrl) {
    throw new Error('n8n baseUrl 未配置：请设置 config.baseUrl 或环境变量 N8N_BASE_URL')
  }
  if (!candidate.apiKey) {
    const hint =
      candidate.source === 'config'
        ? '请设置 config.apiKey'
        : candidate.source === 'env'
          ? '已使用环境变量 N8N_BASE_URL，请同时设置环境变量 N8N_API_KEY'
          : '请设置 config.apiKey 或环境变量 N8N_API_KEY'
    throw new Error(`n8n apiKey 未配置：${hint}（不会跨来源混用密钥）`)
  }
  return { baseUrl: candidate.baseUrl, apiKey: candidate.apiKey }
}

/** 若启用沙箱且未显式给 baseUrl，则用沙箱端点。 */
function sandboxEndpoint(config: ResolvableConnection): string | undefined {
  if (config.sandbox?.enabled) return `http://127.0.0.1:${config.sandbox.hostPort ?? 5679}`
  return undefined
}

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const v of values) {
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  return undefined
}
