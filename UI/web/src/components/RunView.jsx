import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react'
import Markdown from 'react-markdown'
import { decorateEdges, decorateNodes, withInput } from '../lib/view.js'
import { edgeTypes, nodeTypes } from './nodes.jsx'
import { cx, Icon } from './ui.jsx'

const emptyRun = () => ({ agents: {}, subs: {} })

function FlowPane({ nodes, edges, run }) {
  const { fitView } = useReactFlow()
  const view = useMemo(
    () => withInput(decorateNodes(nodes, edges, { run }), decorateEdges(nodes, edges, run), run),
    [nodes, edges, run],
  )
  const viewNodes = view.nodes
  const viewEdges = view.edges
  useEffect(() => { setTimeout(() => fitView({ padding: 0.06, maxZoom: 1 }), 60) }, [fitView, nodes])
  return (
    <ReactFlow nodes={viewNodes} edges={viewEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
      minZoom={0.3} maxZoom={1.4} proOptions={{ hideAttribution: true }}>
      <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#d6d3d1" />
    </ReactFlow>
  )
}

function Step({ step }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={cx('step', step.status)}>
      <button className="step-row" onClick={() => setOpen(!open)} disabled={step.status === 'running'}>
        <span className={cx('dot', step.status === 'running' && 'live', step.status === 'done' && 'done')}>
          {step.status === 'done' && <Icon name="check" size={9} />}
        </span>
        <span className="step-name">{step.name}</span>
        {step.iteration > 1 && <span className="count">×{step.iteration}</span>}
        {step.route && <span className="chip route">{step.route}{step.limitReached ? ' · limit' : ''}</span>}
        <span className="step-time">{step.status === 'running' ? 'running…' : `${step.seconds}s`}</span>
      </button>
      {step.subs.map((s, i) => (
        <div key={i} className={cx('sub-call', s.status)}><Icon name="sub" size={11} /> {s.name}
          <span>{s.status === 'running' ? 'checking…' : s.response.slice(0, 90)}</span></div>
      ))}
      {open && <pre className="step-out">{step.output}</pre>}
    </div>
  )
}

const NO_TASK = /^\W*no[_ ]?task\W*$/i

function Answers({ finals, outputs, done }) {
  const shown = finals.filter((f) => !NO_TASK.test(f.text.trim()))
  if (done && !shown.length) return <p className="muted">No agent had a task for this message.</p>
  const skipped = finals.length - shown.length
  return (
    <>
      {shown.map((f) => (
        <div key={f.id} className="answer">
          {outputs > 1 && <div className="answer-from">{f.name}</div>}
          <Markdown>{f.text}</Markdown>
        </div>
      ))}
      {done && skipped > 0 && <p className="muted small">{skipped} agent{skipped > 1 ? 's' : ''} had nothing to do.</p>}
    </>
  )
}

function Reply({ msg }) {
  const [showSteps, setShowSteps] = useState(true)
  useEffect(() => { if (msg.status !== 'running') setShowSteps(false) }, [msg.status])
  const total = msg.steps.reduce((t, s) => t + (s.seconds || 0), 0).toFixed(0)
  return (
    <div className="reply">
      {msg.steps.length > 0 && (
        <div className="steps">
          {msg.status !== 'running' && (
            <button className="steps-toggle" onClick={() => setShowSteps(!showSteps)}>
              <Icon name="chevron" size={12} /> {msg.steps.length} step{msg.steps.length > 1 ? 's' : ''} · {total}s
            </button>
          )}
          {showSteps && msg.steps.map((s) => <Step key={s.key} step={s} />)}
        </div>
      )}
      {msg.status === 'running' && !msg.steps.length && <p className="muted">Starting…</p>}
      {msg.finals && <Answers finals={msg.finals} outputs={msg.outputs} done={msg.status === 'done'} />}
      {msg.status === 'running' && msg.finals && <p className="muted small">Waiting for the other agents…</p>}
      {msg.error && <p className="note warn error-box">{msg.error}</p>}
      {msg.status === 'stopped' && <p className="muted">Stopped.</p>}
    </div>
  )
}

