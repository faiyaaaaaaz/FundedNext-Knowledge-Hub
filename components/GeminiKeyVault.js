import { useEffect, useMemo, useRef, useState } from 'react';

// Saved Gemini keys as a list: name, a hidden key, Reveal, Copy and Remove. A key is fetched from the server only
// when you ask for it (every reveal or copy is logged by key name), is shown for 30 seconds, and is then hidden again.
const REVEAL_SECONDS = 30;
const MASK = '•'.repeat(14);

function Icon({ name }) {
  const common = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  if (name === 'eye') return <svg {...common}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>;
  if (name === 'eye-off') return <svg {...common}><path d="M3 3l18 18" /><path d="M10.6 6.2A10.7 10.7 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.9M6.6 7.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 4.1-.9" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>;
  if (name === 'copy') return <svg {...common}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>;
  if (name === 'check') return <svg {...common}><path d="M4 12.5l5 5L20 6.5" /></svg>;
  if (name === 'trash') return <svg {...common}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>;
  return <svg {...common}><path d="M12 5v14M5 12h14" /></svg>;
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    try {
      const field = document.createElement('textarea'); field.value = text; field.setAttribute('readonly', ''); field.style.position = 'fixed'; field.style.opacity = '0';
      document.body.appendChild(field); field.select(); const ok = document.execCommand('copy'); document.body.removeChild(field); return ok;
    } catch { return false; }
  }
}

