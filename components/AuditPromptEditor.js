import { useEffect, useMemo, useRef, useState } from 'react';

// Audit settings > Audit prompt. The audit owner rewords what the AI reads; the code keeps the structure
// (root-cause keys, scoring, JSON format), so an edit can change judgement but never break scoring.
const norm = (value) => String(value ?? '').replace(/\r\n/g, '\n').trim();
const same = (a, b) => norm(a).replace(/\s+/g, ' ') === norm(b).replace(/\s+/g, ' ');
const canon = (o) => JSON.stringify({
  system: Object.fromEntries(Object.entries(o?.system || {}).sort(([a], [b]) => a.localeCompare(b))),
  causes: Object.fromEntries(Object.entries(o?.causes || {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))])),
});
const clone = (o) => JSON.parse(JSON.stringify({ system: o?.system || {}, causes: o?.causes || {} }));
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const countEdits = (o) => Object.keys(o?.system || {}).length + Object.keys(o?.causes || {}).reduce((n, id) => n + Object.keys(o.causes[id]).length, 0);

function Area({ value, onChange, min = 3, invalid, label, id }) {
  const ref = useRef(null);
  useEffect(() => { const el = ref.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.max(el.scrollHeight + 2, min * 22)}px`; }, [value, min]);
  return <textarea id={id} ref={ref} className={`ap-area ${invalid ? 'invalid' : ''}`} value={value} onChange={(event) => onChange(event.target.value)} aria-label={label} spellCheck />;
}

function FieldBlock({ title, hint, value, base, onChange, onReset, limit, minChars = 0, error, id }) {
  const edited = !same(value, base);
  const tooShort = norm(value).length < minChars;
  return (
    <div className={`ap-field ${edited ? 'edited' : ''}`}>
      <div className="ap-field-head">
        <label htmlFor={id}>{title}</label>
        {edited && <span className="ap-badge">Edited</span>}
        <span className="ap-spacer" />
        <small className={norm(value).length > limit || tooShort ? 'bad' : ''}>{norm(value).length}/{limit}</small>
        {edited && <button type="button" className="ap-link" onClick={onReset}>Reset to default</button>}
      </div>
      {hint && <p className="ap-hint">{hint}</p>}
      <Area id={id} value={value} onChange={onChange} invalid={!!error || tooShort || norm(value).length > limit} label={title} />
      {error && <p className="ap-error">{error}</p>}
      {edited && (
        <details className="ap-default">
          <summary>Show the built-in default</summary>
          <p>{base || '(empty)'}</p>
        </details>
      )}
    </div>
  );
}

export default function AuditPromptEditor({ request }) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [catalog, setCatalog] = useState(null);
  const [saved, setSaved] = useState(null);       // server config
  const [draft, setDraft] = useState({ system: {}, causes: {} });
  const [maxChars, setMaxChars] = useState(18000);
  const [tab, setTab] = useState('general');
  const [query, setQuery] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState(null);     // { kind: 'ok'|'bad', text }
  const [errors, setErrors] = useState({});
  const [showPreview, setShowPreview] = useState(false);
  const [previewKind, setPreviewKind] = useState('scorecard');
  const [preview, setPreview] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  async function load() {
    setLoading(true); setLoadError('');
    try {
      const result = await request('get-prompt-config');
      setCatalog(result.catalog); setSaved(result.config); setDraft(clone(result.config.overrides)); setMaxChars(result.maxChars || 18000); setErrors({});
    } catch (error) { setLoadError(error.message || 'Could not load the prompt.'); }
    setLoading(false);
  }
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const dirty = !!saved && canon(draft) !== canon(saved.overrides);
  useEffect(() => {
    if (!dirty) return undefined;
    const guard = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);

  const systemBase = useMemo(() => Object.fromEntries((catalog?.system || []).map((field) => [field.key, field])), [catalog]);
  const causeBase = useMemo(() => {
    const map = {};
    for (const track of catalog?.tracks || []) for (const group of track.groups) for (const cause of group.causes) map[cause.id] = cause;
    return map;
  }, [catalog]);

  const setSystem = (key, text) => setDraft((current) => {
    const next = clone(current);
    if (same(text, systemBase[key]?.text)) delete next.system[key]; else next.system[key] = text;
    return next;
  });
  const setCause = (id, part, text) => setDraft((current) => {
    const next = clone(current); const base = causeBase[id];
    const entry = { ...(next.causes[id] || {}) };
    if (same(text, base?.[part])) delete entry[part]; else entry[part] = text;
    if (Object.keys(entry).length) next.causes[id] = entry; else delete next.causes[id];
    return next;
  });
  const resetCause = (id) => setDraft((current) => { const next = clone(current); delete next.causes[id]; return next; });

  // A live look at the assembled prompt for the scorecard type being edited, validated by the server.
  const previewTrack = tab === 'general' ? (catalog?.tracks?.[0]?.key || 'live_chat') : tab;
  useEffect(() => {
    if (!showPreview || !catalog) return undefined;
    let cancelled = false;
    setPreviewBusy(true);
    const timer = setTimeout(async () => {
      try { const result = await request('preview-prompt', { track: previewTrack, overrides: draft }); if (!cancelled) setPreview(result); }
      catch (error) { if (!cancelled) setPreview({ error: error.message }); }
      if (!cancelled) setPreviewBusy(false);
    }, 450);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showPreview, previewTrack, canon(draft), catalog]);

  async function save() {
    setSaving(true); setBanner(null); setErrors({});
    try {
      const result = await request('save-prompt-config', { overrides: draft, note, baseVersion: saved.version });
      setSaved(result.config); setDraft(clone(result.config.overrides)); setNote('');
      setBanner({ kind: 'ok', text: `Saved as version ${result.config.version}. Every new audit and rerun now reads this prompt.` });
    } catch (error) {
      const map = {}; for (const item of error.errors || []) map[item.field] = item.message;
      setErrors(map); setBanner({ kind: 'bad', text: error.message || 'The prompt could not be saved.' });
    }
    setSaving(false);
  }

  if (loading) return <section className="audit-card ap-shell"><div className="ap-loading"><span className="spin">↻</span> Loading the audit prompt…</div></section>;
  if (loadError) return <section className="audit-card ap-shell"><div className="ap-banner bad">{loadError} <button className="ap-link" onClick={load}>Try again</button></div></section>;
  if (!catalog || !saved) return null;

  const trackEditCount = (track) => track.groups.reduce((n, group) => n + group.causes.filter((cause) => draft.causes[cause.id]).length, 0);
  const generalEditCount = Object.keys(draft.system).length;
  const needle = query.trim().toLowerCase();
  const activeTrack = catalog.tracks.find((track) => track.key === tab);
  const totalEdits = countEdits(draft);

  return (
    <section className="audit-card ap-shell">
      <div className="card-heading">
        <div>
          <span>What the AI auditor reads</span>
          <h2>Audit prompt</h2>
          <p>Reword how the AI judges each root cause. New audits and reruns read the saved prompt immediately. The scoring rules, the answer format and the evidence checks stay in code, so an edit cannot break scoring.</p>
        </div>
        <div className="ap-status">
          <b>{saved.version ? `Version ${saved.version}` : 'Built-in default'}</b>
          <small>{saved.version ? `Saved ${when(saved.updatedAt)}${saved.updatedBy ? ` by ${saved.updatedBy}` : ''}` : 'No edits saved yet'}</small>
          {saved.note && <small className="ap-note">“{saved.note}”</small>}
        </div>
      </div>

      {banner && <div className={`ap-banner ${banner.kind}`} role="status"><span>{banner.text}</span><button className="ap-link" onClick={() => setBanner(null)}>Dismiss</button></div>}

      <div className="ap-toolbar">
        <div className="ap-tabs" role="tablist" aria-label="Prompt sections">
          <button role="tab" aria-selected={tab === 'general'} className={tab === 'general' ? 'active' : ''} onClick={() => setTab('general')}>General{generalEditCount > 0 && <em>{generalEditCount}</em>}</button>
          {catalog.tracks.map((track) => (
            <button key={track.key} role="tab" aria-selected={tab === track.key} className={tab === track.key ? 'active' : ''} onClick={() => setTab(track.key)}>
              {track.label}{trackEditCount(track) > 0 && <em>{trackEditCount(track)}</em>}
            </button>
          ))}
        </div>
        <div className="ap-tools">
          {tab !== 'general' && <input className="ap-search" type="search" placeholder="Find a root cause…" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Find a root cause" />}
          <button className={`ap-pill ${showPreview ? 'on' : ''}`} onClick={() => setShowPreview((value) => !value)}>{showPreview ? 'Hide' : 'Show'} full prompt</button>
          <button className={`ap-pill ${showHistory ? 'on' : ''}`} onClick={() => setShowHistory((value) => !value)}>History{saved.history?.length ? ` (${saved.history.length})` : ''}</button>
        </div>
      </div>

      <div className={`ap-layout ${showPreview ? 'with-preview' : ''}`}>
        <div className="ap-main">
          {tab === 'general' && (
            <>
              <p className="ap-intro">These apply to every scorecard type. The first AI auditor reads the role, rules and flag guidance. A second AI then double-checks each finding with the second review text.</p>
              {catalog.system.map((field) => {
                const value = draft.system[field.key] ?? field.text;
                return (
                  <FieldBlock key={field.key} id={`ap-sys-${field.key}`} title={field.label} hint={field.hint} value={value} base={field.text} limit={field.max} minChars={field.min}
                    error={errors[`system.${field.key}`]} onChange={(text) => setSystem(field.key, text)} onReset={() => setDraft((current) => { const next = clone(current); delete next.system[field.key]; return next; })} />
                );
              })}
            </>
          )}

          {activeTrack && (
            <>
              <p className="ap-intro">{activeTrack.label}: each root cause has a <b>definition</b> (what the auditor must see to mark it) and <b>exceptions</b> (what must not be marked). Marking points and critical rules are fixed in code.</p>
              {activeTrack.groups.map((group) => {
                const causes = group.causes.filter((cause) => !needle || `${cause.label} ${cause.key} ${group.name}`.toLowerCase().includes(needle));
                if (!causes.length) return null;
                return (
                  <div className="ap-group" key={group.key}>
                    <div className="ap-group-head">
                      <h3>{group.name}</h3>
                      <span className={`ap-tag ${group.critical ? 'critical' : ''}`}>{group.critical ? 'Critical: sets the score to 0%' : `${group.max} points`}</span>
                    </div>
                    {causes.map((cause) => {
                      const edit = draft.causes[cause.id] || {};
                      const identify = edit.identify ?? cause.identify; const boundary = edit.boundary ?? cause.boundary;
                      return (
                        <details className={`ap-cause ${draft.causes[cause.id] ? 'edited' : ''}`} key={cause.id} open={!!draft.causes[cause.id] || !!needle}>
                          <summary>
                            <b>{cause.label}</b>
                            <code>{cause.key}</code>
                            {cause.manual && <span className="ap-tag">Checked by people</span>}
                            {cause.needsSource && <span className="ap-tag">Needs an FAQ source</span>}
                            {draft.causes[cause.id] && <span className="ap-badge">Edited</span>}
                          </summary>
                          {cause.manual ? (
                            <p className="ap-hint">This needs internal records a transcript cannot show, so the AI never marks it and it is not editable.</p>
                          ) : (
                            <div className="ap-cause-body">
                              <FieldBlock id={`ap-${cause.id}-i`} title="Definition: when to mark it" value={identify} base={cause.identify} limit={2200} minChars={15}
                                error={errors[`causes.${cause.id}.identify`]} onChange={(text) => setCause(cause.id, 'identify', text)} onReset={() => setCause(cause.id, 'identify', cause.identify)} />
                              <FieldBlock id={`ap-${cause.id}-b`} title="Exceptions: when NOT to mark it" value={boundary} base={cause.boundary} limit={1600}
                                error={errors[`causes.${cause.id}.boundary`]} onChange={(text) => setCause(cause.id, 'boundary', text)} onReset={() => setCause(cause.id, 'boundary', cause.boundary)} />
                              {draft.causes[cause.id] && <button type="button" className="ap-link" onClick={() => resetCause(cause.id)}>Reset this whole root cause</button>}
                            </div>
                          )}
                        </details>
                      );
                    })}
                  </div>
                );
              })}
              <p className="ap-foot">Timing (FRT, ART, AHT) is measured by the system and is not part of this prompt.</p>
            </>
          )}

          {showHistory && (
            <div className="ap-history">
              <h3>Version history</h3>
              {!saved.history?.length && <p className="ap-hint">No earlier versions yet. The first save keeps the built-in default here so you can always go back.</p>}
              {(saved.history || []).map((entry) => (
                <div className="ap-history-row" key={entry.version}>
                  <div>
                    <b>{entry.version ? `Version ${entry.version}` : 'Built-in default'}</b>
                    <small>{entry.at ? `${when(entry.at)}${entry.by ? ` · ${entry.by}` : ''}` : 'Original wording'}{` · ${countEdits(entry.overrides)} edit${countEdits(entry.overrides) === 1 ? '' : 's'}`}</small>
                    {entry.note && <small>“{entry.note}”</small>}
                  </div>
                  <button className="ap-pill" onClick={() => { setDraft(clone(entry.overrides)); setBanner({ kind: 'ok', text: `${entry.version ? `Version ${entry.version}` : 'The built-in default'} is loaded into the editor. Review it and press Save to apply.` }); }}>Load into editor</button>
                </div>
              ))}
              {totalEdits > 0 && <button className="ap-pill danger" onClick={() => { setDraft({ system: {}, causes: {} }); setBanner({ kind: 'ok', text: 'Everything is reset to the built-in default in the editor. Press Save to apply.' }); }}>Reset everything to built-in default</button>}
            </div>
          )}
        </div>

        {showPreview && (
          <aside className="ap-preview" aria-label="Full prompt preview">
            <div className="ap-preview-head">
              <b>Full prompt</b>
              <div className="ap-seg">
                <button className={previewKind === 'scorecard' ? 'active' : ''} onClick={() => setPreviewKind('scorecard')}>Auditor</button>
                <button className={previewKind === 'review' ? 'active' : ''} onClick={() => setPreviewKind('review')}>Second review</button>
              </div>
            </div>
            <small>{catalog.tracks.find((track) => track.key === previewTrack)?.label}. The transcript and knowledge evidence are added for each audit.{preview && !preview.error ? ` ${(previewKind === 'scorecard' ? preview.scorecardChars : preview.reviewChars).toLocaleString('en-US')} characters${previewKind === 'scorecard' ? ` of ${maxChars.toLocaleString('en-US')} allowed` : ''}.` : ''}</small>
            {previewBusy && !preview && <p className="ap-hint">Building…</p>}
            {preview?.error ? <p className="ap-error">{preview.error}</p> : preview && <pre className={previewBusy ? 'busy' : ''}>{previewKind === 'scorecard' ? preview.scorecard : preview.review}</pre>}
          </aside>
        )}
      </div>

      <div className={`ap-savebar ${dirty ? 'dirty' : ''}`}>
        {dirty ? (
          <>
            <div className="ap-save-info">
              <b>Unsaved changes</b>
              <small>Applies to every new audit and rerun the moment you save. Old results keep their scores until rerun.</small>
            </div>
            <input className="ap-note-input" value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} placeholder="What did you change and why? (optional)" aria-label="Note for this version" />
            <button className="ap-pill" disabled={saving} onClick={() => { setDraft(clone(saved.overrides)); setErrors({}); setBanner(null); }}>Discard</button>
            <button className="settings-save ap-save" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save prompt'}</button>
          </>
        ) : (
          <small className="ap-clean">{totalEdits ? `${totalEdits} edited field${totalEdits === 1 ? '' : 's'} are live. Everything else uses the built-in wording.` : 'Using the built-in wording. Edit any text above to customise it.'}</small>
        )}
      </div>
    </section>
  );
}
