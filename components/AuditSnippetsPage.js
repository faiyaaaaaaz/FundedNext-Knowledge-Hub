import { useEffect, useMemo, useRef, useState } from 'react';

// Audit snippets: rules the AI auditor follows in every new audit. A rule is either Live or Paused.
// Rules taught by the audit owner ("approved") and checked rules ("verified") can be switched freely.
// Only rules still waiting for an FAQ check or flagged for review are held back.
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const verdictWord = (value) => (String(value || '').toLowerCase() === 'failed' ? 'Failed' : String(value || '').toLowerCase() === 'met' ? 'Met' : '');

function stateOf(snippet) {
  const v = snippet.verification;
  if (v === 'pending') return { key: 'waiting', label: 'Waiting for check', canSwitch: false, why: 'This rule was edited and must be checked against the FAQ and Notices before it can go live. Use "Check against FAQ & notices".' };
  if (v === 'needs_review') return { key: 'review', label: 'Needs review', canSwitch: false, why: 'The FAQ and Notices did not support this rule. Edit it, then check it again.' };
  return snippet.active === false ? { key: 'paused', label: 'Paused', canSwitch: true, why: '' } : { key: 'live', label: 'Live', canSwitch: true, why: '' };
}
function sourceOf(snippet) {
  if (snippet.origin === 'chat-review') return 'Taught in chat review';
  if (/dispute/i.test(snippet.sourceType || '')) return 'From an approved dispute';
  if (/score/i.test(snippet.sourceType || '')) return 'From a score edit';
  return snippet.sourceType || 'Audit rule';
}