export default function GeminiKeyVault({ status, headers, onStatus, handleAuthLoss, setNotice }) {
  const names = Array.isArray(status?.geminiKeyNames) ? status.geminiKeyNames : [];
  const count = Number(status?.geminiKeyCount || names.length || 0);
  const [revealed, setRevealed] = useState({});
  const [busy, setBusy] = useState({});
  const [copied, setCopied] = useState(-1);
  const [rowError, setRowError] = useState({});
  const [confirming, setConfirming] = useState(-1);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [addError, setAddError] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const timers = useRef({});

  useEffect(() => () => { Object.values(timers.current).forEach(clearTimeout); }, []);
  // The list changed (added or removed): hide everything so a shown key never sits next to the wrong name.
  useEffect(() => { setRevealed({}); setConfirming(-1); setRowError({}); }, [count, names.join('|')]);

  async function call(body) {
    const response = await fetch('/api/settings', { method: 'POST', headers: headers(true), body: JSON.stringify(body) });
    if (handleAuthLoss && handleAuthLoss(response)) throw new Error('Your session has ended. Please sign in again.');
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The request failed.');
    return data;
  }

  function hide(index) {
    clearTimeout(timers.current[index]);
    setRevealed((current) => { const next = { ...current }; delete next[index]; return next; });
  }

  async function fetchKey(index, purpose) {
    setBusy((current) => ({ ...current, [index]: purpose })); setRowError((current) => ({ ...current, [index]: '' }));
    try { return (await call({ vaultAction: 'reveal-gemini-key', index, purpose })).key; }
    catch (error) { setRowError((current) => ({ ...current, [index]: error.message })); return null; }
    finally { setBusy((current) => { const next = { ...current }; delete next[index]; return next; }); }
  }

  async function toggleReveal(index) {
    if (revealed[index]) return hide(index);
    const key = await fetchKey(index, 'reveal'); if (!key) return;
    setRevealed((current) => ({ ...current, [index]: key }));
    clearTimeout(timers.current[index]); timers.current[index] = setTimeout(() => hide(index), REVEAL_SECONDS * 1000);
  }

  async function copyKey(index) {
    const key = revealed[index] || await fetchKey(index, 'copy'); if (!key) return;
    if (await copyText(key)) { setCopied(index); setNotice && setNotice(`Key "${names[index]}" copied.`); setTimeout(() => setCopied((current) => (current === index ? -1 : current)), 1800); }
    else setRowError((current) => ({ ...current, [index]: 'Your browser blocked copying. Reveal the key and copy it by hand.' }));
  }

  async function removeKey(index) {
    setBusy((current) => ({ ...current, [index]: 'remove' }));
    try { const data = await call({ vaultAction: 'remove-gemini-key', index, name: names[index] }); onStatus && onStatus(data); setNotice && setNotice('Key removed.'); }
    catch (error) { setRowError((current) => ({ ...current, [index]: error.message })); }
    finally { setBusy((current) => { const next = { ...current }; delete next[index]; return next; }); setConfirming(-1); }
  }

  async function addKeys() {
    const lines = draft.split('\n').map((line) => line.trim()).filter(Boolean);
    if (!lines.length) { setAddError('Paste at least one key.'); return; }
    // A fast check for the same key twice in one paste; the server checks against everything already saved.
    const keys = lines.map((line) => { const at = line.indexOf(':'); return at > 0 && !/^AIza/.test(line.slice(0, at).trim()) ? line.slice(at + 1).trim() : line; });
    const repeated = keys.find((key, i) => keys.indexOf(key) !== i);
    if (repeated) { setAddError('The same key appears twice in what you pasted. Each key can be added only once.'); return; }
    setAddBusy(true); setAddError('');
    try { const data = await call({ geminiKeys: lines.join('\n') }); onStatus && onStatus(data); setDraft(''); setAdding(false); setNotice && setNotice(`${lines.length} key${lines.length > 1 ? 's' : ''} added.`); }
    catch (error) { setAddError(error.message); }
    finally { setAddBusy(false); }
  }

  const rows = useMemo(() => names.map((name, index) => ({ name, index })).filter((row) => !query.trim() || row.name.toLowerCase().includes(query.trim().toLowerCase())), [names.join('|'), query]);

  return (
    <div className="kv" role="group" aria-label="Gemini API keys">
      <div className="kv-head">
        <div>
          <strong>Gemini API keys</strong>
          <span className={`kv-count${count ? ' ready' : ''}`}>{count ? `${count} key${count === 1 ? '' : 's'} saved` : 'Not set'}</span>
        </div>
        <div className="kv-tools">
          {names.length > 6 && <input className="kv-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name" aria-label="Search keys by name" />}
          <button type="button" className="kv-btn kv-primary" onClick={() => { setAdding((value) => !value); setAddError(''); }} aria-expanded={adding}><Icon name="plus" /> Add keys</button>
        </div>
      </div>

      {adding && (
        <div className="kv-add">
          <label htmlFor="kv-draft">One key per line, as <code>Name: AIzaSy...</code> (a name is optional)</label>
          <textarea id="kv-draft" value={draft} onChange={(event) => { setDraft(event.target.value); setAddError(''); }} rows={4} spellCheck={false} placeholder={'Sana: AIzaSyXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX\nShanto: AIzaSyYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYYY'} />
          {addError && <p className="kv-error" role="alert">{addError}</p>}
          <div className="kv-add-actions">
            <button type="button" className="kv-btn kv-primary" onClick={addKeys} disabled={addBusy || !draft.trim()}>{addBusy ? 'Adding...' : 'Add to saved keys'}</button>
            <button type="button" className="kv-btn" onClick={() => { setAdding(false); setDraft(''); setAddError(''); }}>Cancel</button>
            <span className="kv-hint">A key that is already saved, under any name, is refused.</span>
          </div>
        </div>
      )}

      {!names.length ? <p className="kv-empty">No Gemini keys saved yet. Use Add keys to paste your first one.</p> : (
        <ul className="kv-list">
          {rows.map(({ name, index }) => {
            const shown = revealed[index]; const working = busy[index];
            return (
              <li key={`${index}-${name}`} className={`kv-row${shown ? ' open' : ''}`}>
                <span className="kv-index" aria-hidden="true">{index + 1}</span>
                <span className="kv-name" title={name}>{name}</span>
                <code className="kv-key" aria-label={shown ? `Key ${name}` : `Key ${name} is hidden`}>{shown || MASK}</code>
                <span className="kv-actions">
                  <button type="button" className="kv-icon" onClick={() => toggleReveal(index)} disabled={!!working} aria-label={shown ? `Hide key ${name}` : `Reveal key ${name}`} title={shown ? 'Hide' : `Reveal (hides again after ${REVEAL_SECONDS} seconds)`}>{working === 'reveal' ? <span className="kv-spin" /> : <Icon name={shown ? 'eye-off' : 'eye'} />}</button>
                  <button type="button" className={`kv-icon${copied === index ? ' done' : ''}`} onClick={() => copyKey(index)} disabled={!!working} aria-label={`Copy key ${name}`} title="Copy key">{working === 'copy' ? <span className="kv-spin" /> : <Icon name={copied === index ? 'check' : 'copy'} />}</button>
                  <button type="button" className="kv-icon danger" onClick={() => setConfirming(confirming === index ? -1 : index)} disabled={!!working} aria-label={`Remove key ${name}`} title="Remove"><Icon name="trash" /></button>
                </span>
                {confirming === index && (
                  <span className="kv-confirm" role="alert">
                    <span>Remove <b>{name}</b>? This cannot be undone.</span>
                    <button type="button" className="kv-btn kv-danger" onClick={() => removeKey(index)} disabled={!!working}>{working === 'remove' ? 'Removing...' : 'Remove key'}</button>
                    <button type="button" className="kv-btn" onClick={() => setConfirming(-1)}>Keep it</button>
                  </span>
                )}
                {rowError[index] && <span className="kv-error kv-row-error" role="alert">{rowError[index]}</span>}
              </li>
            );
          })}
          {!rows.length && <li className="kv-empty">No key matches that name.</li>}
        </ul>
      )}
      <p className="kv-foot">Keys stay encrypted in storage. A key leaves the server only when you press Reveal or Copy, and each of those is recorded in Activity logs by key name.</p>
    </div>
  );
}
