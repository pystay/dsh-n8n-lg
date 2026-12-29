/**
 * WorkflowEditor 单测：验证「安全、可验证、可回滚」的四条承诺。
 *  - 幂等：同一步骤重试不会重复写入
 *  - 串行：并发调用不会互相覆盖（丢更新）
 *  - 全通道合并：ai_languageModel 等非 main 连线不被浅覆盖
 *  - 可回滚：快照能恢复
 */
import { describe, expect, it, vi } from 'vitest'
import type { ClientProvider } from '../src/connection'
import type { N8nClient } from '../src/n8n/client'
import { N8nApiError } from '../src/n8n/client'
import { WorkflowEditor, mergeConnections, validateWorkflow } from '../src/n8n/editor'

interface StoredWorkflow {
  id: string
  name: string
  nodes: Array<Record<string, unknown>>
  connections: Record<string, unknown>
  settings: Record<string, unknown>
}

/** 内存版假客户端：记录写入并按串行顺序返回最新状态。 */
function makeProvider(initial: StoredWorkflow, opts: { delayMs?: number } = {}) {
  const state: StoredWorkflow = JSON.parse(JSON.stringify(initial))
  const writes: Array<Record<string, unknown>> = []
  let inFlight = 0
  let maxInFlight = 0

  const client = {
    async getWorkflow() {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs))
      const copy = JSON.parse(JSON.stringify(state)) as StoredWorkflow
      inFlight -= 1
      return copy
    },
    async updateWorkflow(_id: string, body: Record<string, unknown>) {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs))
      writes.push(JSON.parse(JSON.stringify(body)))
      state.name = body.name as string
      state.nodes = body.nodes as Array<Record<string, unknown>>
      state.connections = body.connections as Record<string, unknown>
      state.settings = (body.settings ?? {}) as Record<string, unknown>
      inFlight -= 1
      return { ...state }
    }
  } as unknown as N8nClient

  const provider: ClientProvider = { client: () => client }
  return { provider, writes, state, stats: () => ({ maxInFlight }) }
}

function node(id: string, name: string, extra: Record<string, unknown> = {}) {
  return { id, name, type: 'n8n-nodes-base.code', typeVersion: 2, position: [0, 0], parameters: {}, ...extra }
}

describe('validateWorkflow', () => {
  it('干净的工作流没有 error', () => {
    const issues = validateWorkflow([node('n1', 'A')], {})
    expect(issues.filter((i) => i.level === 'error')).toEqual([])
  })

  it('捕获缺失字段、重复 id/name 与重复 webhook 路径', () => {
    const issues = validateWorkflow(
      [
        { id: 'n1', name: 'A' },
        { id: 'n1', name: 'A', type: 'n8n-nodes-base.code', typeVersion: 2, position: [0, 0] },
        {
          id: 'w1',
          name: 'Hook1',
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          position: [0, 0],
          parameters: { path: 'same' }
        },
        {
          id: 'w2',
          name: 'Hook2',
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          position: [0, 0],
          parameters: { path: 'same' }
        }
      ],
      {}
    )
    const messages = issues.map((i) => i.message).join(' | ')
    expect(messages).toContain('缺少 type')
    expect(messages).toContain('节点 id 重复')
    expect(messages).toContain('节点 name 重复')
    expect(messages).toContain('Webhook 路径重复')
  })

  it('knownTypes 能拦下不存在的节点类型（AI 编造类型）', () => {
    const issues = validateWorkflow([node('n1', 'A', { type: 'n8n-nodes-base.notReal' })], {}, {
      knownTypes: ['n8n-nodes-base.code']
    })
    expect(issues.some((i) => i.level === 'error' && i.message.includes('不支持该节点类型'))).toBe(true)
  })

  it('连线指向不存在的节点是 error（实测 n8n 会以 400 unknown_connection_target 拒绝）', () => {
    const issues = validateWorkflow([node('n1', 'A')], {
      A: { main: [[{ node: 'Ghost', type: 'main', index: 0 }]] }
    })
    const hit = issues.find((i) => i.message.includes('指向不存在的节点'))
    expect(hit?.level).toBe('error')
  })

  it('连线源节点不存在同样是 error', () => {
    const issues = validateWorkflow([node('n1', 'A')], {
      Nope: { main: [[{ node: 'A', type: 'main', index: 0 }]] }
    })
    const hit = issues.find((i) => i.message.includes('连线源节点不存在'))
    expect(hit?.level).toBe('error')
  })
})

