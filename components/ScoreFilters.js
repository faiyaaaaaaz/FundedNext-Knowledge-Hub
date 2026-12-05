import { useEffect, useMemo, useRef, useState } from 'react';

// Multi-select agent filter shared by the score dashboards and the batch history.
// options: [{ id, name, count? }]; value: selected ids; onChange(ids).
export function AgentFilter({ options = [], value = [], onChange, label = 'Agents', countLabel = 'conversations' }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [query, setQuery] = useState('');
  const root = useRef(null);
  const search = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (root.current && !root.current.contains(event.target)) setOpen(false); };
    const key = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key); };
  }, [open]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? options.filter((item) => String(item.name).toLowerCase().includes(needle)) : options;
  }, [options, query]);

  const names = value.map((id) => options.find((item) => String(item.id) === String(id))?.name).filter(Boolean);
  const summary = !value.length ? 'All agents' : names.length === 1 ? names[0] : names.length ? `${names[0]} +${names.length - 1}` : `${value.length} selected`;

  function toggleOpen() {
    if (!open) { setDraft(value); setQuery(''); setTimeout(() => search.current?.focus(), 30); }
    setOpen(!open);
  }
  function toggle(id) {
    const key = String(id);
    setDraft((current) => (current.map(String).includes(key) ? current.filter((item) => String(item) !== key) : [...current, key]));
  }
  const apply = () => { onChange(draft.map(String)); setOpen(false); };
  const same = draft.length === value.length && draft.every((id) => value.map(String).includes(String(id)));

  return (
    <div className="af-filter" ref={root}>
      <button type="button" className={`date-trigger af-trigger ${open ? 'open' : ''} ${value.length ? 'on' : ''}`} onClick={toggleOpen} aria-haspopup="dialog" aria-expanded={open}>
        <span className="cal-ico" aria-hidden="true">☻</span>
        <span><small>{label}</small><b>{summary}</b></span>
        {value.length > 0 && <span className="af-count" aria-hidden="true">{value.length}</span>}
        <span className="caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="af-pop" role="dialog" aria-label={`Choose ${label.toLowerCase()}`}>
          <input ref={search} className="af-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search agents" aria-label="Search agents" autoComplete="off" />
          <div className="af-bulk">
            <button type="button" onClick={() => setDraft([...new Set([...draft.map(String), ...shown.map((item) => String(item.id))])])}>Select {query ? 'shown' : 'all'}</button>
            <button type="button" onClick={() => setDraft([])} disabled={!draft.length}>Clear</button>
            <span>{draft.length ? `${draft.length} selected` : 'Everyone included'}</span>
          </div>
          <ul className="af-list">
            {shown.map((item) => {
              const checked = draft.map(String).includes(String(item.id));
              return (
                <li key={item.id}>
                  <label className={checked ? 'checked' : ''}>
                    <input type="checkbox" checked={checked} onChange={() => toggle(item.id)} />
                    <i aria-hidden="true">{checked ? '✓' : ''}</i>
                    <span>{item.name}</span>
                    {item.count != null && <small>{item.count} {countLabel}</small>}
                  </label>
                </li>
              );
            })}
            {!shown.length && <li className="af-empty">{options.length ? 'No agent matches that search.' : 'No agents in this period.'}</li>}
          </ul>
          <div className="af-foot">
            <button type="button" className="af-cancel" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" className="af-apply" onClick={apply} disabled={same}>Apply{draft.length ? ` (${draft.length})` : ''}</button>
          </div>
        </div>
      )}
    </div>
  );
}

// Removable chips that show what is filtering the page. Returns nothing when nothing is active.
export function ActiveFilters({ chips = [], onClearAll }) {
  if (!chips.length) return null;
  return (
    <div className="af-chips" role="group" aria-label="Active filters">
      {chips.map((chip) => (
        <span key={chip.key} className="af-chip">{chip.label}{chip.onRemove && <button type="button" aria-label={`Remove ${chip.label}`} onClick={chip.onRemove}>×</button>}</span>
      ))}
      {onClearAll && <button type="button" className="af-clear" onClick={onClearAll}>Reset filters</button>}
    </div>
  );
}
