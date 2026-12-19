import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider, useReactFlow } from '@xyflow/react'
import { decorateEdges, decorateNodes, withInput } from '../lib/view.js'
import { NODE_W } from '../lib/model.js'
import { edgeTypes, nodeTypes } from './nodes.jsx'
import Palette from './Palette.jsx'
import Inspector from './Inspector.jsx'
import { cx, Icon } from './ui.jsx'
import BuilderChat from './BuilderChat.jsx'

function Canvas({ flow, presets, slots, issuesByNode, fitKey }) {
  const { screenToFlowPosition, fitView } = useReactFlow()
  const wrap = useRef(null)
  const { nodes, edges } = flow

  useEffect(() => {
    const t = setTimeout(() => fitView({ padding: 0.25, maxZoom: 1, duration: 300 }), 50)
    return () => clearTimeout(t)
  }, [fitKey, fitView])

  const view = useMemo(() => {
    const withIn = withInput(decorateNodes(nodes, edges, { issues: issuesByNode }), decorateEdges(nodes, edges, null))
    return withIn
  }, [nodes, edges, issuesByNode])
  const viewNodes = view.nodes
  const viewEdges = view.edges

  const add = useCallback((payload, at) => {
    const rect = wrap.current.getBoundingClientRect()
    const p = at || { x: rect.left + rect.width / 2 + 40, y: rect.top + rect.height / 2 + 20 }
    const jitter = at ? 0 : (nodes.length % 5) * 24
    const pos = screenToFlowPosition({ x: p.x + jitter, y: p.y + jitter })
    flow.addNode(payload.kind, at ? { x: pos.x - NODE_W / 2, y: pos.y - 24 } : pos, payload.preset)
  }, [flow, nodes.length, screenToFlowPosition])

  const selection = useMemo(() => {
    const n = nodes.filter((x) => x.selected)
    const e = edges.filter((x) => x.selected)
    if (n.length === 1 && !e.length) return { kind: 'node', item: n[0] }
    if (e.length === 1 && !n.length) return { kind: 'edge', item: e[0] }
    return null
  }, [nodes, edges])

  return (
    <>
      <Palette presets={presets} onAdd={(p) => add(p)} />
      <div className="canvas" ref={wrap}
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move' }}
        onDrop={(e) => {
          e.preventDefault()
          const raw = e.dataTransfer.getData('application/x-flow')
          if (raw) add(JSON.parse(raw), { x: e.clientX, y: e.clientY })
        }}>
        <ReactFlow
          nodes={viewNodes} edges={viewEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onNodesChange={flow.onNodesChange} onEdgesChange={flow.onEdgesChange}
          onConnect={flow.onConnect} isValidConnection={flow.isValidConnection}
          deleteKeyCode={['Backspace', 'Delete']} minZoom={0.3} maxZoom={1.6}
          proOptions={{ hideAttribution: true }}
          connectionLineStyle={{ stroke: '#4f46e5', strokeWidth: 1.5 }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#d6d3d1" />
          <Controls showInteractive={false} position="bottom-right" />
        </ReactFlow>
        {!nodes.length && (
          <div className="empty">
            <h3>Start building</h3>
            <p>Drag an agent from the left onto the canvas, then drag from its right edge to another agent to connect them.</p>
          </div>
        )}
      </div>
      <Inspector selection={selection} nodes={nodes} edges={edges} slots={slots} api={flow} />
    </>
  )
}

export default function Builder({ flow, presets, slots, validation, issuesByNode, fitKey, onRun, onOpen, onSave, onTidy, onSettings, onNew, saved, chat }) {
  const [showIssues, setShowIssues] = useState(false)
  const { ok, issues, checking } = validation
  const empty = !flow.nodes.length
  return (
    <section className="card build">
      <ReactFlowProvider>
        <Canvas flow={flow} presets={presets} slots={slots} issuesByNode={issuesByNode} fitKey={fitKey} />
      </ReactFlowProvider>

      <BuilderChat {...chat} hasFlow={!empty} />

      <header className="topbar">
        <input className="flow-name" placeholder="Untitled flow" value={flow.name}
          onChange={(e) => flow.setName(e.target.value)} />
        <div className="seg">
          <button onClick={onNew} title="New flow"><Icon name="plus" size={15} /></button>
          <button onClick={onOpen} title="Open or import"><Icon name="folder" size={15} /></button>
          <button onClick={onSave} title="Save to UI/flows"><Icon name="save" size={15} />{saved ? <em>Saved</em> : null}</button>
          <button onClick={onTidy} title="Auto-arrange" disabled={empty}><Icon name="grid" size={15} /></button>
          <button onClick={onSettings} title="Flow settings"><Icon name="gear" size={15} /></button>
        </div>
        <div className="spacer" />
        <div className="pill-wrap">
          <button className={cx('pill', empty ? 'idle' : ok ? 'ok' : 'bad')} onClick={() => setShowIssues((v) => !v)}
            disabled={empty || ok}>
            {empty ? 'Empty' : checking ? 'Checking…' : ok ? <><Icon name="check" size={13} />Valid</> : `${issues.length} issue${issues.length === 1 ? '' : 's'}`}
          </button>
          {showIssues && !ok && (
            <div className="issues" onMouseLeave={() => setShowIssues(false)}>
              {issues.map((i, k) => <p key={k}>{i.message}</p>)}
            </div>
          )}
        </div>
        <button className="run-btn" disabled={empty || !ok} onClick={onRun} title={ok ? 'Execute the flow' : 'Fix the issues first'}>
          <Icon name="play" size={13} />Run
        </button>
      </header>
    </section>
  )
}