describe('mergeConnections', () => {
  it('保留非 main 通道的已有连线（回归：此前会被浅覆盖）', () => {
    const merged = mergeConnections(
      { Model: { ai_languageModel: [[{ node: 'OldAgent', type: 'ai_languageModel', index: 0 }]] } },
      { Model: { ai_languageModel: [[{ node: 'NewAgent', type: 'ai_languageModel', index: 0 }]] } }
    )
    const links = (merged.Model as Record<string, Array<Array<{ node: string }>>>).ai_languageModel![0]!
    expect(links.map((l) => l.node)).toEqual(['OldAgent', 'NewAgent'])
  })

  it('按 (node,type,index) 去重', () => {
    const merged = mergeConnections(
      { A: { main: [[{ node: 'B', type: 'main', index: 0 }]] } },
      { A: { main: [[{ node: 'B', type: 'main', index: 0 }]] } }
    )
    expect((merged.A as Record<string, unknown[][]>).main![0]).toHaveLength(1)
  })

  it('不同通道互不干扰', () => {
    const merged = mergeConnections(
      { A: { main: [[{ node: 'B', type: 'main', index: 0 }]] } },
      { A: { ai_tool: [[{ node: 'T', type: 'ai_tool', index: 0 }]] } }
    )
    expect(Object.keys(merged.A as Record<string, unknown>).sort()).toEqual(['ai_tool', 'main'])
  })
})

describe('WorkflowEditor.addNodes', () => {
  it('跳过已存在的节点（按 id / name 去重）', async () => {
    const { provider, writes } = makeProvider({
      id: 'wf',
      name: 'wf',
      nodes: [node('n1', 'A')],
      connections: {},
      settings: {}
    })
    const editor = new WorkflowEditor(provider)
    const result = await editor.addNodes({ workflowId: 'wf', nodes: [node('n1', 'A')] })
    expect(result.added).toBe(0)
    expect(result.skipped).toEqual(['A'])
    expect(writes).toHaveLength(0)
  })

  it('同一步骤重复调用是幂等的（stepId）', async () => {
    const { provider, writes } = makeProvider({
      id: 'wf',
      name: 'wf',
      nodes: [],
      connections: {},
      settings: {}
    })
    const editor = new WorkflowEditor(provider)
    const first = await editor.addNodes({ workflowId: 'wf', nodes: [node('n1', 'A')], stepId: 'step-1' })
    const second = await editor.addNodes({ workflowId: 'wf', nodes: [node('n1', 'A')], stepId: 'step-1' })
    expect(first.added).toBe(1)
    expect(second.added).toBe(0)
    expect(writes).toHaveLength(1)
  })

  it('并发写入串行化，不丢更新（回归：此前后写覆盖先写）', async () => {
    const { provider, writes, state, stats } = makeProvider(
      { id: 'wf', name: 'wf', nodes: [], connections: {}, settings: {} },
      { delayMs: 5 }
    )
    const editor = new WorkflowEditor(provider)
    await Promise.all([
      editor.addNodes({ workflowId: 'wf', nodes: [node('a', 'A')] }),
      editor.addNodes({ workflowId: 'wf', nodes: [node('b', 'B')] })
    ])
    expect(writes).toHaveLength(2)
    expect(state.nodes.map((n) => n.id).sort()).toEqual(['a', 'b'])
    expect(stats().maxInFlight).toBe(1)
  })

  it('校验失败时不写入，并把问题返回给调用方', async () => {
    const { provider, writes } = makeProvider({
      id: 'wf',
      name: 'wf',
      nodes: [node('n1', 'A')],
      connections: {},
      settings: {}
    })
    const editor = new WorkflowEditor(provider)
    const result = await editor.addNodes({ workflowId: 'wf', nodes: [node('n1', 'Dup')] })
    // n1 已存在 → 被跳过；这里再构造一个真正的错误：未知类型
    const bad = await editor.addNodes({
      workflowId: 'wf',
      nodes: [node('n2', 'B', { type: 'n8n-nodes-base.nope' })],
      knownTypes: ['n8n-nodes-base.code']
    })
    expect(result.added).toBe(0)
    expect(bad.ok).toBe(false)
    expect(bad.verified).toBe(false)
    expect(writes).toHaveLength(0)
  })

  it('写入后读回验证，并留下可回滚的快照 id', async () => {
    const { provider } = makeProvider({
      id: 'wf-verify',
      name: 'wf',
      nodes: [],
      connections: {},
      settings: {}
    })
    const editor = new WorkflowEditor(provider)
    const result = await editor.addNodes({ workflowId: 'wf-verify', nodes: [node('n1', 'A')] })
    expect(result.ok).toBe(true)
    expect(result.verified).toBe(true)
    expect(result.nodeCount).toBe(1)
    expect(result.snapshotId).toBeTruthy()
    expect(editor.listSnapshots('wf-verify').length).toBeGreaterThan(0)
  })

  it('n8n 侧拒绝写入时返回结构化失败而不是抛异常', async () => {
    const provider: ClientProvider = {
      client: () =>
        ({
          getWorkflow: async () => ({ name: 'x', nodes: [], connections: {}, settings: {} }),
          updateWorkflow: async () => {
            throw new Error('n8n API 400 on /api/v1/workflows/x: {"message":"Workflow structure is invalid"}')
          }
        }) as unknown as N8nClient
    }
    const editor = new WorkflowEditor(provider)
    const result = await editor.addNodes({ workflowId: 'wf-reject', nodes: [node('n1', 'A')] })
    expect(result.ok).toBe(false)
    expect(result.verified).toBe(false)
    expect(result.error).toContain('n8n 拒绝了这次写入')
    expect(result.error).toContain('Workflow structure is invalid')
  })

  it('没有新节点时不写入、不留快照（重复调用完全无副作用）', async () => {
    const { provider, writes } = makeProvider({
      id: 'wf-noop',
      name: 'wf',
      nodes: [node('n1', 'A')],
      connections: {},
      settings: {}
    })
    const editor = new WorkflowEditor(provider)
    const result = await editor.addNodes({ workflowId: 'wf-noop', nodes: [node('n1', 'A')] })
    expect(result.ok).toBe(true)
    expect(result.added).toBe(0)
    expect(result.snapshotId).toBeUndefined()
    expect(writes).toHaveLength(0)
    expect(editor.listSnapshots('wf-noop')).toHaveLength(0)
  })

  it('读回验证失败时不记 stepId，修正后重试仍会真正写入（回归）', async () => {
    const state: StoredWorkflow = {
      id: 'wf-verify-retry',
      name: 'wf',
      nodes: [],
      connections: {},
      settings: {}
    }
    let updates = 0
    const client = {
      async getWorkflow() {
        return JSON.parse(JSON.stringify(state)) as StoredWorkflow
      },
      async updateWorkflow(_id: string, body: Record<string, unknown>) {
        updates += 1
        // 第一次写入模拟「n8n 接受了请求但读回看不到新节点」→ verify 失败
        if (updates > 1) {
          state.name = body.name as string
          state.nodes = body.nodes as Array<Record<string, unknown>>
          state.connections = body.connections as Record<string, unknown>
          state.settings = (body.settings ?? {}) as Record<string, unknown>
        }
        return { ...state }
      }
    } as unknown as N8nClient
    const editor = new WorkflowEditor({ client: () => client })

    const first = await editor.addNodes({
      workflowId: 'wf-verify-retry',
      nodes: [node('n1', 'A')],
      stepId: 's1'
    })
    expect(first.ok).toBe(false)
    expect(first.verified).toBe(false)
    expect(updates).toBe(1)

    const second = await editor.addNodes({
      workflowId: 'wf-verify-retry',
      nodes: [node('n1', 'A')],
      stepId: 's1'
    })
    expect(updates).toBe(2)
    expect(second.added).toBe(1)
    expect(second.ok).toBe(true)
    expect(second.verified).toBe(true)
  })
})

