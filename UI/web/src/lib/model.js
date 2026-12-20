// The translation layer: canvas (React Flow nodes + edges) <-> the JSON config libs/ runs.

export const NODE_W = 232
export const ROUTE_NOTE = (labels) =>
  `Your reply must always end with one final line, with nothing after it, that is exactly ${labels
    .map((l) => `ROUTE: ${l}`)
    .join(' or ')}.`

let counter = 0
export const uid = () => `n${Date.now().toString(36)}${(counter++).toString(36)}`

export const slug = (text) =>
  (text || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'agent'

export function uniqueSlug(base, taken) {
  let id = slug(base)
  let n = 2
  while (taken.has(id)) id = `${slug(base)}_${n++}`
  return id
}

export const defaultModel = () => ({ mode: 'default', slot: '', model: '', base: '', key: '', effort: '' })
export const defaultSettings = () => ({ maxSteps: 25, model: { ...defaultModel(), mode: 'none' } })

export const newAgent = (taken, position, kind = 'agent') => {
  const name = kind === 'sub' ? 'Sub-agent' : 'Agent'
  return {
    id: uid(),
    type: kind,
    position,
    data: {
      cid: uniqueSlug(name, taken),
      cidAuto: true,
      name,
      description: '',
      instruction: '',
      input: null, // null = derived from connections
      model: defaultModel(),
      extra: {},
    },
  }
}

export const newMcp = (taken, position, preset) => ({
  id: uid(),
  type: 'mcp',
  position,
  data: {
    name: uniqueSlug(preset?.name || 'mcp', taken),
    url: preset?.url || 'http://127.0.0.1:3001/servers/<name>/mcp',
    headers: {},
  },
})

// ---------- model <-> config ----------

const SLOT = /^\$\{MODEL_([A-Z0-9]+)_(NAME|BASE|API)\}$/

export function modelToCfg(m) {
  if (!m || m.mode === 'default' || m.mode === 'none') return undefined
  const out =
    m.mode === 'slot'
      ? {
          model: `\${MODEL_${m.slot}_NAME}`,
          api_base_url: `\${MODEL_${m.slot}_BASE}`,
          api_key: `\${MODEL_${m.slot}_API}`,
        }
      : { model: m.model, api_base_url: m.base, api_key: m.key }
  if (m.effort) out.reasoning_effort = m.effort
  return out
}

export function cfgToModel(c, fallbackMode = 'default') {
  if (!c) return { ...defaultModel(), mode: fallbackMode }
  const parts = [c.model, c.api_base_url, c.api_key].map((v) => SLOT.exec(v || ''))
  const effort = c.reasoning_effort || ''
  if (parts.every(Boolean) && new Set(parts.map((p) => p[1])).size === 1 &&
      parts[0][2] === 'NAME' && parts[1][2] === 'BASE' && parts[2][2] === 'API') {
    return { ...defaultModel(), mode: 'slot', slot: parts[0][1], effort }
  }
  return { ...defaultModel(), mode: 'custom', model: c.model || '', base: c.api_base_url || '', key: c.api_key || '', effort }
}

export const autoInput = (node, flowEdges, byId) => {
  const sources = flowEdges
    .filter((e) => e.target === node.id)
    .map((e) => byId.get(e.source))
    .filter(Boolean)
  if (!sources.length) return '{user_input}'
  if (sources.length === 1) return `{${sources[0].data.cid}.output}`
  return sources.map((s) => `${s.data.name}:\n{${s.data.cid}.output}`).join('\n\n')
}

export function toConfig(nodes, edges, settings, flowName) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const agents = nodes.filter((n) => n.type === 'agent')
  const subs = nodes.filter((n) => n.type === 'sub')
  const mcps = nodes.filter((n) => n.type === 'mcp')
  const flowEdges = edges.filter((e) => e.type === 'flow')
  const attach = edges.filter((e) => e.type === 'attach')
  const issues = []

  const resources = {}
  for (const m of mcps) {
    if (resources[m.data.name]) issues.push({ message: `Two MCP servers are both named '${m.data.name}'`, nodeId: m.id })
    resources[m.data.name] = { url: m.data.url, headers: m.data.headers || {} }
  }

  const mcpOf = (ownerId) =>
    attach.filter((e) => e.target === ownerId && byId.get(e.source)?.type === 'mcp')
      .map((e) => byId.get(e.source).data.name)

  const base = (n) => {
    const d = n.data
    const out = { id: d.cid, name: d.name }
    if (d.description) out.description = d.description
    out.instruction = d.instruction
    const model = modelToCfg(d.model)
    if (model) out.model = model
    const mcp = mcpOf(n.id)
    if (mcp.length) out.mcp = mcp
    if (d.extra?.tools) out.tools = d.extra.tools
    if (d.extra?.skills) out.skills = d.extra.skills
    return out
  }

  const agentCfgs = agents.map((n) => {
    const out = base(n)
    out.input = n.data.input ?? autoInput(n, flowEdges, byId)
    const outgoing = flowEdges.filter((e) => e.source === n.id)
    const labels = outgoing.map((e) => e.data?.when).filter(Boolean)
    if (labels.length) {
      out.routes = labels
      if (!/ROUTE:/.test(out.instruction)) {
        out.instruction = `${out.instruction}${out.instruction ? '\n\n' : ''}${ROUTE_NOTE(labels)}`
      }
    }
    const owned = attach
      .filter((e) => e.target === n.id && byId.get(e.source)?.type === 'sub')
      .map((e) => base(byId.get(e.source)))
    if (owned.length) out.sub_agents = owned
    return out
  })
  for (const s of subs) {
    if (!attach.some((e) => e.source === s.id)) {
      issues.push({ message: `${s.data.name} is not attached to an agent`, nodeId: s.id })
    }
  }

  const edgeCfgs = flowEdges.map((e) => {
    const out = { from: byId.get(e.source).data.cid, to: byId.get(e.target).data.cid }
    if (e.data?.when) out.when = e.data.when
    if (e.data?.maxVisits) {
      out.max_visits = Number(e.data.maxVisits)
      const limit = byId.get(e.data.onLimit)
      if (limit) out.on_limit = limit.data.cid
    }
    return out
  })

  const hasIn = new Set(flowEdges.map((e) => e.target))
  const hasOut = new Set(flowEdges.map((e) => e.source))
  const entries = agents.filter((n) => !hasIn.has(n.id))
  const sinks = agents.filter((n) => !hasOut.has(n.id))
  const flow = { max_steps: Number(settings.maxSteps) || 25 }
  // Every agent with no incoming link receives the chat input; every agent with no outgoing link is a result.
  if (entries.length) flow.entry = entries.length === 1 ? entries[0].data.cid : entries.map((n) => n.data.cid)
  if (sinks.length) flow.output = sinks.length === 1 ? sinks[0].data.cid : sinks.map((n) => n.data.cid)

  const config = {}
  if (mcps.length) config.resources = resources
  const dm = modelToCfg(settings.model)
  if (dm) config.defaults = { model: dm }
  config.flow = flow
  config.agents = agentCfgs
  config.edges = edgeCfgs
  config.ui = {
    name: flowName,
    positions: Object.fromEntries(
      nodes.map((n) => [`${n.type}:${n.type === 'mcp' ? n.data.name : n.data.cid}`, n.position]),
    ),
  }
  return { config, issues }
}

