import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from './lib/api.js'
import { fromConfig, tidy, toConfig } from './lib/model.js'
import { useFlow } from './lib/useFlow.js'
import Builder from './components/Builder.jsx'
import RunView from './components/RunView.jsx'
import { OpenDialog, SettingsDialog } from './components/Dialogs.jsx'

export default function App() {
  const flow = useFlow()
  const [view, setView] = useState('build')
  const [slots, setSlots] = useState([])
  const [presets, setPresets] = useState([])
  const [dialog, setDialog] = useState(null)
  const [fitKey, setFitKey] = useState(0)
  const [saved, setSaved] = useState(false)
  const [snapshot, setSnapshot] = useState(null)
  const [aiOpen, setAiOpen] = useState(false)
  const [aiMsgs, setAiMsgs] = useState([])
  const [aiBusy, setAiBusy] = useState(false)
  const [aiSlot, setAiSlot] = useState('')
  const [undoStack, setUndoStack] = useState([])
  const [server, setServer] = useState({ ok: true, errors: [], missing_env: [], checking: false })

  useEffect(() => {
    api.env().then((r) => { setSlots(r.slots); setAiSlot((cur) => cur || (r.slots.find((x) => x.complete) || r.slots[0])?.slot || '') }).catch(() => {})
    api.presets().then((r) => setPresets(r.presets)).catch(() => {})
  }, [])

  const built = useMemo(
    () => toConfig(flow.nodes, flow.edges, flow.settings, flow.name),
    [flow.nodes, flow.edges, flow.settings, flow.name],
  )
  // Positions and selection should not trigger re-validation; only the flow itself should.
  const checkKey = useMemo(() => JSON.stringify({ ...built.config, ui: undefined }), [built])

  useEffect(() => {
    if (!flow.nodes.length) return
    setServer((s) => ({ ...s, checking: true }))
    const t = setTimeout(() => {
      api.validate(built.config)
        .then((r) => setServer({ ...r, checking: false }))
        .catch((e) => setServer({ ok: false, errors: [{ message: e.message }], missing_env: [], checking: false }))
    }, 350)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkKey])

  useEffect(() => setSaved(false), [checkKey, flow.name])

  const validation = useMemo(() => {
    const byCid = new Map(flow.nodes.filter((n) => n.type !== 'mcp').map((n) => [n.data.cid, n.id]))
    const issues = [
      ...built.issues.map((i) => ({ message: i.message, nodeId: i.nodeId })),
      ...server.errors.map((e) => ({ message: e.message, nodeId: byCid.get(e.node) })),
      ...(server.missing_env.length ? [{ message: `Missing environment variables: ${server.missing_env.join(', ')}. Add them to .env and restart the server.` }] : []),
    ]
    return { ok: !issues.length && server.ok, issues, checking: server.checking }
  }, [built, server, flow.nodes])

  const issuesByNode = useMemo(() => {
    const out = {}
    validation.issues.forEach((i) => { if (i.nodeId) out[i.nodeId] = out[i.nodeId] ? `${out[i.nodeId]}\n${i.message}` : i.message })
    return out
  }, [validation])

  const load = useCallback((parsed) => { flow.load(parsed); setFitKey((k) => k + 1) }, [flow.load])
  const askBuilder = async (text) => {
    const history = aiMsgs.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.text }))
    setAiMsgs((m) => [...m, { role: 'user', text }])
    setAiBusy(true)
    try {
      const { ui, ...current } = built.config
      const r = await api.build({ message: text, history, slot: aiSlot, config: flow.nodes.length ? current : null })
      const parsed = fromConfig(r.config)
      parsed.name = flow.name
      setUndoStack((u) => [...u, { nodes: flow.nodes, edges: flow.edges, settings: flow.settings, name: flow.name }])
      load(parsed)
      setAiMsgs((m) => [...m, { role: 'assistant', text: r.summary || 'Done.', mcps: r.mcps, attempts: r.attempts }])
    } catch (e) {
      setAiMsgs((m) => [...m, { role: 'assistant', text: e.message, error: true }])
    } finally {
      setAiBusy(false)
    }
  }
  const undoBuilder = () => {
    const prev = undoStack[undoStack.length - 1]
    if (!prev) return
    setUndoStack((u) => u.slice(0, -1))
    load(prev)
    setAiMsgs((m) => [...m, { role: 'assistant', text: 'Reverted to the flow before the last change.' }])
  }
  const run = () => {
    setSnapshot({ nodes: flow.nodes.map((n) => ({ ...n, selected: false })), edges: flow.edges, config: built.config })
    setView('run')
  }
  const save = async () => {
    const name = flow.name.trim()
    if (!name) return alert('Give the flow a name first.')
    try { await api.saveFlow(name, built.config); setSaved(true) } catch (e) { alert(e.message) }
  }
  const newFlow = () => {
    if (flow.nodes.length && !confirm('Discard the current canvas?')) return
    load({ nodes: [], edges: [], settings: { maxSteps: 25, model: flow.settings.model }, name: '' })
    setServer({ ok: true, errors: [], missing_env: [], checking: false })
  }

  return (
    <main className="app">
      {view === 'build' ? (
        <Builder flow={flow} presets={presets} slots={slots} validation={validation} issuesByNode={issuesByNode}
          fitKey={fitKey} saved={saved} chat={{ open: aiOpen, setOpen: setAiOpen, msgs: aiMsgs, busy: aiBusy, slots, slot: aiSlot, setSlot: setAiSlot, canUndo: undoStack.length > 0, onSend: askBuilder, onUndo: undoBuilder }} onRun={run} onSave={save} onNew={newFlow}
          onOpen={() => setDialog('open')} onSettings={() => setDialog('settings')}
          onTidy={() => load(tidy({ nodes: flow.nodes, edges: flow.edges, settings: flow.settings, name: flow.name }))} />
      ) : (
        <RunView nodes={snapshot.nodes} edges={snapshot.edges} config={snapshot.config} flowName={flow.name}
          onBack={() => setView('build')} />
      )}
      {dialog === 'open' && (
        <OpenDialog onClose={() => setDialog(null)}
          onOpen={async (n) => { const p = fromConfig(await api.getFlow(n)); p.name ||= n; load(p) }}
          onImport={async (n) => { const p = fromConfig(await api.sample(n)); p.name ||= n.replace(/\.json$/, ''); load(p) }} />
      )}
      {dialog === 'settings' && (
        <SettingsDialog settings={flow.settings} setSettings={flow.setSettings} slots={slots} onClose={() => setDialog(null)} />
      )}
    </main>
  )
}