describe('WorkflowEditor.restore（一步撤销）', () => {
  it('恢复快照会写回旧节点集合', async () => {
    const { provider, state } = makeProvider({
      id: 'wf-restore',
      name: 'wf',
      nodes: [node('n1', 'A')],
      connections: {},
      settings: {}
    })
    const editor = new WorkflowEditor(provider)
    await editor.addNodes({ workflowId: 'wf-restore', nodes: [node('n2', 'B')] })
    expect(state.nodes).toHaveLength(2)

    const restored = await editor.restore('wf-restore')
    expect(restored.ok).toBe(true)
    expect(state.nodes.map((n) => n.id)).toEqual(['n1'])
  })

  it('没有快照时给出可读错误', async () => {
    const { provider } = makeProvider({ id: 'wf-none', name: 'wf', nodes: [], connections: {}, settings: {} })
    const editor = new WorkflowEditor(provider)
    await expect(editor.restore('wf-none')).rejects.toThrow(/找不到可恢复的快照/)
  })

  it('工作流已被删除时，按快照重建（recreated: true，id 会变）', async () => {
    const { provider } = makeProvider({
      id: 'wf-gone',
      name: '已删除的流程',
      nodes: [node('n1', 'A'), node('n2', 'B')],
      connections: { A: { main: [[{ node: 'B', type: 'main', index: 0 }]] } },
      settings: { executionOrder: 'v1' }
    })
    const editor = new WorkflowEditor(provider)
    await editor.capture('wf-gone', '删除前留一份')

    // 模拟删除：getWorkflow 一律 404；createWorkflow 返回新 id
    const created: Array<Record<string, unknown>> = []
    const client = provider.client() as unknown as Record<string, unknown>
    client.getWorkflow = async () => {
      throw new N8nApiError(404, '/api/v1/workflows/wf-gone', '{"message":"Not Found"}')
    }
    client.createWorkflow = async (body: Record<string, unknown>) => {
      created.push(body)
      return { id: 'wf-rebuilt', ...body }
    }

    const restored = await editor.restore('wf-gone')
    expect(restored.ok).toBe(true)
    expect(restored.recreated).toBe(true)
    expect(restored.workflowId).toBe('wf-rebuilt')
    expect(restored.nodeCount).toBe(2)
    // 重建用的是快照里的完整内容
    expect(created[0]?.name).toBe('已删除的流程')
    expect((created[0]?.nodes as unknown[]).length).toBe(2)
    expect(created[0]?.settings).toEqual({ executionOrder: 'v1' })
  })

  it('工作流仍在时走 update，不会重建', async () => {
    const { provider, writes } = makeProvider({
      id: 'wf-alive',
      name: 'wf',
      nodes: [node('n1', 'A')],
      connections: {},
      settings: {}
    })
    const editor = new WorkflowEditor(provider)
    await editor.capture('wf-alive', 's1')

    const restored = await editor.restore('wf-alive')
    expect(restored.recreated).toBeUndefined()
    expect(writes.length).toBeGreaterThan(0)
  })

  it('blockReason 在 restore 时也生效（暂停期间不写入，恢复后放行）', async () => {
    const { provider, state, writes } = makeProvider({
      id: 'wf-restore-block',
      name: 'wf',
      nodes: [node('n1', 'A')],
      connections: {},
      settings: {}
    })
    let reason: string | undefined = '搭建会话处于暂停状态'
    const editor = new WorkflowEditor(provider, { blockReason: () => reason })
    await editor.capture('wf-restore-block', '暂停前的快照')
    state.nodes.push(node('n2', 'B'))
    writes.length = 0

    const blocked = await editor.restore('wf-restore-block')
    expect(blocked.ok).toBe(false)
    expect(blocked.blocked).toBe(true)
    expect(blocked.error).toContain('暂停')
    expect(writes).toHaveLength(0)
    expect(state.nodes.map((n) => n.id)).toEqual(['n1', 'n2'])

    reason = undefined
    const restored = await editor.restore('wf-restore-block')
    expect(restored.ok).toBe(true)
    expect(state.nodes.map((n) => n.id)).toEqual(['n1'])
  })
})