export default function RunView({ nodes, edges, config, flowName, onBack }) {
  const [run, setRun] = useState(emptyRun)
  const [messages, setMessages] = useState([])
  const [text, setText] = useState('')
  const [running, setRunning] = useState(false)
  const ws = useRef(null)
  const scroller = useRef(null)
  const names = useMemo(() => Object.fromEntries(nodes.filter((n) => n.type !== 'mcp').map((n) => [n.data.cid, n.data.name])), [nodes])
  const entry = config.flow.entry
  const outputIds = useMemo(() => [].concat(config.flow.output || []), [config])

  useEffect(() => () => ws.current?.close(), [])
  useEffect(() => { scroller.current?.scrollTo({ top: 1e9, behavior: 'smooth' }) }, [messages])

  const patchReply = (fn) => setMessages((ms) => ms.map((m, i) => (i === ms.length - 1 ? fn(m) : m)))

  const handle = useCallback((e) => {
    switch (e.type) {
      case 'agent_start':
        setRun((r) => ({ ...r, agents: { ...r.agents, [e.id]: { status: 'running', count: e.iteration } } }))
        patchReply((m) => ({ ...m, steps: [...m.steps, { key: `${e.id}#${e.iteration}`, id: e.id, name: names[e.id] || e.id,
          iteration: e.iteration, status: 'running', subs: [], output: '' }] }))
        break
      case 'agent_done':
        setRun((r) => ({ ...r, agents: { ...r.agents, [e.id]: { status: 'done', count: e.iteration } } }))
        patchReply((m) => ({ ...m, steps: m.steps.map((s) => s.key === `${e.id}#${e.iteration}`
          ? { ...s, status: 'done', output: e.output, seconds: e.seconds, route: e.route, limitReached: e.limit_reached } : s) }))
        // Show an output agent's answer as soon as it finishes; 'done' later replaces the list in config order.
        if (outputIds.includes(e.id)) {
          patchReply((m) => ({ ...m, outputs: outputIds.length,
            finals: [...(m.finals || []), { id: e.id, name: names[e.id] || e.id, text: e.output }] }))
        }
        break
      case 'sub_start':
        setRun((r) => ({ ...r, subs: { ...r.subs, [e.id]: { status: 'running', count: (r.subs[e.id]?.count || 0) + 1 } } }))
        patchReply((m) => ({ ...m, steps: m.steps.map((s) => s.id === e.master && s.status === 'running'
          ? { ...s, subs: [...s.subs, { name: names[e.id] || e.id, id: e.id, status: 'running', response: '' }] } : s) }))
        break
      case 'sub_done':
        setRun((r) => ({ ...r, subs: { ...r.subs, [e.id]: { ...r.subs[e.id], status: 'done' } } }))
        patchReply((m) => ({ ...m, steps: m.steps.map((s) => s.id === e.master
          ? { ...s, subs: s.subs.map((c) => (c.id === e.id && c.status === 'running' ? { ...c, status: 'done', response: e.text } : c)) } : s) }))
        break
      case 'done': {
        const finals = Object.entries(e.finals || { x: e.final }).map(([id, text]) => ({ id, name: names[id] || id, text }))
        patchReply((m) => ({ ...m, status: 'done', finals, outputs: outputIds.length })); setRunning(false); break
      }
      case 'error':
        setRun((r) => ({ ...r, agents: Object.fromEntries(Object.entries(r.agents).map(([k, v]) => [k, v.status === 'running' ? { ...v, status: 'failed' } : v])) }))
        patchReply((m) => ({ ...m, status: 'error', error: e.message })); setRunning(false); break
      case 'stopped':
        setRun((r) => ({ agents: Object.fromEntries(Object.entries(r.agents).map(([k, v]) => [k, v.status === 'running' ? { ...v, status: 'done' } : v])), subs: r.subs }))
        patchReply((m) => ({ ...m, status: 'stopped' })); setRunning(false); break
    }
  }, [names, outputIds])

  const send = () => {
    const input = text.trim()
    if (!input || running) return
    setText('')
    setRun(emptyRun())
    setMessages((ms) => [...ms, { role: 'user', text: input }, { role: 'reply', status: 'running', steps: [] }])
    setRunning(true)
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/run`)
    ws.current = socket
    socket.onopen = () => socket.send(JSON.stringify({ type: 'run', config, input }))
    socket.onmessage = (m) => handle(JSON.parse(m.data))
    socket.onerror = () => handle({ type: 'error', message: 'Could not reach the Flow Studio server.' })
  }
  const stop = () => ws.current?.send(JSON.stringify({ type: 'stop' }))

  const active = Object.entries(run.agents).filter(([, v]) => v.status === 'running').map(([k, v]) => ({ name: names[k], n: v.count }))
  const failed = Object.values(run.agents).some((v) => v.status === 'failed')

  return (
    <section className="run">
      <div className="card pane flow-pane">
        <header className="pane-head">
          <button className="ghost-btn" onClick={onBack} disabled={running} title={running ? 'Stop the run first' : 'Back to the builder'}>
            <Icon name="back" size={14} />Edit
          </button>
          <span className="pane-title">{flowName || 'Untitled flow'}</span>
          <span className={cx('state', running && 'live', failed && 'bad')}>
            {failed ? 'Failed' : running ? (active.length ? `${active.map((a) => a.name).join(', ')}` : 'Starting') : messages.length ? 'Finished' : 'Idle'}
          </span>
        </header>
        <div className="pane-body">
          <ReactFlowProvider><FlowPane nodes={nodes} edges={edges} run={run} /></ReactFlowProvider>
        </div>
      </div>

      <div className="card pane chat-pane">
        <header className="pane-head">
          <span className="pane-title">Chat</span>
          <div className="spacer" />
          <button className="ghost-btn" disabled={running || !messages.length} onClick={() => { setMessages([]); setRun(emptyRun()) }}>New chat</button>
        </header>
        <div className="messages" ref={scroller}>
          {!messages.length && (
            <div className="empty center">
              <h3>Ask your flow</h3>
              <p>Each message runs the whole flow once, starting at {names[entry] || 'the first agent'}. Watch it work on the left.</p>
            </div>
          )}
          {messages.map((m, i) => m.role === 'user'
            ? <div key={i} className="bubble user">{m.text}</div>
            : <Reply key={i} msg={m} />)}
        </div>
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send() }}>
          <textarea rows={1} placeholder={running ? 'Waiting for all agents to finish…' : 'Message the flow…'} value={text} disabled={running}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
          {running
            ? <button type="button" className="send stop" onClick={stop} title="Stop"><Icon name="stop" size={14} /></button>
            : <button className="send" disabled={!text.trim()} title="Send"><Icon name="send" size={16} /></button>}
        </form>
      </div>
    </section>
  )
}
