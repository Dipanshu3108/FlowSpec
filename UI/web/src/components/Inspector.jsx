import { autoInput, ROUTE_NOTE } from '../lib/model.js'
import { Field, Icon } from './ui.jsx'

const EFFORTS = ['', 'none', 'minimal', 'low', 'medium', 'high']

export function ModelPicker({ value, onChange, slots, defaultLabel }) {
  const set = (patch) => onChange({ ...value, ...patch })
  const current = value.mode === 'slot' ? `slot:${value.slot}` : value.mode
  const known = new Set(slots.map((s) => s.slot))
  const choose = (v) => {
    if (v === 'default' || v === 'none' || v === 'custom') set({ mode: v })
    else set({ mode: 'slot', slot: v.slice(5) })
  }
  return (
    <div className="stack">
      <select value={current} onChange={(e) => choose(e.target.value)}>
        <option value={defaultLabel.value}>{defaultLabel.text}</option>
        {slots.map((s) => (
          <option key={s.slot} value={`slot:${s.slot}`}>
            Model {s.slot}{s.label ? ` · ${s.label}` : ''}{s.complete ? '' : ' (incomplete in .env)'}
          </option>
        ))}
        {value.mode === 'slot' && !known.has(value.slot) && (
          <option value={`slot:${value.slot}`}>Model {value.slot} (not in .env)</option>
        )}
        <option value="custom">Custom…</option>
      </select>
      {value.mode === 'custom' && (
        <>
          <input placeholder="Model name" value={value.model} onChange={(e) => set({ model: e.target.value })} />
          <input placeholder="Base URL" value={value.base} onChange={(e) => set({ base: e.target.value })} />
          <input placeholder="API key or ${ENV_VAR}" value={value.key} onChange={(e) => set({ key: e.target.value })} />
        </>
      )}
      {value.mode !== 'default' && value.mode !== 'none' && (
        <select value={value.effort} onChange={(e) => set({ effort: e.target.value })}>
          {EFFORTS.map((e) => <option key={e} value={e}>{e ? `Reasoning: ${e}` : 'Reasoning: provider default'}</option>)}
        </select>
      )}
      {value.mode === 'slot' && <p className="note">Saved as ${'{MODEL_' + value.slot + '_*}'} placeholders. No secret enters the JSON.</p>}
      {value.mode === 'custom' && /^[^$]/.test(value.key) && value.key && (
        <p className="note warn">This key will be written to the saved JSON. Use ${'{ENV_VAR}'} to keep it out.</p>
      )}
    </div>
  )
}

function Header({ title, onDelete }) {
  return (
    <div className="insp-head">
      <span>{title}</span>
      <button className="icon-btn" onClick={onDelete} title="Delete"><Icon name="trash" size={15} /></button>
    </div>
  )
}

function AgentForm({ node, nodes, edges, slots, patch, isSub }) {
  const d = node.data
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const flowEdges = edges.filter((e) => e.type === 'flow')
  const upstream = flowEdges.filter((e) => e.target === node.id).map((e) => byId.get(e.source)).filter(Boolean)
  const attached = (type) =>
    edges.filter((e) => e.type === 'attach' && e.target === node.id && byId.get(e.source)?.type === type).map((e) => byId.get(e.source))
  const labels = flowEdges.filter((e) => e.source === node.id).map((e) => e.data?.when).filter(Boolean)
  const auto = isSub ? null : autoInput(node, flowEdges, byId)
  const addRef = (ref) => patch({ input: `${d.input ?? auto}${(d.input ?? auto) ? '\n' : ''}${ref}` })

  return (
    <>
      <Field label="Name"><input value={d.name} onChange={(e) => patch({ name: e.target.value })} /></Field>
      <Field label="ID" hint={isSub ? 'Tool name the parent agent calls.' : 'Used in {id.output} references.'}>
        <input className="mono" value={d.cid} onChange={(e) => patch({ cid: e.target.value })} />
      </Field>
      <Field label="Description"><input value={d.description} onChange={(e) => patch({ description: e.target.value })} placeholder="What this does" /></Field>
      <Field label="Instruction">
        <textarea rows={6} value={d.instruction} onChange={(e) => patch({ instruction: e.target.value })}
          placeholder="You are the …" />
      </Field>
      {labels.length > 0 && !/ROUTE:/.test(d.instruction) && (
        <p className="note">Routing line added automatically: <em>{ROUTE_NOTE(labels)}</em></p>
      )}
      {!isSub && (
        <Field label={<>Input {d.input === null && <span className="badge">auto</span>}</>}
          hint="What this agent receives each time it runs.">
          <textarea rows={4} className={d.input === null ? 'auto mono' : 'mono'} value={d.input ?? auto}
            onChange={(e) => patch({ input: e.target.value })} />
          <div className="chips-row">
            <button className="chip-btn" onClick={() => addRef('{user_input}')}>{'{user_input}'}</button>
            {upstream.map((u) => (
              <button key={u.id} className="chip-btn" onClick={() => addRef(`{${u.data.cid}.output}`)}>{u.data.name}</button>
            ))}
            {d.input !== null && <button className="chip-btn ghost" onClick={() => patch({ input: null })}>Reset to auto</button>}
          </div>
        </Field>
      )}
      <Field label="Model">
        <ModelPicker value={d.model} slots={slots} defaultLabel={{ value: 'default', text: 'Flow default' }}
          onChange={(model) => patch({ model })} />
      </Field>
      <Field label="Connected" hint="Drag from an MCP or sub-agent node to this node's bottom handle.">
        <div className="chips-row">
          {attached('mcp').map((m) => <span key={m.id} className="chip mcp">{m.data.name}</span>)}
          {!isSub && attached('sub').map((s) => <span key={s.id} className="chip sub">{s.data.name}</span>)}
          {!attached('mcp').length && !attached('sub').length && <span className="muted">Nothing yet</span>}
        </div>
      </Field>
    </>
  )
}