describe('WorkflowEditor.updateWorkflow', () => {
  it('补全 n8n 要求的必填字段（name/nodes/connections/settings）', async () => {
    const { provider, writes } = makeProvider({
      id: 'wf-upd',
      name: 'orig',
      nodes: [node('n1', 'A')],
      connections: { A: { main: [] } },
      settings: { executionOrder: 'v1' }
    })
    const editor = new WorkflowEditor(provider)
    await editor.updateWorkflow('wf-upd', { name: 'renamed' })
    expect(Object.keys(writes[0] ?? {}).sort()).toEqual(['connections', 'name', 'nodes', 'settings'])
    expect(writes[0]?.name).toBe('renamed')
    expect(writes[0]?.nodes).toHaveLength(1)
  })

  it('默认以草稿方式保存（不自动重新发布）', async () => {
    const update = vi.fn(async () => ({}))
    const provider: ClientProvider = {
      client: () =>
        ({
          getWorkflow: async () => ({ name: 'x', nodes: [], connections: {}, settings: {} }),
          updateWorkflow: update
        }) as unknown as N8nClient
    }
    const editor = new WorkflowEditor(provider)
    await editor.updateWorkflow('wf-draft', { name: 'y' })
    expect(update).toHaveBeenCalledWith('wf-draft', expect.anything(), { publishIfActive: false })
  })

  it('nodes 不是数组时拒绝更新，不会清空工作流（回归）', async () => {
    const { provider, state, writes } = makeProvider({
      id: 'wf-bad-nodes',
      name: 'wf',
      nodes: [node('n1', 'A')],
      connections: {},
      settings: {}
    })
    const editor = new WorkflowEditor(provider)
    const result = await editor.updateWorkflow('wf-bad-nodes', { nodes: { id: 'n2' } })
    expect(result.ok).toBe(false)
    expect(result.verified).toBe(false)
    expect(result.error).toContain('nodes 必须是数组')
    expect(result.issues.some((i) => i.level === 'error' && i.message.includes('nodes 必须是数组'))).toBe(true)
    expect(writes).toHaveLength(0)
    expect(state.nodes.map((n) => n.id)).toEqual(['n1'])
  })
})
