import { Icon } from './ui.jsx'

const drag = (payload) => (e) => {
  e.dataTransfer.setData('application/x-flow', JSON.stringify(payload))
  e.dataTransfer.effectAllowed = 'move'
}

function Tile({ icon, label, payload, onAdd }) {
  return (
    <button className="tile" draggable onDragStart={drag(payload)} onClick={() => onAdd(payload)}
      title="Drag onto the canvas, or click to add">
      <Icon name={icon} size={18} />
      <span>{label}</span>
    </button>
  )
}

export default function Palette({ presets, onAdd }) {
  return (
    <nav className="palette">
      <Tile icon="agent" label="Agent" payload={{ kind: 'agent' }} onAdd={onAdd} />
      <Tile icon="sub" label="Sub-agent" payload={{ kind: 'sub' }} onAdd={onAdd} />
      <div className="palette-sep"><span>MCP</span></div>
      {presets.map((p) => <Tile key={p.name} icon="plug" label={p.name} payload={{ kind: 'mcp', preset: p }} onAdd={onAdd} />)}
      <Tile icon="plus" label="Custom" payload={{ kind: 'mcp' }} onAdd={onAdd} />
    </nav>
  )
}