function McpForm({ node, patch }) {
  const d = node.data
  const text = Object.entries(d.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n')
  const parse = (t) => Object.fromEntries(t.split('\n').map((l) => l.split(/:\s*(.*)/s)).filter(([k]) => k?.trim()).map(([k, v]) => [k.trim(), v ?? '']))
  return (
    <>
      <Field label="Name" hint="Agents reference this server by name.">
        <input className="mono" value={d.name} onChange={(e) => patch({ name: e.target.value.replace(/\s+/g, '_') })} />
      </Field>
      <Field label="URL" hint="Streamable-HTTP endpoint. Start the proxy: uvx mcp-proxy --port 3001 --named-server-config ./servers.json">
        <input className="mono" value={d.url} onChange={(e) => patch({ url: e.target.value })} />
      </Field>
      <Field label="Headers" hint="One per line, Key: value. Optional.">
        <textarea rows={3} className="mono" defaultValue={text} key={node.id} onBlur={(e) => patch({ headers: parse(e.target.value) })} />
      </Field>
    </>
  )
}

function EdgeForm({ edge, nodes, edges, patch }) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const d = edge.data || {}
  const siblings = edges.filter((e) => e.type === 'flow' && e.source === edge.source && e.id !== edge.id)
  return (
    <>
      <div className="edge-ends">
        <span>{byId.get(edge.source)?.data.name}</span><Icon name="chevron" size={12} /><span>{byId.get(edge.target)?.data.name}</span>
      </div>
      <Field label="Route label" hint="Leave empty for a normal link. Give every outgoing link of a routing agent a label, such as approve or revise.">
        <input className="mono" value={d.when || ''} placeholder="e.g. approve"
          onChange={(e) => patch({ when: e.target.value.trim().replace(/\s+/g, '_') })} />
      </Field>
      <Field label="Loop limit" hint="A link that loops back must have a limit, and a fallback agent to go to when the limit is reached.">
        <input type="number" min="1" value={d.maxVisits || ''} placeholder="No limit"
          onChange={(e) => patch({ maxVisits: e.target.value ? Number(e.target.value) : '', onLimit: e.target.value ? d.onLimit : '' })} />
      </Field>
      {d.maxVisits ? (
        <Field label="When limit is reached, go to">
          <select value={d.onLimit || ''} onChange={(e) => patch({ onLimit: e.target.value })}>
            <option value="">Choose…</option>
            {siblings.map((s) => <option key={s.id} value={s.target}>{byId.get(s.target)?.data.name}</option>)}
          </select>
        </Field>
      ) : null}
    </>
  )
}

export default function Inspector({ selection, nodes, edges, slots, api }) {
  if (!selection) return null
  if (selection.kind === 'edge') {
    const edge = selection.item
    if (edge.type !== 'flow') {
      return (
        <aside className="inspector"><Header title="Attachment" onDelete={() => api.removeEdge(edge.id)} />
          <p className="note">Press Delete to detach.</p></aside>
      )
    }
    return (
      <aside className="inspector">
        <Header title="Link" onDelete={() => api.removeEdge(edge.id)} />
        <EdgeForm edge={edge} nodes={nodes} edges={edges} patch={(p) => api.patchEdge(edge.id, p)} />
      </aside>
    )
  }
  const node = selection.item
  const patch = (p) => api.patchNode(node.id, p)
  return (
    <aside className="inspector" key={node.id}>
      <Header title={{ agent: 'Agent', sub: 'Sub-agent', mcp: 'MCP server' }[node.type]} onDelete={() => api.removeNode(node.id)} />
      {node.type === 'mcp'
        ? <McpForm node={node} patch={patch} />
        : <AgentForm node={node} nodes={nodes} edges={edges} slots={slots} patch={patch} isSub={node.type === 'sub'} />}
    </aside>
  )
}