// ---------- config -> canvas ----------

export function fromConfig(cfg) {
  const positions = cfg.ui?.positions || {}
  const agents = cfg.agents || []
  const cfgEdges = cfg.edges || []
  const nodes = []
  const edges = []
  const rf = {} // 'type:id' -> rf id
  const mk = (key) => (rf[key] = uid())

  const dataOf = (a, kind) => ({
    cid: a.id,
    cidAuto: false,
    name: a.name,
    description: a.description || '',
    instruction: a.instruction || '',
    input: kind === 'agent' ? a.input ?? '{user_input}' : undefined,
    model: cfgToModel(a.model),
    extra: { ...(a.tools && { tools: a.tools }), ...(a.skills && { skills: a.skills }) },
  })

  // layout: columns by longest forward path, rows stacked
  const ids = agents.map((a) => a.id)
  const out = Object.fromEntries(ids.map((i) => [i, []]))
  const inc = Object.fromEntries(ids.map((i) => [i, 0]))
  cfgEdges.forEach((e) => { if (out[e.from] && e.to in inc) { out[e.from].push(e.to); inc[e.to]++ } })
  const entries = [].concat(cfg.flow?.entry || ids.filter((i) => inc[i] === 0))
  const state = {}
  const post = []
  const back = new Set()
  const dfs = (v) => {
    state[v] = 1
    for (const w of out[v]) {
      if (state[w] === 1) back.add(`${v}>${w}`)
      else if (!state[w]) dfs(w)
    }
    state[v] = 2
    post.push(v)
  }
  entries.forEach((e) => { if (e in out && !state[e]) dfs(e) })
  ids.forEach((i) => { if (!state[i]) dfs(i) })
  const level = Object.fromEntries(ids.map((i) => [i, 0]))
  for (const v of post.slice().reverse()) {
    for (const w of out[v]) if (!back.has(`${v}>${w}`)) level[w] = Math.max(level[w], level[v] + 1)
  }

  const subsOf = (a) => a.sub_agents || []
  const attachCount = (a) => new Set([...(a.mcp || []), ...subsOf(a).flatMap((s) => [s.id, ...(s.mcp || [])])]).size
  const colX = (l) => l * 312
  const columns = {}
  agents.forEach((a) => (columns[level[a.id]] ||= []).push(a))
  const placed = {}
  const colHeights = Object.values(columns).map((col) => col.reduce((h, a) => h + (a.sub_agents?.length || a.mcp?.length ? 150 : 120) + attachCount(a) * 90 + 30, 0))
  const maxH = Math.max(0, ...colHeights)
  Object.entries(columns).forEach(([l, col]) => {
    let y = (maxH - col.reduce((h, a) => h + (a.sub_agents?.length || a.mcp?.length ? 150 : 120) + attachCount(a) * 90 + 30, 0)) / 2
    col.forEach((a) => {
      placed[a.id] = { x: colX(+l), y }
      y += (a.sub_agents?.length || a.mcp?.length ? 150 : 120) + attachCount(a) * 90 + 30
    })
  })

  const addMcp = (name, pos, ownerRf) => {
    if (!cfg.resources?.[name]) return pos
    const key = `mcp:${name}`
    if (!rf[key]) {
      mk(key)
      nodes.push({
        id: rf[key], type: 'mcp',
        position: positions[key] || pos,
        data: { name, url: cfg.resources[name].url, headers: cfg.resources[name].headers || {} },
      })
      pos = { x: pos.x, y: pos.y + 90 }
    }
    if (ownerRf) edges.push({ id: uid(), type: 'attach', source: rf[key], sourceHandle: 'out', target: ownerRf, targetHandle: 'res' })
    return pos
  }

  agents.forEach((a) => {
    const key = `agent:${a.id}`
    mk(key)
    const at = placed[a.id]
    nodes.push({ id: rf[key], type: 'agent', position: positions[key] || at, data: dataOf(a, 'agent') })
    let cursor = { x: at.x, y: at.y + 150 }
    subsOf(a).forEach((s) => {
      const sk = `sub:${s.id}`
      mk(sk)
      nodes.push({ id: rf[sk], type: 'sub', position: positions[sk] || cursor, data: dataOf(s, 'sub') })
      edges.push({ id: uid(), type: 'attach', source: rf[sk], sourceHandle: 'out', target: rf[key], targetHandle: 'res' })
      cursor = { x: cursor.x, y: cursor.y + 90 }
      ;(s.mcp || []).forEach((m) => { cursor = addMcp(m, cursor, rf[sk]) })
    })
    ;(a.mcp || []).forEach((m) => { cursor = addMcp(m, cursor, rf[key]) })
  })
  // resources nobody uses still show up
  Object.keys(cfg.resources || {}).forEach((name, i) => {
    if (!rf[`mcp:${name}`]) addMcp(name, { x: -320, y: i * 90 }, null)
  })

  cfgEdges.forEach((e) => {
    if (!rf[`agent:${e.from}`] || !rf[`agent:${e.to}`]) return
    edges.push({
      id: uid(), type: 'flow',
      source: rf[`agent:${e.from}`], sourceHandle: 'out',
      target: rf[`agent:${e.to}`], targetHandle: 'in',
      data: { when: e.when || '', maxVisits: e.max_visits || '', onLimit: e.on_limit ? rf[`agent:${e.on_limit}`] : '' },
    })
  })

  const settings = {
    maxSteps: cfg.flow?.max_steps || 25,
    model: cfgToModel(cfg.defaults?.model, 'none'),
  }
  // imported inputs equal to what we would derive stay "auto"
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const flowEdges = edges.filter((e) => e.type === 'flow')
  nodes.filter((n) => n.type === 'agent').forEach((n) => {
    if (n.data.input === autoInput(n, flowEdges, byId)) n.data.input = null
  })
  return { nodes, edges, settings, name: cfg.ui?.name || '' }
}

export function tidy(cfgLike) {
  const { config } = toConfig(cfgLike.nodes, cfgLike.edges, cfgLike.settings, cfgLike.name)
  delete config.ui.positions
  return fromConfig(config)
}
