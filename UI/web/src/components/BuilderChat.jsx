import { useEffect, useRef, useState } from 'react'
import { cx, Icon } from './ui.jsx'

const EXAMPLES = [
  'A researcher, a writer and a reviewer that sends the draft back up to 3 times',
  'Broadcast my prompt to three specialists; each handles only its own part, then merge',
]

export default function BuilderChat({ open, setOpen, msgs, busy, slots, slot, setSlot, hasFlow, canUndo, onSend, onUndo }) {
  const [text, setText] = useState('')
  const end = useRef(null)
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs, busy, open])

  if (!open) {
    return (
      <button className="ai-launch" onClick={() => setOpen(true)}>
        <Icon name="spark" size={14} />Describe a flow
      </button>
    )
  }
  const submit = () => {
    const t = text.trim()
    if (!t || busy) return
    setText(''); onSend(t)
  }
  return (
    <section className="ai-panel">
      <header className="ai-head">
        <Icon name="spark" size={14} />
        <span>Flow builder</span>
        <div className="spacer" />
        <select className="slot-select" value={slot} onChange={(e) => setSlot(e.target.value)} title="Model used to build flows" disabled={busy}>
          {slots.map((s) => <option key={s.slot} value={s.slot}>Model {s.slot}{s.label ? ` · ${s.label}` : ''}</option>)}
          {!slots.length && <option value="">No model in .env</option>}
        </select>
        <button className="ghost-btn small" onClick={onUndo} disabled={!canUndo || busy} title="Undo the last generated change">
          <Icon name="undo" size={12} />Undo
        </button>
        <button className="icon-btn" onClick={() => setOpen(false)} title="Close"><Icon name="x" size={14} /></button>
      </header>

      <div className="ai-body">
        {!msgs.length && (
          <div className="ai-hint">
            <p>{hasFlow ? 'Describe a change to this flow, or a new flow.' : 'Describe the flow you want.'} It will appear on the canvas, and you can edit it by hand.</p>
            {!hasFlow && EXAMPLES.map((e) => <button key={e} className="chip-btn ex" onClick={() => setText(e)}>{e}</button>)}
          </div>
        )}
        {msgs.map((m, i) => m.role === 'user'
          ? <div key={i} className="ai-user">{m.text}</div>
          : (
            <div key={i} className={cx('ai-reply', m.error && 'err')}>
              <p>{m.text}</p>
              {!m.error && (
                <div className="ai-meta">
                  {m.mcps?.length ? <>Uses MCP: {m.mcps.map((x) => <span key={x} className="chip mcp">{x}</span>)}</> : <span>No MCP servers attached.</span>}
                  {m.attempts > 1 && <span> · fixed after {m.attempts} attempts</span>}
                </div>
              )}
            </div>
          ))}
        {busy && <div className="ai-reply"><p className="muted thinking">Designing the flow…</p></div>}
        <div ref={end} />
      </div>

      <form className="ai-input" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <textarea rows={1} value={text} disabled={busy || !slots.length}
          placeholder={slots.length ? (hasFlow ? 'e.g. add a fact-checker after the writer' : 'e.g. a researcher, an analyst and an editor') : 'Add MODEL_A_NAME, _BASE and _API to .env first'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } }} />
        <button className="send" disabled={!text.trim() || busy} title="Build"><Icon name="send" size={16} /></button>
      </form>
    </section>
  )
}
