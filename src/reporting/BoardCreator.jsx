import React, { useState } from 'react';

export default function BoardCreator({ onWrite, onCreated, existing }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!editing) return <button type="button" className="scoreboard-add-tab" onClick={() => setEditing(true)}>Add tab</button>;
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (existing(name)) { setError('A scoreboard with that name already exists.'); return; }
    setBusy(true);
    try {
      const { board } = await onWrite({ action: 'boardCreate', label: name });
      onCreated(board.label);
      setName('');
      setEditing(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return <form className="scoreboard-tab-form" onSubmit={submit}>
    <label>Ministry or department<input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
    <button className="reporting-primary" disabled={busy || !name.trim()}>Create tab</button>
    <button type="button" disabled={busy} onClick={() => { setEditing(false); setError(''); }}>Cancel</button>
    {error && <small role="alert">{error}</small>}
  </form>;
}
