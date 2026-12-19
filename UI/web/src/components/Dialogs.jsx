import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { Field, Icon } from './ui.jsx'
import { ModelPicker } from './Inspector.jsx'

export function Modal({ title, onClose, children }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head"><span>{title}</span>
          <button className="icon-btn" onClick={onClose}><Icon name="x" size={15} /></button></div>
        {children}
      </div>
    </div>
  )
}

export function OpenDialog({ onClose, onOpen, onImport }) {
  const [list, setList] = useState(null)
  const [error, setError] = useState('')
  const load = () => api.flows().then(setList).catch((e) => setError(e.message))
  useEffect(() => { load() }, [])
  const guard = (fn) => async (...a) => { try { await fn(...a); onClose() } catch (e) { setError(e.message) } }
  return (
    <Modal title="Open a flow" onClose={onClose}>
      {error && <p className="note warn">{error}</p>}
      <h4>Saved</h4>
      <div className="list">
        {list?.saved.map((n) => (
          <div key={n} className="row">
            <button className="row-main" onClick={guard(() => onOpen(n))}>{n}</button>
            <button className="icon-btn" title="Delete" onClick={async () => { await api.deleteFlow(n); load() }}><Icon name="trash" size={14} /></button>
          </div>
        ))}
        {list && !list.saved.length && <p className="muted pad">No saved flows yet.</p>}
      </div>
      <h4>Import from the project</h4>
      <div className="list">
        {list?.samples.map((n) => (
          <div key={n} className="row"><button className="row-main mono" onClick={guard(() => onImport(n))}>{n}</button></div>
        ))}
      </div>
    </Modal>
  )
}

export function SettingsDialog({ settings, setSettings, slots, onClose }) {
  return (
    <Modal title="Flow settings" onClose={onClose}>
      <Field label="Max steps" hint="The flow stops with an error after this many agent runs.">
        <input type="number" min="1" value={settings.maxSteps}
          onChange={(e) => setSettings({ ...settings, maxSteps: e.target.value })} />
      </Field>
      <Field label="Default model" hint="Used by every agent set to 'Flow default'.">
        <ModelPicker value={settings.model} slots={slots} defaultLabel={{ value: 'none', text: 'None' }}
          onChange={(model) => setSettings({ ...settings, model })} />
      </Field>
    </Modal>
  )
}
