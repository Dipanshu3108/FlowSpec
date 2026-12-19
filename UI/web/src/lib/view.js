// Adds derived, display-only data to nodes and edges (never saved to the config).
export function decorateNodes(nodes, edges, { issues = {}, run = null } = {}) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const attach = edges.filter((e) => e.type === 'attach')
  const flow = edges.filter((e) => e.type === 'flow')
  return nodes.map((n) => {
    const from = (type) =>
      attach.filter((e) => e.target === n.id && byId.get(e.source)?.type === type).map((e) => byId.get(e.source))
    const subNodes = from('sub')
    const extra = {
      mcps: from('mcp').map((m) => m.data.name),
      subs: subNodes.map((s) => s.data.name),
      routed: flow.some((e) => e.source === n.id && e.data?.when),
      issue: issues[n.id] || null,
    }
    if (run && n.type !== 'mcp') {
      const own = (n.type === 'sub' ? run.subs : run.agents)[n.data.cid]
      extra.run = { status: own?.status || 'idle', count: own?.count || 0,
        subs: subNodes.filter((s) => run.subs[s.data.cid]?.status === 'running').map((s) => s.data.name) }
    }
    return { ...n, data: { ...n.data, ...extra } }
  })
}

// Display-only "Chat Input" node: wired to every agent that has no incoming link (those are the entry agents).
export function withInput(nodes, edges, run = null) {
  const hasIn = new Set(edges.filter((e) => e.type === 'flow').map((e) => e.target))
  const entries = nodes.filter((n) => n.type === 'agent' && !hasIn.has(n.id))
  if (!entries.length) return { nodes, edges }
  const x = Math.min(...entries.map((n) => n.position.x)) - 250
  const y = entries.reduce((t, n) => t + n.position.y, 0) / entries.length + 28
  const started = run && Object.keys(run.agents).length > 0
  const input = {
    id: '__input', type: 'chatinput', position: { x, y }, width: 168, height: 58, measured: { width: 168, height: 58 },
    handles: [{ id: 'out', type: 'source', position: 'right', x: 164, y: 24.5, width: 9, height: 9 }], draggable: false, selectable: false, deletable: false, focusable: false,
    data: { count: entries.length, run: run ? { status: started ? 'done' : 'idle' } : undefined },
  }
  const links = entries.map((n) => {
    const st = run?.agents[n.data.cid]
    const color = st?.status === 'running' ? '#4f46e5' : st?.count > 0 ? '#57534e' : '#a8a29e'
    return {
      id: `__in-${n.id}`, type: 'flow', source: '__input', sourceHandle: 'out', target: n.id, targetHandle: 'in',
      selectable: false, focusable: false, deletable: false,
      data: { active: st?.status === 'running', traveled: st?.count > 0 },
      markerEnd: { type: 'arrowclosed', width: 14, height: 14, color },
    }
  })
  return { nodes: [input, ...nodes], edges: [...links, ...edges] }
}

const ARROW = (color) => ({ type: 'arrowclosed', width: 14, height: 14, color })

export function decorateEdges(nodes, edges, run) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  return edges.map((e) => {
    if (e.type !== 'flow') return e
    let data = e.data
    if (run) {
      const s = run.agents[byId.get(e.source)?.data.cid]
      const t = run.agents[byId.get(e.target)?.data.cid]
      data = { ...data, active: s?.count > 0 && t?.status === 'running', traveled: s?.count > 0 && t?.count > 0 }
    }
    const color = data?.active ? '#4f46e5' : data?.traveled ? '#57534e' : '#a8a29e'
    return { ...e, data, markerEnd: ARROW(color) }
  })
}
