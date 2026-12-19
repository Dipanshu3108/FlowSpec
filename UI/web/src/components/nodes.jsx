import { BaseEdge, EdgeLabelRenderer, getBezierPath, Handle, Position } from '@xyflow/react'
import { cx, Icon, modelLabel } from './ui.jsx'

function Status({ run }) {
  if (!run || run.status === 'idle') return <span className="dot" />
  if (run.status === 'running') return <span className="dot live" />
  return <span className="dot done"><Icon name="check" size={9} /></span>
}

function Count({ run }) {
  return run?.count > 1 ? <span className="count">×{run.count}</span> : null
}

export function AgentNode({ data, selected }) {
  const { run, issue, mcps = [], subs = [], routed } = data
  const model = modelLabel(data.model)
  return (
    <div className={cx('node agent', selected && 'sel', run?.status, issue && 'bad')} title={issue || undefined}>
      <Handle id="in" type="target" position={Position.Left} />
      <div className="node-head">
        <Status run={run} />
        <span className="node-name">{data.name || 'Untitled'}</span>
        <Count run={run} />
        {routed && <span className="node-tag" title="Routes to different agents"><Icon name="loop" size={11} /></span>}
      </div>
      {data.description && <div className="node-desc">{data.description}</div>}
      <div className="node-meta">
        {model && <span className="chip">{model}</span>}
        {subs.map((s) => <span key={s} className={cx('chip sub', run?.subs?.includes(s) && 'live')}>{s}</span>)}
        {mcps.map((m) => <span key={m} className="chip mcp">{m}</span>)}
        {!model && !subs.length && !mcps.length && <span className="chip ghost">default model</span>}
      </div>
      <Handle id="out" type="source" position={Position.Right} />
      <Handle id="res" type="target" position={Position.Bottom} />
    </div>
  )
}

export function SubNode({ data, selected }) {
  const { run, issue, mcps = [] } = data
  const model = modelLabel(data.model)
  return (
    <div className={cx('node sub', selected && 'sel', run?.status, issue && 'bad')} title={issue || undefined}>
      <Handle id="out" type="source" position={Position.Top} />
      <div className="node-head">
        <Icon name="sub" size={13} />
        <span className="node-name">{data.name || 'Untitled'}</span>
        <span className="node-tag text">sub-agent</span>
      </div>
      <div className="node-meta">
        {model && <span className="chip">{model}</span>}
        {mcps.map((m) => <span key={m} className="chip mcp">{m}</span>)}
        {!model && !mcps.length && <span className="chip ghost">default model</span>}
      </div>
      <Handle id="res" type="target" position={Position.Bottom} />
    </div>
  )
}

export function McpNode({ data, selected }) {
  return (
    <div className={cx('node mcp', selected && 'sel', data.issue && 'bad')} title={data.issue || undefined}>
      <Handle id="out" type="source" position={Position.Top} />
      <div className="node-head">
        <Icon name="plug" size={13} />
        <span className="node-name">{data.name}</span>
        <span className="node-tag text">MCP</span>
      </div>
      <div className="node-desc mono">{data.url.replace(/^https?:\/\//, '')}</div>
    </div>
  )
}

export function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd }) {
  const back = sourceX > targetX - 20
  let path, lx, ly
  if (back) {
    const drop = 120 + Math.min(80, Math.abs(sourceX - targetX) / 6)
    path = `M ${sourceX} ${sourceY} C ${sourceX + 110} ${sourceY + drop}, ${targetX - 110} ${targetY + drop}, ${targetX} ${targetY}`
    lx = (sourceX + targetX) / 2
    ly = Math.max(sourceY, targetY) + drop * 0.75
  } else {
    ;[path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  }
  const label = [data?.when, data?.maxVisits ? `max ${data.maxVisits}` : ''].filter(Boolean).join(' · ')
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd}
        className={cx('flow-edge', selected && 'sel', data?.active && 'active', data?.traveled && 'traveled')} />
      <BaseEdge id={`${id}-hit`} path={path} className="edge-hit" />
      {label && (
        <EdgeLabelRenderer>
          <div className={cx('edge-label', selected && 'sel')}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}>
            {data?.maxVisits ? <Icon name="loop" size={10} /> : null}{label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

export function AttachEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected }) {
  const [path] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
  return <BaseEdge id={id} path={path} className={cx('attach-edge', selected && 'sel')} />
}

export function InputNode({ data }) {
  return (
    <div className={cx('node chat-input', data.run?.status)}>
      <div className="node-head">
        <Icon name="send" size={13} />
        <span className="node-name">Chat input</span>
      </div>
      <div className="node-desc">{data.count} {data.count === 1 ? 'agent' : 'agents'} receive it</div>
      <Handle id="out" type="source" position={Position.Right} />
    </div>
  )
}

export const nodeTypes = { agent: AgentNode, sub: SubNode, mcp: McpNode, chatinput: InputNode }
export const edgeTypes = { flow: FlowEdge, attach: AttachEdge }
