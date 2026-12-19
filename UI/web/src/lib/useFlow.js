import { useCallback, useState } from 'react'
import { applyEdgeChanges, applyNodeChanges } from '@xyflow/react'
import { defaultSettings, newAgent, newMcp, slug, uid, uniqueSlug } from './model.js'

export function useFlow() {
  const [nodes, setNodes] = useState([])
  const [edges, setEdges] = useState([])
  const [settings, setSettings] = useState(defaultSettings())
  const [name, setName] = useState('')

  const onNodesChange = useCallback((c) => setNodes((ns) => applyNodeChanges(c, ns)), [])
  const onEdgesChange = useCallback((c) => setEdges((es) => applyEdgeChanges(c, es)), [])

  const takenIds = (ns, skip) =>
    new Set(ns.filter((n) => n.type !== 'mcp' && n.id !== skip).map((n) => n.data.cid))

  const addNode = useCallback((kind, position, preset) => {
    setNodes((ns) => {
      const node = kind === 'mcp'
        ? newMcp(new Set(ns.filter((n) => n.type === 'mcp').map((n) => n.data.name)), position, preset)
        : newAgent(takenIds(ns), position, kind)
      return [...ns.map((n) => ({ ...n, selected: false })), { ...node, selected: true }]
    })
    setEdges((es) => es.map((e) => ({ ...e, selected: false })))
  }, [])

  const patchNode = useCallback((id, patch) => {
    setNodes((ns) => {
      const node = ns.find((n) => n.id === id)
      if (!node) return ns
      let data = { ...node.data, ...patch }
      let rename = null
      if (node.type !== 'mcp') {
        if ('name' in patch && node.data.cidAuto) {
          data.cid = uniqueSlug(patch.name, takenIds(ns, id))
        }
        if ('cid' in patch) {
          const next = slug(patch.cid)
          data.cid = takenIds(ns, id).has(next) ? node.data.cid : next
          data.cidAuto = false
        }
        if (data.cid !== node.data.cid) rename = [node.data.cid, data.cid]
      }
      return ns.map((n) => {
        if (n.id === id) return { ...n, data }
        if (rename && n.type === 'agent' && n.data.input) {
          return { ...n, data: { ...n.data, input: n.data.input.split(`{${rename[0]}.output}`).join(`{${rename[1]}.output}`) } }
        }
        return n
      })
    })
  }, [])

  const patchEdge = useCallback((id, patch) => {
    setEdges((es) => es.map((e) => (e.id === id ? { ...e, data: { ...e.data, ...patch } } : e)))
  }, [])

  const removeNode = useCallback((id) => {
    setNodes((ns) => ns.filter((n) => n.id !== id))
    setEdges((es) => es.filter((e) => e.source !== id && e.target !== id))
  }, [])
  const removeEdge = useCallback((id) => setEdges((es) => es.filter((e) => e.id !== id)), [])

  const isValidConnection = useCallback((c) => {
    const s = nodes.find((n) => n.id === c.source)
    const t = nodes.find((n) => n.id === c.target)
    if (!s || !t || s.id === t.id) return false
    if (c.sourceHandle === 'out' && c.targetHandle === 'in') {
      return s.type === 'agent' && t.type === 'agent' &&
        !edges.some((e) => e.type === 'flow' && e.source === s.id && e.target === t.id && !e.data?.when)
    }
    if (c.targetHandle === 'res') {
      const dup = edges.some((e) => e.type === 'attach' && e.source === s.id && e.target === t.id)
      if (dup) return false
      return (s.type === 'mcp' && (t.type === 'agent' || t.type === 'sub')) || (s.type === 'sub' && t.type === 'agent')
    }
    return false
  }, [nodes, edges])

  const onConnect = useCallback((c) => {
    if (!isValidConnection(c)) return
    const src = nodes.find((n) => n.id === c.source)
    const isFlow = c.targetHandle === 'in'
    setEdges((es) => {
      const keep = src.type === 'sub' ? es.filter((e) => !(e.type === 'attach' && e.source === src.id)) : es
      return [...keep.map((e) => ({ ...e, selected: false })), {
        id: uid(), type: isFlow ? 'flow' : 'attach', source: c.source, sourceHandle: c.sourceHandle,
        target: c.target, targetHandle: c.targetHandle,
        ...(isFlow ? { data: { when: '', maxVisits: '', onLimit: '' } } : {}),
        selected: isFlow,
      }]
    })
  }, [nodes, isValidConnection])

  const load = useCallback((parsed) => {
    setNodes(parsed.nodes); setEdges(parsed.edges); setSettings(parsed.settings); setName(parsed.name)
  }, [])

  return {
    nodes, edges, settings, name, setSettings, setName, setNodes, setEdges,
    onNodesChange, onEdgesChange, addNode, patchNode, patchEdge, removeNode, removeEdge,
    isValidConnection, onConnect, load,
  }
}