function Area({ value, onChange, rows = 7, id }) {
  const ref = useRef(null);
  useEffect(() => { const el = ref.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.max(el.scrollHeight + 2, rows * 22)}px`; }, [value, rows]);
  return <textarea id={id} ref={ref} className="sn-area" value={value} onChange={(event) => onChange(event.target.value)} spellCheck />;
}

function SnippetCard({ snippet, busy, open, onToggleOpen, onSave, onDelete, onVerify }) {
  const [draft, setDraft] = useState({ title: snippet.title || '', triggerTerms: snippet.triggerTerms || '', instruction: snippet.instruction || '' });
  useEffect(() => { setDraft({ title: snippet.title || '', triggerTerms: snippet.triggerTerms || '', instruction: snippet.instruction || '' }); }, [snippet.id, snippet.updatedAt]);
  const state = stateOf(snippet);
  const changed = draft.title !== (snippet.title || '') || draft.triggerTerms !== (snippet.triggerTerms || '') || draft.instruction !== (snippet.instruction || '');
  const tooShort = draft.instruction.trim().length < 20;
  const verdict = verdictWord(snippet.verdict || snippet.score);
  const before = verdictWord(snippet.oldScore);
  const saved = { title: snippet.title || '', triggerTerms: snippet.triggerTerms || '', instruction: snippet.instruction || '' };
  const baseId = `sn-${snippet.id}`;
  return (
    <article className={`sn-card ${state.key} ${open ? 'open' : ''}`}>
      <div className="sn-row">
        <button type="button" className="sn-main" onClick={onToggleOpen} aria-expanded={open} aria-controls={`${baseId}-body`}>
          <span className={`sn-dot ${state.key}`} aria-hidden="true" />
          <span className="sn-titles">
            <b>{snippet.title || `Audit snippet #${snippet.id}`}</b>
            <small>
              {[snippet.metricName ? `${snippet.metricName}${verdict ? `: marked ${verdict}` : ''}` : '', sourceOf(snippet), when(snippet.approvedAt || snippet.createdAt)].filter(Boolean).join(' · ')}
            </small>
          </span>
          <span className="sn-chevron" aria-hidden="true">{open ? '▴' : '▾'}</span>
        </button>
        <div className="sn-switch-wrap">
          <span className={`sn-state ${state.key}`}>{state.label}</span>
          <button type="button" role="switch" aria-checked={state.key === 'live'} aria-label={state.key === 'live' ? 'Pause this rule' : 'Make this rule live'} className={`sn-switch ${state.key === 'live' ? 'on' : ''}`}
            disabled={busy || !state.canSwitch || tooShort} title={state.canSwitch ? (state.key === 'live' ? 'Pause: new audits stop using this rule' : 'Make live: new audits start using this rule') : state.why}
            onClick={() => onSave(snippet, { ...saved, active: state.key !== 'live' })}><i /></button>
        </div>
      </div>

      {open && (
        <div className="sn-body" id={`${baseId}-body`}>
          {!state.canSwitch && <p className="sn-warn">{state.why}</p>}
          {snippet.verificationNote && <p className={`sn-note ${snippet.verification === 'needs_review' ? 'warn' : ''}`}><b>FAQ check:</b> {snippet.verificationNote}</p>}

          <div className="sn-field">
            <label htmlFor={`${baseId}-rule`}>Rule the AI follows</label>
            <p>Written in plain words: what to conclude, when it applies and when it does not.</p>
            <Area id={`${baseId}-rule`} value={draft.instruction} onChange={(text) => setDraft((d) => ({ ...d, instruction: text }))} />
            {tooShort && <small className="sn-bad">The rule needs at least 20 characters.</small>}
          </div>
          <div className="sn-two">
            <div className="sn-field">
              <label htmlFor={`${baseId}-title`}>Title</label>
              <input id={`${baseId}-title`} className="sn-input" value={draft.title} onChange={(event) => setDraft((d) => ({ ...d, title: event.target.value }))} />
            </div>
            <div className="sn-field">
              <label htmlFor={`${baseId}-terms`}>Words that bring it up</label>
              <input id={`${baseId}-terms`} className="sn-input" value={draft.triggerTerms} onChange={(event) => setDraft((d) => ({ ...d, triggerTerms: event.target.value }))} placeholder="e.g. reset, phase rules, cannot be reset" />
            </div>
          </div>
          <p className="sn-help">The AI is shown this rule when a chat contains these words, and always when the same chat is audited again.</p>

          {(snippet.justification || verdict) && (
            <section className="sn-why">
              <b>Why this rule exists</b>
              {verdict && <p className="sn-flip">{before ? `Verdict changed from ${before} to ${verdict}.` : `Verdict set to ${verdict}.`}</p>}
              {snippet.justification && <p>{snippet.justification}</p>}
            </section>
          )}

          <div className="sn-meta">
            {snippet.resultId ? <span>Source result #{snippet.resultId}</span> : null}
            {snippet.createdBy ? <span>By {snippet.createdBy}</span> : null}
            <span>{snippet.evidence?.length || 0} FAQ/Notice reference{snippet.evidence?.length === 1 ? '' : 's'}</span>
          </div>
          {snippet.evidence?.length > 0 && (
            <details className="sn-evidence">
              <summary>Supporting FAQ and Notice references</summary>
              {snippet.evidence.map((item, index) => (
                <div key={`${item.url || item.title || 'evidence'}-${index}`}>
                  <b>{item.kind || 'Knowledge'}</b>
                  {item.quote && <blockquote>{item.quote}</blockquote>}
                  {item.url ? <a href={item.url} target="_blank" rel="noreferrer">{item.title || item.url} {'↗'}</a> : <span>{item.title || 'Stored reference'}</span>}
                </div>
              ))}
            </details>
          )}

          <footer className="sn-actions">
            <button type="button" className="sn-danger" disabled={busy} onClick={() => onDelete(snippet)}>Delete rule</button>
            <span className="sn-spacer" />
            <button type="button" className="sn-secondary" disabled={busy} onClick={() => onVerify(snippet)}
              title="Optional. The AI compares the rule with the FAQ and Notices and may reword it. It never pauses a rule you taught.">Check against FAQ &amp; notices</button>
            <button type="button" className="sn-primary" disabled={busy || !changed || tooShort} onClick={() => onSave(snippet, { ...draft, active: snippet.active !== false })}>
              {busy ? 'Saving…' : changed ? 'Save changes' : 'No changes'}
            </button>
          </footer>
        </div>
      )}
    </article>
  );
}

export default function AuditSnippetsPage({ snippets = [], savingId = '', onRefresh, onSave, onDelete, onVerify }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState('');
  const rows = useMemo(() => snippets.map((snippet) => ({ snippet, state: stateOf(snippet) })), [snippets]);
  const counts = useMemo(() => ({ all: rows.length, live: rows.filter((r) => r.state.key === 'live').length, paused: rows.filter((r) => r.state.key === 'paused').length, attention: rows.filter((r) => ['waiting', 'review'].includes(r.state.key)).length }), [rows]);
  const needle = query.trim().toLowerCase();
  const shown = rows.filter(({ snippet, state }) => {
    if (filter === 'live' && state.key !== 'live') return false;
    if (filter === 'paused' && state.key !== 'paused') return false;
    if (filter === 'attention' && !['waiting', 'review'].includes(state.key)) return false;
    return !needle || `${snippet.title} ${snippet.instruction} ${snippet.triggerTerms} ${snippet.metricName}`.toLowerCase().includes(needle);
  });
  const tabs = [['all', 'All', counts.all], ['live', 'Live', counts.live], ['paused', 'Paused', counts.paused], ['attention', 'Needs attention', counts.attention]];
  return (
    <section className="audit-card sn-page">
      <div className="card-heading">
        <div>
          <span>Audit-only knowledge</span>
          <h2>Audit snippets</h2>
          <p>Rules the AI auditor follows in every new audit. They never reach the support chatbot. Turn a rule off to pause it, or delete it for good.</p>
        </div>
        <button onClick={onRefresh}>Refresh</button>
      </div>
      <div className="sn-stats">
        <div className="live"><b>{counts.live}</b><span>Live</span></div>
        <div className="paused"><b>{counts.paused}</b><span>Paused</span></div>
        <div className="attention"><b>{counts.attention}</b><span>Need attention</span></div>
      </div>
      <div className="sn-toolbar">
        <div className="sn-tabs" role="tablist" aria-label="Filter rules">
          {tabs.map(([key, label, count]) => <button key={key} role="tab" aria-selected={filter === key} className={filter === key ? 'active' : ''} onClick={() => setFilter(key)}>{label}<em>{count}</em></button>)}
        </div>
        <input className="sn-search" type="search" placeholder="Search rules" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search rules" />
      </div>
      <p className="sn-legend"><b>Live</b> rules are read by every new audit and rerun. <b>Paused</b> rules are kept but ignored. Changes take effect immediately.</p>
      <div className="sn-list">
        {shown.map(({ snippet }) => (
          <SnippetCard key={snippet.id} snippet={snippet} busy={savingId === `snippet-${snippet.id}`} open={openId === String(snippet.id)}
            onToggleOpen={() => setOpenId((current) => (current === String(snippet.id) ? '' : String(snippet.id)))} onSave={onSave} onDelete={onDelete} onVerify={onVerify} />
        ))}
        {!shown.length && (
          <div className="sn-empty">
            <h3>{snippets.length ? 'No rules match' : 'No audit snippets yet'}</h3>
            <p>{snippets.length ? 'Try another filter or search.' : 'Use "Teach the AI" when you change a verdict in a chat review, or approve a dispute, and the rule appears here.'}</p>
          </div>
        )}
      </div>
    </section>
  );
}
