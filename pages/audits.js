import { useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { ConversationSearch, MetricScoresView, AgentScoresView } from '../components/ScoreViews';
import { AgentFilter } from '../components/ScoreFilters';
import AuditPromptEditor from '../components/AuditPromptEditor';
import { humanEfficiencyStory } from '../lib/auditFeedback.mjs';
import ScorecardVerdict, { ResultFacts, ScorecardResultCard, resultAttention, FlagIcon, RiskIcon } from '../components/ScorecardVerdict';
import { liveChatEfficiency, handlingEventAnchors, attentionSummary } from '../lib/scorecards.mjs';
import { anchorTargetId, evidenceAsDeduction, historyJobMatches, scorecardKpis } from '../components/scorecardFormat.mjs';

function Logo() {
  return (
    <svg className="audit-logo" viewBox="12 15 41 32" aria-hidden="true">
      <path d="M15 19h13v5.4h-7.4v4.1H27v5.3h-6.4V45H15zM31 19h5.1l9 12.4V19h5.6v26h-5.1l-9-12.3V45H31z" />
      <path className="accent" d="M41.4 19H50.7v9.3z" />
    </svg>
  );
}

function formatDate(value) {
  if (!value) return '—';
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(new Date(value)) + ' GMT+6'
  );
}

function batchTone(value, pass = 75) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 'none';
  return n >= 90 ? 'good' : n >= pass ? 'warn' : 'bad';
}

function auditAgentLabel(job, results = []) {
  const names = [
    ...new Set(
      [...(job?.agentNames || []), ...results.map((item) => item.agentName)].map((item) => String(item || '').trim()).filter(Boolean),
    ),
  ];
  if (!names.length) return job?.mode === 'direct' ? 'Direct audit' : 'Agent audit';
  return names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`;
}

function auditDownloadBase(job, results = []) {
  const agent =
    auditAgentLabel(job, results)
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 70) || 'agent';
  return `${agent}-audit-${job?.id}`;
}

function today(offset = 0) {
  const date = new Date(Date.now() + offset * 86400000);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(date)
      .filter((item) => item.type !== 'literal')
      .map((item) => [item.type, item.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function pad(value) {
  return String(value).padStart(2, '0');
}
function isoOf(year, month, day) {
  return `${year}-${pad(month + 1)}-${pad(day)}`;
}
function shiftIso(iso, days) {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return isoOf(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}
function formatShortDate(iso, year = true) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}
function rangeLabel(from, to) {
  if (!from && !to) return 'All time';
  if (from === to) return formatShortDate(from);
  return `${from.slice(0, 4) === to.slice(0, 4) ? formatShortDate(from, false) : formatShortDate(from)} – ${formatShortDate(to)}`;
}
function monthName(year, month) {
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(Date.UTC(year, month, 1)));
}

function AuditMonthGrid({ year, month, from, to, hoverIso, onPick, onHover, maxIso }) {
  const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells = [];
  for (let index = 0; index < firstDay; index++) cells.push(null);
  for (let day = 1; day <= count; day++) cells.push(day);
  const end = to || (from && hoverIso && hoverIso > from ? hoverIso : '');
  return (
    <div className="cal-grid">
      {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => (
        <div key={day} className="cal-dow">
          {day}
        </div>
      ))}
      {cells.map((day, index) => {
        if (!day) return <div key={index} />;
        const iso = isoOf(year, month, day);
        const disabled = maxIso && iso > maxIso;
        const start = iso === from;
        const finish = iso === end;
        const inRange = from && end && iso > from && iso < end;
        const classes = ['cal-day'];
        if (inRange) classes.push('in-range');
        if (start || finish) classes.push('edge', start && finish ? 'single' : start ? 'start' : 'end');
        return (
          <button
            key={index}
            type="button"
            disabled={disabled}
            className={classes.join(' ')}
            onMouseEnter={() => onHover(iso)}
            onClick={() => onPick(iso)}
          >
            {day}
          </button>
        );
      })}
    </div>
  );
}

// Filters by the date the conversation happened, never the date it was audited.
function AuditDateRangeFilter({ from, to, onApply, label = 'Conversation date', allowAll = false }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState(false);
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [hover, setHover] = useState('');
  const ref = useRef(null);
  const maximum = today();
  const base = to || from || maximum;
  const [viewYear, setViewYear] = useState(Number(base.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(Number(base.slice(5, 7)) - 1);
  useEffect(() => {
    function close(event) {
      if (ref.current && !ref.current.contains(event.target)) {
        setOpen(false);
        setCustom(false);
      }
    }
    if (open) document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const presets = [
    ...(allowAll ? [['All dates', ['', '']]] : []),
    ['Today', [maximum, maximum]],
    ['Yesterday', [shiftIso(maximum, -1), shiftIso(maximum, -1)]],
    ['Past 7 days', [shiftIso(maximum, -6), maximum]],
    ['Past 30 days', [shiftIso(maximum, -29), maximum]],
    ['This month', [`${maximum.slice(0, 7)}-01`, maximum]],
    ['Past 3 months', [shiftIso(maximum, -90), maximum]],
  ];
  const active = presets.find(([, range]) => range[0] === from && range[1] === to)?.[0] || 'Custom';
  function showCustom() {
    setDraftFrom(from);
    setDraftTo(to);
    setHover('');
    const value = to || from || maximum;
    setViewYear(Number(value.slice(0, 4)));
    setViewMonth(Number(value.slice(5, 7)) - 1);
    setCustom(true);
  }
  function pick(iso) {
    if (!draftFrom || (draftFrom && draftTo)) {
      setDraftFrom(iso);
      setDraftTo('');
    } else if (iso < draftFrom) {
      setDraftFrom(iso);
      setDraftTo('');
    } else setDraftTo(iso);
  }
  function step(delta) {
    const date = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(date.getUTCFullYear());
    setViewMonth(date.getUTCMonth());
  }
  const right = new Date(Date.UTC(viewYear, viewMonth + 1, 1));
  return (
    <div className="date-filter audit-date-filter" ref={ref}>
      <button
        type="button"
        className={`date-trigger ${open ? 'open' : ''}`}
        onClick={() => {
          setOpen((value) => !value);
          setCustom(false);
        }}
      >
        <span className="cal-ico">▦</span>
        <span>
          <small>{label}</small>
          <b>{from || to ? rangeLabel(from, to) : 'All dates'}</b>
        </span>
        <span className="caret">▾</span>
      </button>
      {open && (
        <div className="date-pop">
          <div className="date-presets">
            {presets.map(([label, range]) => (
              <button
                type="button"
                key={label}
                className={`date-preset ${active === label ? 'active' : ''}`}
                onMouseEnter={() => setCustom(false)}
                onClick={() => {
                  onApply(...range);
                  setOpen(false);
                }}
              >
                {label}
                {active === label && <span className="ck">✓</span>}
              </button>
            ))}
            <button
              type="button"
              className={`date-preset custom ${active === 'Custom' ? 'active' : ''}`}
              onMouseEnter={showCustom}
              onClick={showCustom}
            >
              Custom range<span className="ck">›</span>
            </button>
          </div>
          {custom && (
            <div className="date-cal">
              <div className="range-head">
                <div>
                  <label>From</label>
                  <b className={draftFrom ? '' : 'empty'}>{draftFrom ? formatShortDate(draftFrom) : 'Select date'}</b>
                </div>
                <div>
                  <label>To</label>
                  <b className={draftTo ? '' : 'empty'}>{draftTo ? formatShortDate(draftTo) : 'Select date'}</b>
                </div>
              </div>
              <div className="cal-wrap">
                <div>
                  <div className="cal-nav">
                    <button type="button" onClick={() => step(-1)}>
                      ‹
                    </button>
                    <b>{monthName(viewYear, viewMonth)}</b>
                    <span />
                  </div>
                  <AuditMonthGrid
                    year={viewYear}
                    month={viewMonth}
                    from={draftFrom}
                    to={draftTo}
                    hoverIso={hover}
                    onPick={pick}
                    onHover={setHover}
                    maxIso={maximum}
                  />
                </div>
                <div>
                  <div className="cal-nav">
                    <span />
                    <b>{monthName(right.getUTCFullYear(), right.getUTCMonth())}</b>
                    <button type="button" onClick={() => step(1)}>
                      ›
                    </button>
                  </div>
                  <AuditMonthGrid
                    year={right.getUTCFullYear()}
                    month={right.getUTCMonth()}
                    from={draftFrom}
                    to={draftTo}
                    hoverIso={hover}
                    onPick={pick}
                    onHover={setHover}
                    maxIso={maximum}
                  />
                </div>
              </div>
              <div className="date-foot">
                <button type="button" className="btn btn-secondary btn-small" onClick={() => setCustom(false)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={!draftFrom}
                  onClick={() => {
                    onApply(draftFrom, draftTo || draftFrom);
                    setOpen(false);
                    setCustom(false);
                  }}
                >
                  Apply range
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StatusOrb({ state = 'checking' }) {
  return (
    <span className={`audit-status-orb ${state}`} aria-hidden="true">
      <i />
      <i />
      <b>{state === 'healthy' ? '✓' : state === 'offline' ? '!' : '•'}</b>
    </span>
  );
}

function AuditLaunchLoader() {
  return (
    <main className="audit-loading audit-launch-loader" role="status" aria-live="polite">
      <div className="audit-loader-scene" aria-hidden="true">
        <span className="audit-loader-core">
          <Logo />
        </span>
        <i className="loader-orbit orbit-one">
          <b>✓</b>
        </i>
        <i className="loader-orbit orbit-two">
          <b>AI</b>
        </i>
        <i className="loader-orbit orbit-three">
          <b>↻</b>
        </i>
        <span className="audit-loader-scan" />
      </div>
      <span className="audit-loader-eyebrow">Secure workspace startup</span>
      <h2>Preparing Conversation Audit</h2>
      <p>Connecting access, Intercom agents and saved audit history…</p>
      <div className="audit-loader-steps">
        <span className="active">
          <i />
          Verify access
        </span>
        <span>
          <i />
          Connect services
        </span>
        <span>
          <i />
          Restore history
        </span>
      </div>
    </main>
  );
}

function clockText(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  return minutes ? `${minutes}m ${String(total % 60).padStart(2, '0')}s` : `${total}s`;
}

// Everything shown here comes from the saved batch itself: real counts, real stage, real times.
function ProgressReport({ job, results, running, elapsed, pace }) {
  const direct = job.mode === 'direct';
  const finished = ['completed', 'cancelled', 'failed'].includes(job.status);
  const stage = String(job.stage || '');
  const total = Number(job.total || 0);
  const processed = Number(job.processed || 0);
  const selection = job.selection;
  const selectionDone = direct || selection?.completed || processed > 0 || finished || /Sample ready|ledger|Removing|Matching|Scoring|Fetching|Saved|Excluded/i.test(stage);
  const prepareDone = processed > 0 || finished || /Scoring|Matching|Removing/i.test(stage);
  const completed = job.status === 'completed';
  const stored = results.filter((item) => item.status === 'completed').length;
  const expected = Number(job.evaluations || 0);
  const left = pace && total > processed ? (total - processed) * pace.perChat : null;
  const started = Date.parse(job.createdAt || '');
  const ended = Date.parse(job.finishedAt || job.updatedAt || '');
  const totalTime = finished && started && ended ? (ended - started) / 1000 : null;
  const slow = running && /cooldown|retry|slowly/i.test(stage);
  const steps = [
    {
      label: direct ? 'Chats received' : 'Finding chats',
      detail: direct ? `${total} to audit` : selectionDone ? `${total} chat${total === 1 ? '' : 's'} chosen` : selection ? `${selection.checked} of ${selection.available} checked` : 'Starting',
      state: selectionDone ? 'done' : 'active',
    },
    { label: 'Preparing timings', detail: 'FRT, ART and AHT', state: !selectionDone ? 'todo' : prepareDone ? 'done' : 'active' },
    {
      label: 'Scoring',
      detail: `${processed} of ${total} chats`,
      state: completed ? 'done' : finished ? 'stopped' : prepareDone ? 'active' : 'todo',
    },
    { label: 'Saved', detail: completed ? `${expected} result${expected === 1 ? '' : 's'}` : 'After every chat', state: completed ? 'done' : 'todo' },
  ];
  return (
    <section className="progress-report" aria-label="Audit progress report" aria-live="polite">
      <ol className="progress-steps">
        {steps.map((step) => (
          <li key={step.label} className={step.state}>
            <i aria-hidden="true">{step.state === 'done' ? '✓' : step.state === 'stopped' ? '■' : ''}</i>
            <b>{step.label}</b>
            <small>{step.detail}</small>
          </li>
        ))}
      </ol>
      <dl className="progress-facts">
        <div>
          <dt>Saved so far</dt>
          <dd>{expected}<small> agent result{expected === 1 ? '' : 's'}</small></dd>
        </div>
        <div>
          <dt>{finished ? 'Total time' : 'Time on this run'}</dt>
          <dd>{clockText(finished ? totalTime ?? 0 : elapsed)}</dd>
        </div>
        {!finished && (
          <div>
            <dt>Time left</dt>
            <dd>{left != null ? `about ${clockText(Math.ceil(left / 10) * 10)}` : 'Working it out…'}</dd>
          </div>
        )}
        {pace && (
          <div>
            <dt>Pace</dt>
            <dd>{clockText(pace.perChat)}<small> per chat</small></dd>
          </div>
        )}
        {Number(job.skipped) > 0 && (
          <div>
            <dt>Skipped</dt>
            <dd>{job.skipped}</dd>
          </div>
        )}
        {Number(job.failed) > 0 && (
          <div className="bad">
            <dt>Failed</dt>
            <dd>{job.failed}</dd>
          </div>
        )}
      </dl>
      {running && job.currentConversationId && <p className="progress-now">Working on conversation {job.currentConversationId}</p>}
      {slow && <p className="progress-note">Gemini is slow to answer right now. This chat is retrying on its own and nothing is lost.</p>}
      {completed && (
        <div className={`save-banner ${stored === expected ? 'ok' : 'warn'}`} role="status">
          <b>{stored === expected ? '✓ Audit complete and saved' : 'Audit finished, please check the saved results'}</b>
          <span>
            {stored === expected
              ? `Batch #${job.id} is in Audit history with ${stored} agent result${stored === 1 ? '' : 's'} from ${job.completed} conversation${Number(job.completed) === 1 ? '' : 's'}${Number(job.skipped) ? `, ${job.skipped} skipped` : ''}${Number(job.failed) ? `, ${job.failed} failed` : ''}. Finished ${formatDate(job.finishedAt || job.updatedAt)}.`
              : `Only ${stored} of ${expected} saved results are showing. Open this batch again from Audit history to confirm.`}
          </span>
        </div>
      )}
      {job.status === 'cancelled' && (
        <div className="save-banner warn" role="status">
          <b>Audit cancelled</b>
          <span>{`The ${stored} result${stored === 1 ? '' : 's'} finished before cancelling ${stored === 1 ? 'is' : 'are'} saved in Audit history.`}</span>
        </div>
      )}
      {job.status === 'paused' && (
        <div className="save-banner warn" role="status">
          <b>Audit paused</b>
          <span>{`${stored} result${stored === 1 ? '' : 's'} saved. Resume any time from this page or Audit history.`}</span>
        </div>
      )}
    </section>
  );
}

function BatchRerunPanel({ run, onCancel, onRetry, onDismiss, onOpen }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!run.running) return undefined; const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [run.running]);
  const pct = (value) => (value == null ? '-' : `${Math.round(value * 1000) / 10}%`);
  const outcomeText = (value) => (value === 'critical_fail' ? 'Critical failure' : value === 'pass' ? 'Pass' : value === 'fail' ? 'Below pass mark' : '');
  const clock = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`; };
  const done = run.items.filter((item) => item.status === 'done');
  const failed = run.items.filter((item) => item.status === 'failed');
  const changed = done.filter((item) => item.changes.length || item.before.outcome !== item.after.outcome || Math.abs(item.before.total - item.after.total) > 0.0005);
  const better = changed.filter((item) => item.after.total > item.before.total + 0.0005);
  const worse = changed.filter((item) => item.after.total < item.before.total - 0.0005);
  const average = (list, key) => (list.length ? list.reduce((sum, item) => sum + item[key].total, 0) / list.length : null);
  const elapsed = (run.finishedAt || now) - run.startedAt;
  const remaining = run.total - run.done;
  const fresh = run.done - (run.base || 0);
  const eta = run.running && fresh > 0 ? (elapsed / fresh) * remaining : null;
  const percent = run.total ? Math.round((run.done / run.total) * 100) : 0;
  return (
    <section className={`rerun-panel${run.running ? ' running' : ' finished'}`} role="status" aria-live="polite">
      <div className="rerun-head">
        <div>
          <b>{run.running ? 'Rerunning this batch with AI' : run.cancelled ? 'Rerun stopped' : 'Rerun finished'}</b>
          <small>{run.running ? `${run.done} of ${run.total} audited again \u00B7 ${clock(elapsed)} elapsed${eta ? ` \u00B7 about ${clock(eta)} left` : ''}` : `${done.length} of ${run.total} audited again in ${clock(elapsed)}${failed.length ? ` · ${failed.length} could not be` : ''}`}</small>
        </div>
        <div className="rerun-actions">
          {run.running ? <button type="button" onClick={onCancel}>Stop after current</button> : null}
          {!run.running && failed.length ? <button type="button" onClick={() => onRetry(failed.map((item) => item.id))}>Retry {failed.length} failed</button> : null}
          {!run.running ? <button type="button" onClick={onDismiss}>Dismiss</button> : null}
        </div>
      </div>
      <div className="rerun-bar" aria-hidden="true"><i style={{ width: `${percent}%` }} /></div>
      {run.running && (run.pauseUntil || 0) > now ? <p className="rerun-now">The AI provider asked for a short pause. Waiting about {Math.max(1, Math.ceil((run.pauseUntil - now) / 1000))}s, then the affected conversations are tried again automatically.</p> : null}
      {run.running && run.current.length ? <p className="rerun-now">Auditing now: {run.current.map((item) => item.agentName || item.conversationId).join(', ')}</p> : null}
      {run.running && !run.current.length && run.items.length === 0 ? <p className="rerun-now">Starting. The first results usually take about half a minute.</p> : null}
      {!run.running || done.length ? (
        <div className="rerun-stats">
          <div><b>{changed.length}</b><span>verdicts changed</span></div>
          <div className="good"><b>{better.length}</b><span>scored higher</span></div>
          <div className="bad"><b>{worse.length}</b><span>scored lower</span></div>
          <div><b>{done.length - changed.length}</b><span>unchanged</span></div>
          <div><b>{pct(average(done, 'before'))} {'\u2192'} {pct(average(done, 'after'))}</b><span>average score</span></div>
        </div>
      ) : null}
      {changed.length ? (
        <details className="rerun-list" open={!run.running}>
          <summary>{changed.length} conversation{changed.length === 1 ? '' : 's'} changed</summary>
          <ul>
            {changed.map((item) => (
              <li key={item.id}>
                <div>
                  <b>{item.agentName || 'Agent'} {'\u00B7'} {item.conversationId}</b>
                  <span>{pct(item.before.total)} {outcomeText(item.before.outcome)} {'\u2192'} {pct(item.after.total)} {outcomeText(item.after.outcome)}</span>
                  {item.changes.length ? <small>{item.changes.map((change) => `${change.name} now ${change.to}`).join(' \u00B7 ')}</small> : null}
                  {item.snippets ? <small>{item.snippets} saved snippet{item.snippets === 1 ? '' : 's'} applied</small> : null}
                </div>
                <button type="button" onClick={() => onOpen(item.id)}>View result</button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {failed.length ? (
        <details className="rerun-list failed" open>
          <summary>{failed.length} could not be audited again (earlier result kept)</summary>
          <ul>{failed.map((item) => <li key={item.id}><div><b>{item.agentName || 'Agent'} {'\u00B7'} {item.conversationId}</b><small>{item.error}</small></div></li>)}</ul>
        </details>
      ) : null}
      {!run.running && done.length && !changed.length ? <p className="rerun-now">Every verdict came out the same as before.</p> : null}
    </section>
  );
}

function AuditBatchPreparation({ elapsed = 0, direct = false, requested = 0 }) {
  const steps = direct
    ? [
        ['Validating conversation IDs', 'Checking that each Intercom conversation can be opened.'],
        ['Creating the saved batch', 'The audit will appear in history as soon as preparation finishes.'],
      ]
    : [
        ['Finding eligible conversations', 'Bot-only chats and conversations without a meaningful agent reply are excluded.'],
        ['Comparing recent candidates', 'The strongest samples are selected by the chosen agent’s own message count.'],
        ['Creating the saved batch', 'Progress will be saved after every conversation.'],
      ];
  const active = Math.min(steps.length - 1, Math.floor(elapsed / 8));
  return (
    <section className="audit-batch-preparation" role="status" aria-live="polite">
      <div className="audit-loader-scene compact" aria-hidden="true">
        <span className="audit-loader-core">
          <Logo />
        </span>
        <i className="loader-orbit orbit-one">
          <b>✓</b>
        </i>
        <i className="loader-orbit orbit-two">
          <b>QA</b>
        </i>
        <i className="loader-orbit orbit-three">
          <b>AI</b>
        </i>
        <span className="audit-loader-scan" />
      </div>
      <span className="audit-loader-eyebrow">Building a reliable sample</span>
      <h2>{steps[active][0]}</h2>
      <p>{steps[active][1]}</p>
      <div className="batch-preparation-meta">
        <b>{elapsed}s</b>
        <span>
          {direct
            ? `${requested} requested conversation${requested === 1 ? '' : 's'}`
            : `${requested} priority conversation${requested === 1 ? '' : 's'}`}
        </span>
      </div>
      <div className="audit-loader-steps">
        {steps.map(([label], index) => (
          <span key={label} className={index === active ? 'active' : index < active ? 'complete' : ''}>
            <i />
            {label}
          </span>
        ))}
      </div>
      <small>
        This preparation can take longer for wide date ranges because Intercom candidates are checked before the batch is saved.
      </small>
    </section>
  );
}

function ConnectionLogo({ type, state }) {
  const common = { viewBox: '0 0 32 32', 'aria-hidden': true };
  return (
    <span className={`connection-logo ${type} ${state}`}>
      {type === 'intercom' ? (
        <svg {...common}>
          <rect x="5" y="4" width="22" height="24" rx="6" />
          <path d="M10 10v8m4-8v9m4-9v9m4-9v8M9 22c4.5 3 9.5 3 14 0" />
        </svg>
      ) : type === 'gemini' ? (
        <svg {...common}>
          <path d="M16 3c1.6 7.4 5.6 11.4 13 13-7.4 1.6-11.4 5.6-13 13-1.6-7.4-5.6-11.4-13-13C10.4 14.4 14.4 10.4 16 3Z" />
        </svg>
      ) : (
        <svg {...common}>
          <path d="M5 7.5c5-1.2 8.6-.4 11 2.3 2.4-2.7 6-3.5 11-2.3v19c-4.8-1-8.5-.2-11 2.3-2.5-2.5-6.2-3.3-11-2.3Z" />
          <path d="M16 10v18" />
        </svg>
      )}
      <i />
    </span>
  );
}

function Metric({ label, value, detail, tone = '' }) {
  const icon = /quality/i.test(label)
    ? 'Q'
    : /efficiency/i.test(label)
      ? 'E'
      : /complexity/i.test(label)
        ? 'C'
      : /final/i.test(label)
        ? '★'
        : /review/i.test(label)
          ? '!'
          : /flag/i.test(label) ? '⚑' : /risk/i.test(label) ? '▲'
          : /chat/i.test(label)
            ? '✓'
            : '#';
  const numeric = Number(value);
  const scoreTone =
    /average/i.test(label) && Number.isFinite(numeric) ? (numeric >= 8 ? 'score-good' : numeric >= 6 ? 'score-watch' : 'score-risk') : '';
  return (
    <div className={`audit-metric ${tone} ${scoreTone}`}>
      <i aria-hidden="true">{icon}</i>
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  );
}

function ThresholdGroup({ title, value, onChange, note }) {
  const update = (key, raw, multiplier = 1) => onChange({ ...value, [key]: Math.max(1, Math.round(Number(raw || 0) * multiplier)) });
  return (
    <fieldset className="threshold-editor">
      <legend>{title}</legend>
      <p>{note}</p>
      <div>
        <label>
          FRT target<small>seconds</small>
          <input type="number" min="1" max="600" value={value.frtSeconds} onChange={(event) => update('frtSeconds', event.target.value)} />
        </label>
        <label>
          ART target<small>seconds</small>
          <input type="number" min="1" max="1800" value={value.artSeconds} onChange={(event) => update('artSeconds', event.target.value)} />
        </label>
        <label>
          AHT target<small>minutes</small>
          <input
            type="number"
            min="1"
            max="240"
            step="1"
            value={Math.round(value.ahtSeconds / 60)}
            onChange={(event) => update('ahtSeconds', event.target.value, 60)}
          />
        </label>
      </div>
    </fieldset>
  );
}

const SETTINGS_SECTIONS = [
  ['settings-agents', 'Agents & levels', '◉', 'Intercom agents and support level'],
  ['settings-access', 'Authorized auditors', '⚿', 'Who can run and review audits'],
  ['settings-self', 'My Audits access', '☺', 'Agents who can see their own results'],
  ['settings-prompt', 'Audit prompt', '✎', 'Edit what the AI auditor reads'],
  ['settings-models', 'Model chain', '⇄', 'Gemini failover order'],
  ['settings-keys', 'Developer keys', '⌗', 'Temporary testing keys'],
  ['settings-thresholds', 'Efficiency targets', '◔', 'FRT, ART and AHT thresholds'],
];

function AuditSnippetEditor({ snippet, busy, onSave, onDelete, onVerify }) {
  const [draft, setDraft] = useState({
    title: snippet.title || '',
    triggerTerms: snippet.triggerTerms || '',
    instruction: snippet.instruction || '',
    active: snippet.active !== false,
  });
  useEffect(
    () =>
      setDraft({
        title: snippet.title || '',
        triggerTerms: snippet.triggerTerms || '',
        instruction: snippet.instruction || '',
        active: snippet.active !== false,
      }),
    [snippet.id, snippet.updatedAt],
  );
  // The main button says what pressing it will do, and rests as a disabled status once nothing is left to save.
  const verified = !snippet.verification || snippet.verification === 'verified';
  const wasActive = snippet.active !== false;
  const textChanged = draft.title !== (snippet.title || '') || draft.triggerTerms !== (snippet.triggerTerms || '') || draft.instruction !== (snippet.instruction || '');
  const saveState = !verified
    ? { label: 'Verify and activate rule', hint: 'Checks the rule against the FAQ and Notices, then activates it.', tone: 'verify', idle: false }
    : textChanged
      ? { label: draft.active === wasActive ? 'Save edits' : draft.active ? 'Save edits and activate' : 'Save edits and deactivate', hint: 'Saves your edits to this rule.', tone: draft.active === wasActive ? 'save' : draft.active ? 'activate' : 'deactivate', idle: false }
      : draft.active !== wasActive
        ? { label: draft.active ? 'Activate rule' : 'Deactivate rule', hint: draft.active ? 'Future audits will follow this rule.' : 'Future audits will ignore this rule.', tone: draft.active ? 'activate' : 'deactivate', idle: false }
        : { label: wasActive ? '✓ Active · nothing to save' : 'Inactive · nothing to save', hint: 'No unsaved changes.', tone: wasActive ? 'on' : 'off', idle: true };
  return (
    <article className={`audit-snippet-card ${draft.active ? '' : 'inactive'}`}>
      <header>
        <div>
          <span>{[snippet.sourceType, ({pending:'Awaiting verification',needs_review:'Needs review',verified:'Verified'})[snippet.verification] || (draft.active ? 'Active guidance' : 'Inactive guidance')].filter(Boolean).join(' · ')}</span>
          <h3>{draft.title || `Audit snippet #${snippet.id}`}</h3>
        </div>
        <label>
          <input type="checkbox" disabled={busy || (snippet.verification && snippet.verification !== 'verified')} checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /> Active
        </label>
      </header>
      <label>
        Title
        <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
      </label>
      <label>
        Trigger terms
        <input value={draft.triggerTerms} onChange={(event) => setDraft({ ...draft, triggerTerms: event.target.value })} />
      </label>
      <label>
        Audit instruction
        <textarea rows={5} value={draft.instruction} onChange={(event) => setDraft({ ...draft, instruction: event.target.value })} />
      </label>
      {snippet.justification && <section><strong>Reviewer justification</strong><p>{snippet.justification}</p>{snippet.oldScore != null && <p>Changed from {String(snippet.oldScore)} to {String(snippet.score)}</p>}</section>}
      {snippet.verificationNote && <p>{snippet.verificationNote}</p>}
      <div className="audit-snippet-meta">
        <span>Approved {formatDate(snippet.approvedAt || snippet.createdAt)}</span>
        <span>{snippet.evidence?.length || 0} FAQ/Notice references</span>
        <span>Source result #{snippet.resultId}</span>
      </div>
      {snippet.evidence?.length > 0 && (
        <details className="audit-snippet-evidence">
          <summary>Supporting FAQ and Notice references</summary>
          {snippet.evidence.map((item, index) => (
            <div key={`${item.url || item.title || 'evidence'}-${index}`}>
              <b>{item.kind || 'Knowledge'}</b>{item.quote && <blockquote>{item.quote}</blockquote>}
              {item.url ? (
                <a href={item.url} target="_blank" rel="noreferrer">
                  {item.title || item.url} ↗
                </a>
              ) : (
                <span>{item.title || 'Stored evidence reference'}</span>
              )}
            </div>
          ))}
        </details>
      )}
      <footer>
        <button disabled={busy} onClick={() => onVerify(snippet)}>Verify and rewrite rule as per FAQ and notices</button>
        <button className="danger" disabled={busy} onClick={() => onDelete(snippet)}>
          Delete
        </button>
        <button className={`primary tone-${saveState.tone} ${saveState.idle ? 'is-saved' : ''}`} disabled={busy || saveState.idle || draft.instruction.trim().length < 20} onClick={() => onSave(snippet, draft)} title={saveState.hint}>
          {saveState.label}
        </button>
      </footer>
    </article>
  );
}

function AuditTip({ text, label = 'More information' }) {
  return (
    <span className="audit-tip" tabIndex="0" aria-label={`${label}: ${text}`}>
      <b aria-hidden="true">i</b>
      <span role="tooltip">{text}</span>
    </span>
  );
}

function ScoreRing({ value }) {
  const score = Math.max(0, Math.min(10, Number(value) || 0));
  return (
    <div className="score-ring" style={{ '--score': `${score * 10}%` }}>
      <span>
        <b>{score.toFixed(2).replace(/\.00$/, '')}</b>
        <small>/10</small>
      </span>
    </div>
  );
}

function conversationHref(result) {
  const saved = String(result?.intercomLink || '');
  if (/^https:\/\/app\.intercom\.com\/a\/inbox\//i.test(saved)) return saved;
  return `https://app.intercom.com/a/inbox/_/inbox/search?query=${encodeURIComponent(result?.conversationId || '')}`;
}

function CopyConversationId({ value }) {
  const [copied, setCopied] = useState(false);
  async function copy(event) {
    event.preventDefault();
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(String(value || ''));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* The linked ID remains selectable if clipboard access is blocked. */
    }
  }
  return (
    <button
      type="button"
      className={`copy-conversation ${copied ? 'copied' : ''}`}
      onClick={copy}
      title="Copy conversation ID"
      aria-label={`Copy conversation ${value}`}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function AhtVerification({ result }) {
  const metrics = result?.metrics || {};
  const cycles = metrics.ahtCycles || [];
  const unavailable = metrics.timingUnavailableReasons || [];
  if (!cycles.length && !unavailable.length && !metrics.assignmentEvidence) return null;
  const stamp = (seconds) => (seconds ? formatDate(new Date(Number(seconds) * 1000).toISOString()) : 'Unavailable');
  return (
    <details className="aht-verification">
      <summary>
        <span>Timing details</span>
        <small>
          {cycles.length} handling episode{cycles.length === 1 ? '' : 's'} · how each time was measured
        </small>
      </summary>
      {metrics.assignmentEvidence && (
        <div className="timing-provenance">
          <b>{metrics.assignmentEvidence.inferred ? 'Recovered assignment anchor' : 'Explicit assignment anchor'}</b>
          <span>
            {stamp(metrics.assignmentEvidence.at)} · event {metrics.assignmentEvidence.eventId || 'Intercom event without ID'}
          </span>
          <small>
            {metrics.assignmentEvidence.actorId
              ? `Initiator ${metrics.assignmentEvidence.actorId}`
              : 'No initiator ID supplied — never treated as self-assignment'}
          </small>
        </div>
      )}
      {unavailable.length > 0 && (
        <div className="timing-unavailable">
          <b>Unavailable measurements</b>
          {unavailable.map((reason) => (
            <span key={reason}>{reason}</span>
          ))}
        </div>
      )}
      {cycles.map((cycle, index) => (
        <article key={cycle.replyId || index}>
          <div className="aht-episode-title">
            <b>
              Episode {index + 1} · {Math.floor(Number(cycle.seconds || 0) / 60)}m {Math.round(Number(cycle.seconds || 0)) % 60}s
            </b>
            <small>
              {cycle.basis === 'resumed_after_previous_handling_action'
                ? 'Resumed after preceding handled action'
                : cycle.basis === 'client_return'
                  ? 'Client returned'
                  : 'Assignment/episode became actionable'}
            </small>
          </div>
          <dl>
            <div>
              <dt>Ready</dt>
              <dd>{stamp(cycle.readyAt || cycle.startAt)}</dd>
            </div>
            <div>
              <dt>Counted from</dt>
              <dd>{stamp(cycle.startAt)}</dd>
            </div>
            <div>
              <dt>Reply sent</dt>
              <dd>{stamp(cycle.replyAt)}</dd>
            </div>
            <div>
              <dt>{cycle.endType || 'Handling end'}</dt>
              <dd>{stamp(cycle.endAt)}</dd>
            </div>
          </dl>
          <div className="aht-previous">
            {cycle.previousConversationId ? (
              <>
                <span>Previous client-visible reply</span>
                <a
                  href={
                    cycle.previousConversationLink ||
                    `https://app.intercom.com/a/inbox/_/inbox/search?query=${encodeURIComponent(cycle.previousConversationId)}`
                  }
                  target="_blank"
                  rel="noreferrer"
                >
                  Conversation {cycle.previousConversationId} ↗
                </a>
                <CopyConversationId value={cycle.previousConversationId} />
                <time>{stamp(cycle.previousReplyAt)}</time>
              </>
            ) : (
              <span>No earlier completed client-visible reply was available; this episode starts from its own ready time.</span>
            )}
          </div>
        </article>
      ))}
    </details>
  );
}

function TranscriptBody({ text, flags = [], highlight = false }) {
  const body = String(text || '');
  const oversized = body.length > 1400 || (body.match(/https?:\/\/|%2F/gi) || []).length > 4;
  const rendered = <HighlightedMessage text={body} flags={highlight ? flags : []} />;
  if (!oversized) return rendered;
  return (
    <details className="long-transcript-body">
      <summary>Long email content · Show full message</summary>
      <div>{rendered}</div>
    </details>
  );
}

function calculatedFinal(audit) {
  return Number(((Number(audit?.quality || 0) + Number(audit?.efficiency || 0) + Number(audit?.complexity || 0)) / 3).toFixed(2));
}
// ---- speed metrics -------------------------------------------------------------------------
function scoreTone(value) {
  const number = Number(value);
  return number >= 8 ? 'good' : number >= 6 ? 'watch' : 'risk';
}
function secondsText(value) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
  const total = Math.round(Number(value));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}
function numberOrNull(value) {
  return value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
}
// One conversation: first response time, average response time across its cycles, handling time.
function conversationTiming(metrics = {}) {
  const level2 = metrics.supportLevel === 'level2';
  const cycles = Array.isArray(metrics.responseTimes) ? metrics.responseTimes.map(Number).filter(Number.isFinite) : [];
  return {
    frt: level2 ? null : numberOrNull(metrics.frtSeconds),
    art: level2 || !cycles.length ? null : cycles.reduce((sum, value) => sum + value, 0) / cycles.length,
    artCycles: cycles.length,
    aht: numberOrNull(metrics.ahtSeconds),
    level2,
    targets: { frt: numberOrNull(metrics.frtTarget), art: numberOrNull(metrics.artTarget), aht: numberOrNull(metrics.ahtTarget) },
  };
}
// A batch: every conversation counts once, and a measurement that could not be taken is left out, not counted as 0.
function summarizeTiming(items = []) {
  const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
  const pick = (key) => items.map((item) => item[key]).filter((value) => Number.isFinite(value));
  const target = (key) => items.map((item) => item.targets?.[key]).find((value) => Number.isFinite(value)) ?? null;
  return {
    frt: mean(pick('frt')), art: mean(pick('art')), aht: mean(pick('aht')),
    frtCount: pick('frt').length, artCount: pick('art').length, ahtCount: pick('aht').length, total: items.length,
    targets: { frt: target('frt'), art: target('art'), aht: target('aht') },
  };
}
function timingTone(value, target) {
  if (!Number.isFinite(value) || !Number.isFinite(target)) return 'none';
  return value <= target ? 'hit' : 'miss';
}
const TIMING_LABELS = { frt: ['FRT', 'First response'], art: ['ART', 'Avg response'], aht: ['AHT', 'Handling time'] };
function TimingChips({ timing, label = 'Speed' }) {
  if (!timing) return null;
  return (
    <div className="timing-chips" role="group" aria-label={label}>
      {['frt', 'art', 'aht'].map((key) => {
        const value = timing[key];
        const target = timing.targets?.[key];
        const notApplicable = timing.level2 && key !== 'aht';
        const tone = notApplicable ? 'none' : timingTone(value, target);
        const hint = notApplicable
          ? 'Not applicable for Level 2 email support'
          : value == null
            ? 'Could not be measured for this conversation'
            : `${TIMING_LABELS[key][1]} ${secondsText(value)}${target != null ? ` · target ${secondsText(target)}` : ''}`;
        return (
          <span key={key} className={`timing-chip ${tone}` } title={hint}>
            <small>{TIMING_LABELS[key][0]}</small>
            <b>{notApplicable ? 'n/a' : secondsText(value)}</b>
          </span>
        );
      })}
    </div>
  );
}
function SpeedTile({ label, name, value, target, count, total }) {
  const tone = timingTone(value, target);
  return (
    <div className={`speed-tile ${tone}`} title={`${name}${target != null ? ` · target ${secondsText(target)}` : ''}`}>
      <span>{label}</span>
      <strong>{secondsText(value)}</strong>
      <small>
        {name}
        {target != null ? ` · target ${secondsText(target)}` : ''}
        {total > 0 && count < total ? ` · ${count} of ${total} measured` : ''}
      </small>
    </div>
  );
}

// ---- deduction presentation ------------------------------------------------------------------
// Excerpts saved by older audits can carry a raw transcript line after the message; cut it off.
function cleanExcerpt(value) {
  return String(value || '')
    .split(/\s*\d{4}-\d\d-\d\dT[\d:.]+Z\s*\|/)[0]
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
}
// Older saved sentences can read "The the agent" or start in lower case after name restoration.
function tidyText(value) {
  return String(value || '')
    .replace(/\b([Tt]he)\s+the\b/g, '$1')
    .replace(/(^|[.!?]\s+)([a-z])/g, (match, lead, letter) => lead + letter.toUpperCase())
    .trim();
}

// A level-based deduction explains the score level, not a mistake. New audits store the parts;
// older ones are read back out of their sentence.
function levelParts(item) {
  if (!item?.levelBased) return null;
  if (item.levelEarned || item.levelNext) return { earned: item.levelEarned || '', next: item.levelNext || '', nextScore: Number(item.levelScore) + 1 };
  const reason = String(item.reason || '');
  const fresh = reason.match(/Level reached \((\d+)\/10\): (.+?)\.\s*To score (\d+)\/10 it needed: (.+?)\.\s*No mistake/i);
  if (fresh) return { earned: fresh[2], next: fresh[4], nextScore: Number(fresh[3]) };
  const legacy = reason.match(/\(level (\d+): (.+?)\)\.\s*Level (\d+) requires: (.+?)\.\s*No single/i);
  if (legacy) return { earned: legacy[2], next: legacy[4], nextScore: Number(legacy[3]) };
  return { earned: '', next: '', nextScore: null, text: reason };
}

function displayDeductions(audit) {
  const scores = {
    quality: Number(audit?.quality || 0),
    efficiency: Number(audit?.efficiency || 0),
    process: Number(audit?.complexity || 0),
  };
  const comments = { quality: audit?.qualityComment, efficiency: audit?.efficiencyComment, process: audit?.complexityComment };
  const supplied = Array.isArray(audit?.deductions) ? audit.deductions : [];
  const output = [];
  for (const [category, score] of Object.entries(scores)) {
    const expected = Math.max(0, 10 - score);
    if (!expected) continue;
    const items = supplied.filter((item) => {
      const stored = String(item.category || '').toLowerCase();
      return category === 'process' ? stored.includes('process') || stored.includes('complex') : stored.includes(category);
    });
    const usable = items;
    if (!usable.length) continue;
    const totalWeight = usable.reduce((sum, item) => sum + Math.max(0.1, Number(item.pointsDeducted) || 1), 0);
    let allocated = 0;
    usable.forEach((item, index) => {
      const points =
        index === usable.length - 1
          ? Number((expected - allocated).toFixed(2))
          : Number(((expected * Math.max(0.1, Number(item.pointsDeducted) || 1)) / totalWeight).toFixed(2));
      allocated += points;
      output.push({ ...item, category, pointsDeducted: points });
    });
  }
  return output;
}

function cleanFlagPhrase(value) {
  const text = String(value || '').trim();
  const quoted = [...text.matchAll(/["“”']([^"“”']{6,})["“”']/g)].map((match) => match[1]).sort((a, b) => b.length - a.length)[0];
  return String(quoted || text.replace(/^(?:example\s*:\s*)?(?:the\s+)?agent\s*:\s*/i, ''))
    .trim()
    .replace(/^["“”']|["“”']$/g, '');
}
function flagSpecs(audit) {
  const deductionFlags = displayDeductions(audit)
    .filter((item) => cleanExcerpt(item.transcriptExample))
    .map((item) => ({ phrase: cleanFlagPhrase(cleanExcerpt(item.transcriptExample)), category: item.category, label: item.levelBased ? 'case evidence' : `${item.category} deduction` }));
  const accuracyFlags = (audit?.accuracyIssues || [])
    .filter((item) => item.wrongInformation)
    .map((item) => ({ phrase: cleanFlagPhrase(item.wrongInformation), category: 'accuracy', label: 'Incorrect information' }));
  return [...deductionFlags, ...accuracyFlags].filter((item) => item.phrase.length >= 5);
}
function flagSpan(text, phrase) {
  const source = String(text || '');
  const target = String(phrase || '');
  const exact = source.toLowerCase().indexOf(target.toLowerCase());
  if (exact >= 0) return { start: exact, end: exact + target.length };
  const terms = target.toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  if (terms.length < 2) return null;
  let cursor = 0;
  let best = null;
  for (const segment of source.split(/(?<=[.!?])\s+|\n+/)) {
    const start = source.indexOf(segment, cursor);
    cursor = Math.max(cursor, start + segment.length);
    const lower = segment.toLowerCase();
    const ratio = terms.filter((word) => lower.includes(word)).length / terms.length;
    if (ratio >= 0.7 && (!best || ratio > best.ratio)) best = { start, end: start + segment.length, ratio };
  }
  return best;
}
function matchedFlags(text, flags) {
  return flags.filter((flag) => !!flagSpan(text, flag.phrase));
}
function HighlightedMessage({ text, flags }) {
  const matches = matchedFlags(text, flags);
  if (!matches.length) return <>{text}</>;
  let parts = [{ text: String(text || ''), marked: false, category: '' }];
  for (const flag of matches)
    parts = parts.flatMap((part) => {
      if (part.marked) return [part];
      const span = flagSpan(part.text, flag.phrase);
      if (!span) return [part];
      return [
        { text: part.text.slice(0, span.start), marked: false },
        { text: part.text.slice(span.start, span.end), marked: true, category: flag.category },
        { text: part.text.slice(span.end), marked: false },
      ].filter((item) => item.text);
    });
  return (
    <>
      {parts.map((part, index) =>
        part.marked ? (
          <mark key={index} className={`flag-${part.category}`}>
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}
function formatSeconds(value) {
  const seconds = Math.max(0, Number(value) || 0);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
function timelineSeconds(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed / 1000 : 0;
}
function timelineKind(turn) {
  const body = String(turn?.body || '').trim();
  const role = turn?.kind || turn?.role || 'bot';
  const machineMarker = /^\[[a-z0-9_ -]+\]$/i.test(body);
  if (role === 'agent' && /note|internal/i.test(String(turn?.partType || ''))) return 'internal-note';
  // Intercom can attach event-like part types to delivered email replies. A
  // genuine human-authored body must retain its client/agent presentation.
  if (body && !machineMarker && (role === 'client' || role === 'agent')) return role;
  if (machineMarker || /assign|attribute|close|snooze|open|sla/i.test(turn?.partType || '')) return 'event';
  return role;
}
function isFailedEvaluation(result) {
  return result.scorecard ? ['fail','critical_fail'].includes(result.scorecard.outcome) : /below pass|fail/i.test(result.audit?.resolutionStatus || '');
}
function BatchRunner({ job, results = [] }) {
  if (!job) return null;
  const dates = results.map(item => item.conversationDate).filter(value => value && Number.isFinite(Date.parse(value))).sort();
  const selected = job.filters?.from || job.filters?.to;
  const formatDay = value => value && Number.isFinite(Date.parse(value)) ? new Date(value.length === 10 ? value + 'T12:00:00+06:00' : value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }) : '';
  const from = formatDay(selected ? job.filters.from : job.conversationPeriod?.from || dates[0]);
  const to = formatDay(selected ? job.filters.to : job.conversationPeriod?.to || dates[dates.length - 1]);
  const period = from && to && from !== to ? `${from} – ${to}` : from || to || 'Unavailable';
  return <span className="batch-facts"><span className="batch-fact"><i aria-hidden="true">▦</i><span><small>{selected ? 'AUDIT PERIOD' : 'CONVERSATION DATES'}</small><strong>{period}</strong></span></span><span className="batch-fact batch-owner"><i aria-hidden="true">◉</i><span><small>RUN BY</small><strong>{job.runnerName || job.runnerEmail || job.createdBy || 'Unavailable'}</strong>{job.runnerName && job.runnerEmail && job.runnerName !== job.runnerEmail && <small>{job.runnerEmail}</small>}</span></span></span>;
}

function elapsedLabel(seconds) {
  if (seconds === 0) return 'Same time';
  const units = [[86400,'day'],[3600,'hour'],[60,'minute'],[1,'second']];
  const parts = [];
  for (const [size,unit] of units) {
    const amount = Math.floor(seconds/size);
    if (amount) parts.push(amount+' '+unit+(amount === 1 ? '' : 's'));
    seconds %= size;
  }
  return parts.join(' and ')+' later';
}
function turnDomId(id) {
  return `audit-turn-${String(id || 'transcript').replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}
function deductionEvidenceTarget(item, index, timeline, metrics) {
  if (item?.evidenceId && timeline.some((turn) => String(turn.id) === String(item.evidenceId))) return item.evidenceId;
  // The saved quote, time and speaker identify one message. Match across every human or
  // automated message (not only the agent's) and use the saved time to pick the right
  // one when the same words appear more than once.
  const excerpt = cleanFlagPhrase(item?.transcriptExample || '');
  const savedAt = Number(item?.evidenceAt) || 0;
  const speakerKind = { agent: 'agent', client: 'client', automation: 'bot' }[item?.evidenceSpeaker] || '';
  const visible = timeline.filter((turn) => ['agent', 'client', 'bot'].includes(turn.timelineKind) && String(turn.body || '').trim());
  const distance = (turn) =>
    (savedAt ? Math.abs(Number(turn.at || 0) - savedAt) : 0) + (speakerKind && turn.timelineKind !== speakerKind ? 0.5 : 0);
  const closest = (list) => (list.length ? [...list].sort((a, b) => distance(a) - distance(b))[0] : null);
  if (excerpt) {
    const key = normalizeQuote(excerpt);
    const exact = closest(
      visible.filter((turn) => (key.length >= 5 ? normalizeQuote(turn.body).includes(key) : normalizeQuote(turn.body) === key)),
    );
    if (exact) return exact.id;
    // Older audits saved no time. Accept only a near-identical message; a wrong jump is worse than none.
    const terms = [...new Set(key.match(/[a-z0-9]{4,}/g) || [])];
    const fuzzy =
      !savedAt && terms.length >= 4
        ? closest(
            visible.filter((turn) => {
              const body = normalizeQuote(turn.body);
              return terms.filter((word) => body.includes(word)).length / terms.length >= 0.85;
            }),
          )
        : null;
    if (fuzzy) return fuzzy.id;
  }
  if (savedAt) {
    const byTime = closest(
      visible.filter((turn) => Math.abs(Number(turn.at || 0) - savedAt) <= 2 && (!speakerKind || turn.timelineKind === speakerKind)),
    );
    if (byTime) return byTime.id;
  }
  const reason = String(item?.reason || '').toLowerCase();
  if (/self.?assign/.test(reason)) return 'metric-self-assignment';
  if (/\bfrt\b|first response/.test(reason) && metrics.frtHit === false) return 'metric-frt';
  if (/\bart\b|agent response/.test(reason) && Number(metrics.artBreaches || 0) > 0)
    return (metrics.responseCycles || []).find((cycle) => cycle.breached)?.replyId
      ? `metric-art-${(metrics.responseCycles || []).find((cycle) => cycle.breached).replyId}`
      : timeline.some((turn) => turn.id === 'metric-art')
        ? 'metric-art'
        : null;
  if (/\baht\b|handling time/.test(reason) && metrics.ahtHit === false) return 'metric-aht';
  if (/investigation|chat holding|holding status/.test(reason))
    return metrics.investigationOnDelays?.[0]?.requestId || metrics.investigationOffDelays?.[0]?.replyId || 'transcript';
  return null;
}
// Efficiency comes from measurements, so every measurement that cost marks gets its own button
// to the exact marker in the transcript. Works on older audits too, using their saved metrics.
function efficiencyEvidenceTargets(item, timeline, metrics) {
  const has = (id) => timeline.some((turn) => String(turn.id) === String(id));
  const out = [];
  const add = (id, label) => {
    if (id && has(id) && !out.some((entry) => String(entry.id) === String(id))) out.push({ id, label });
  };
  const reason = String(item?.reason || '').toLowerCase();
  if (/self.?assign/.test(reason)) add('metric-self-assignment', 'View self-assignment evidence');
  if (/investigation status was switched off|chat holding/.test(reason)) {
    const fault = (metrics.investigationOffDelays || [])[(Number(item?.eventNumber) || 1) - 1] || (metrics.investigationOffDelays || [])[0];
    add(item?.evidenceId || fault?.disabledEventId, 'View when the status was turned off');
    add(fault?.replyId, 'View the reply it should have followed');
    if (out.length) return out;
  }
  if (metrics.frtSeconds != null && metrics.frtHit === false) add('metric-frt', 'View first response time');
  const breached = (metrics.responseCycles || []).filter((cycle) => cycle.breached);
  breached.forEach((cycle, number) =>
    add(`metric-art-${cycle.replyId || number}`, `View response delay ${number + 1} of ${breached.length}`),
  );
  if (!breached.length && Number(metrics.artBreaches || 0) > 0) add('metric-art', 'View response delays');
  if (metrics.ahtSeconds != null && (metrics.ahtHit === false || !out.length)) add('metric-aht', 'View handling time');
  if (metrics.ahtSeconds == null && !out.length) add('metric-aht-unavailable', 'View why handling time is unavailable');
  if (!out.length) {
    add('metric-frt', 'View first response time');
    add('metric-aht', 'View handling time');
  }
  return out;
}
const REASON_STOP_WORDS = new Set([
  'marks',
  'deducted',
  'because',
  'agent',
  'client',
  'trader',
  'before',
  'after',
  'during',
  'without',
  'which',
  'their',
  'there',
  'would',
  'could',
  'should',
  'being',
  'asked',
  'asking',
  'message',
  'response',
  'conversation',
  'customer',
  'support',
  'timing',
  'premature',
  'instead',
  'provide',
  'provided',
  'while',
  'about',
  'again',
  'other',
]);
function deductionEvidenceTargets(item, index, timeline, metrics) {
  const reason = String(item?.reason || '');
  if (/snooz|clos(?:e|ing|ure)/i.test(reason)) {
    const candidates = handlingEventAnchors(metrics || {}, 0).filter(a =>
      (a.partType === 'snoozed' ? /snooz/i : /clos/i).test(reason));
    const exact = candidates.filter(a => String(a.eventId) === String(item.evidenceId));
    const matched = exact.length ? exact : candidates.length === 1 ? candidates : [];
    const targets = matched.map(a => ({ id: anchorTargetId(a, timeline.map(t => t.id), timeline), label: a.label })).filter(t => t.id);
    if (targets.length) return targets;
  }
  if (item?.category === 'efficiency') return efficiencyEvidenceTargets(item, timeline, metrics);
  const id = deductionEvidenceTarget(item, index, timeline, metrics);
  if (id) return [{ id, label: item?.levelBased ? 'View what the client asked' : item?.evidenceApproximate ? 'View most likely message' : 'View evidence in conversation' }];
  // Older audits saved no usable quote. When one agent message is clearly what the reason is about, open it,
  // and say plainly that it is the most likely message rather than recorded evidence.
  const terms = [
    ...new Set(
      String(item?.reason || '')
        .toLowerCase()
        .match(/[a-z0-9]{5,}/g) || [],
    ),
  ].filter((word) => !REASON_STOP_WORDS.has(word));
  if (terms.length >= 2) {
    const scored = timeline
      .filter((turn) => turn.timelineKind === 'agent' && String(turn.body || '').trim())
      .map((turn) => ({ turn, score: terms.filter((word) => String(turn.body).toLowerCase().includes(word)).length }))
      .sort((a, b) => b.score - a.score);
    if (scored.length && scored[0].score >= 2 && (!scored[1] || scored[1].score < scored[0].score))
      return [{ id: scored[0].turn.id, label: 'View most likely message' }];
  }
  return [];
}
function normalizeQuote(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}
function jumpToEvidence(id) {
  const target = document.getElementById(turnDomId(id));
  if (!target) return;
  // Long emails are collapsed; open them so the flagged words are actually visible.
  target.querySelectorAll('details').forEach((details) => {
    details.open = true;
  });
  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.remove('evidence-focus');
  void target.offsetWidth;
  target.classList.add('evidence-focus');
  window.setTimeout(() => target.classList.remove('evidence-focus'), 2600);
}
function readableEvent(value) {
  const marker = String(value || '')
    .replace(/^\[|\]$/g, '')
    .replace(/_/g, ' ')
    .trim();
  return marker ? marker.replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Intercom event';
}
function comparisonTimeline(turns, result) {
  const items = turns.map((turn) => ({
    ...turn,
    at: timelineSeconds(turn.at || turn.createdAt),
    authorName: turn.authorName || turn.author || 'Unknown',
    timelineKind: timelineKind(turn),
  }));
  // PSTF results show the linked ticket thread; conversation timing markers do not apply to it.
  const metrics = result?.metrics?.pstf ? {} : result?.metrics || {};
  const liveAht = result?.scorecard?.track === "live_chat" ? liveChatEfficiency(metrics)[2] : null;
  const metricEvents = [];
  if (metrics.assignmentInferred && metrics.assignmentAt)
    metricEvents.push({
      id: 'metric-inferred-assignment',
      at: timelineSeconds(metrics.assignmentAt) + 0.02,
      timelineKind: 'metric',
      metricTone: 'hit',
      authorName: 'L2 timing anchor',
      body: 'AHT anchor recovered from the nearest Intercom assignment event because its assignee ID was missing',
    });
  if (metrics.selfAssigned && (metrics.selfAssignmentAt || metrics.assignmentAt))
    metricEvents.push({
      id: 'metric-self-assignment',
      at: timelineSeconds(metrics.selfAssignmentAt || metrics.assignmentAt) + 0.05,
      timelineKind: 'metric',
      metricTone: 'miss',
      authorName: 'Self-assignment violation',
      body: 'Agent assigned this conversation to themselves · Efficiency automatically set to 0/10',
    });
  if (metrics.firstResponseAt && metrics.frtSeconds != null)
    metricEvents.push({
      id: 'metric-frt',
      at: timelineSeconds(metrics.firstResponseAt) - 0.2,
      displayAt: timelineSeconds(metrics.firstResponseAt),
      timelineKind: 'metric',
      metricTone: metrics.frtHit === false ? 'miss' : 'hit',
      authorName: 'FRT',
      body: `${formatSeconds(metrics.frtSeconds)} · ${metrics.frtHit === false ? 'Missed' : 'Met'} 30s target`,
    });
  const responseCycles = Array.isArray(metrics.responseCycles) ? metrics.responseCycles : [];
  const breachedCycles = responseCycles.filter((cycle) => cycle.breached);
  breachedCycles.forEach((cycle, index) =>
    metricEvents.push({
      id: `metric-art-${cycle.replyId || index}`,
      at: timelineSeconds(cycle.replyAt) - 0.1,
      displayAt: timelineSeconds(cycle.replyAt),
      timelineKind: 'metric',
      metricTone: 'miss',
      authorName: result?.scorecard ? `Slower reply ${index + 1}` : `ART breach ${index + 1}`,
      body: result?.scorecard ? `${formatSeconds(cycle.seconds)} for this reply. ART is scored on the average.` : `${formatSeconds(cycle.seconds)} · Missed 90s target for this client-to-agent response cycle`,
    }),
  );
  // Results saved before per-cycle timing was introduced retain the aggregate marker.
  if (!responseCycles.length && metrics.finalMessageAt && Array.isArray(metrics.responseTimes) && metrics.responseTimes.length)
    metricEvents.push({
      id: 'metric-art',
      at: timelineSeconds(metrics.finalMessageAt) - 0.1,
      timelineKind: 'metric',
      metricTone: metrics.artBreaches ? 'miss' : 'hit',
      authorName: 'ART',
      body: `${metrics.artBreaches || 0} of ${metrics.responseTimes.length} response cycles missed the 90s target`,
    });
  if ((metrics.finalHandlingEventAt || metrics.finalMessageAt) && metrics.ahtSeconds != null)
    metricEvents.push({
      id: 'metric-aht',
      at: timelineSeconds(metrics.finalHandlingEventAt || metrics.finalMessageAt) + 0.1,
      timelineKind: 'metric',
      metricTone: liveAht ? (liveAht.status === 'breach' ? 'miss' : 'hit') : metrics.ahtHit === false ? 'miss' : 'hit',
      authorName: 'Average AHT',
      body: liveAht ? [liveAht.detail, ...(liveAht.reasons || [])].join(" ") : `${formatSeconds(metrics.ahtSeconds)} average across ${metrics.ahtMessageCount || metrics.ahtCycles?.length || 1} handling ${Number(metrics.ahtMessageCount || metrics.ahtCycles?.length || 1) === 1 ? 'episode' : 'episodes'} · ${metrics.ahtHit === false ? 'Missed' : 'Met'} ${formatSeconds(metrics.ahtTarget || (metrics.supportLevel === 'level2' ? 300 : 1200))} target · each episode ends at snooze/close`,
    });
  if (metrics.ahtSeconds == null && (metrics.finalMessageAt || metrics.firstResponseAt || metrics.assignmentAt))
    metricEvents.push({
      id: 'metric-aht-unavailable',
      at: timelineSeconds(metrics.finalMessageAt || metrics.firstResponseAt || metrics.assignmentAt) + 0.1,
      timelineKind: 'metric',
      metricTone: 'hit',
      authorName: 'Timing not measurable',
      body: 'FRT, ART or AHT could not be measured for this conversation. The page shows where the measurement starts; newer audits no longer deduct marks for an unmeasurable result.',
    });
  let previousAt = null;
  for (const item of [...items].sort((a,b) => a.at-b.at)) {
    if (!Number.isFinite(item.at) || item.at <= 0) continue;
    item.elapsedLabel = previousAt === null ? 'Transcript start' : elapsedLabel(Math.round(item.at-previousAt));
    previousAt = item.at;
  }
  return [...items, ...metricEvents].sort((a, b) => Number(a.at || 0) - Number(b.at || 0));
}

function ResultCard({ result, onCompare, onRetry, request }) {
  if (result.status !== 'completed')
    return (
      <article className={`audit-result-card ${result.status}`}>
        <div className="result-summary">
          <div>
            <div className="result-conversation-line">
              <a href={conversationHref(result)} target="_blank" rel="noreferrer">
                Conversation {result.conversationId} ↗
              </a>
              <CopyConversationId value={result.conversationId} />
            </div>
            <h3>{result.status === 'skipped' ? 'Excluded from scoring' : 'Audit could not complete'}</h3>
            <p>{result.skipReason || result.error}</p>
          </div>
          <div className="failed-result-actions">
            {result.status === 'failed' && onRetry && (
              <button type="button" onClick={() => onRetry(result.conversationId)}>
                Retry this audit
              </button>
            )}
            <span className="result-state">{result.status}</span>
          </div>
        </div>
      </article>
    );
  if (result.scorecard)
    return (
      <ScorecardResultCard request={request}
        result={result}
        onCompare={onCompare}
        conversationLine={
          <div className="result-conversation-line">
            <a href={conversationHref(result)} target="_blank" rel="noreferrer">
              Conversation {result.conversationId} ↗
            </a>
            <CopyConversationId value={result.conversationId} />
            {result.dispute && (
              <span className={`audit-dispute-status ${result.dispute.status}`}>
                {result.dispute.status === 'pending' ? 'Disputed' : result.dispute.status}
              </span>
            )}
          </div>
        }
      />
    );
  const audit = result.audit || {};
  const finalScore = calculatedFinal(audit);
  return (
    <article className="audit-result-card">
      <div className="result-summary">
        <div className="result-agent">
          <div className="result-conversation-line">
            <a href={conversationHref(result)} target="_blank" rel="noreferrer">
              Conversation {result.conversationId} ↗
            </a>
            <CopyConversationId value={result.conversationId} />
            {result.dispute && (
              <span className={`audit-dispute-status ${result.dispute.status}`}>
                {result.dispute.status === 'pending' ? 'Disputed' : result.dispute.status}
              </span>
            )}
          </div>
          <h3>{result.agentName}</h3>
          <p>{audit.primaryIssue || 'Conversation audit'}</p>
          <TimingChips timing={conversationTiming(result.metrics)} />
        </div>
        <ResultFacts key={result.id} result={result} request={request} />
        <div className="result-mini-scores">
          <span className={`score-${Number(audit.quality) >= 8 ? 'good' : Number(audit.quality) >= 6 ? 'watch' : 'risk'}`}>
            <small>Quality</small>
            <b>{audit.quality}</b>
          </span>
          <span className={`score-${Number(audit.efficiency) >= 8 ? 'good' : Number(audit.efficiency) >= 6 ? 'watch' : 'risk'}`}>
            <small>Efficiency</small>
            <b>{audit.efficiency}</b>
          </span>
          <span className={`score-${Number(audit.complexity) >= 8 ? 'good' : Number(audit.complexity) >= 6 ? 'watch' : 'risk'}`}>
            <small>Complexity</small>
            <b>{audit.complexity}</b>
          </span>
        </div>
        <ScoreRing value={finalScore} />
        <button type="button" className="view-result-button" onClick={() => onCompare(result)}>
          <span>View result</span>
          <i>→</i>
        </button>
      </div>
    </article>
  );
}

function DeductionItem({ item, index, timeline, metrics, resolutionStatus }) {
  const targets = deductionEvidenceTargets(item, index, timeline, metrics);
  const level = levelParts(item);
  const excerpt = cleanExcerpt(item.transcriptExample);
  const points = Number(item.pointsDeducted);
  // Audits saved before the wording change are re-worded from their stored measurements.
  const story = item.category === 'efficiency' && !item.numbers && !item.deterministic && !item.missingReason && metrics && Object.keys(metrics).length ? humanEfficiencyStory(metrics) : null;
  const numbers = item.numbers || story?.numbers || [];
  const action = story ? story.advice.replace(/^Next time, /, '').replace(/^./, (c) => c.toUpperCase()) : item.betterAction;
  return (
    <section className={`deduction deduct-${item.category}${level ? ' level' : ''}`}>
      <header>
        {!level && <span className="deduction-points">−{Number.isInteger(points) ? points : points.toFixed(1)}</span>}
        <span className="deduction-kind">{level ? 'Score level, not a mistake' : item.category === 'efficiency' ? 'Measured result' : 'Mistake found'}</span>
      </header>
      {level ? (
        level.earned || level.next ? (
          <dl className="level-facts">
            {level.earned && (
              <div>
                <dt>Score level</dt>
                <dd>{item.category === 'process' && ['awaiting_customer', 'unresolved', 'unknown', 'partially_resolved', 'escalated'].includes(resolutionStatus) ? `${tidyText(level.earned.replace(/\s+resolved\b.*$/i, ''))}. The case was not confirmed resolved in this audit.` : level.earned}</dd>
              </div>
            )}
            {level.next && (
              <div>
                <dt>Higher rubric level</dt>
                <dd>{level.next}. This describes a different level of work; it is not an instruction to change the case.</dd>
              </div>
            )}
          </dl>
        ) : (
          <p className="deduction-reason">{level.text}</p>
        )
      ) : (
        <p className="deduction-reason">{tidyText(story ? story.summary : item.reason)}</p>
      )}
      {numbers.length > 0 && (
        <p className="deduction-numbers">
          <b>Numbers</b>
          {numbers.map((entry) => (
            <span key={entry}>{entry}</span>
          ))}
        </p>
      )}
      {excerpt && (
        <blockquote className="deduction-quote">
          <span>{level ? 'Client asked' : 'Flagged message'}</span>
          {excerpt}
        </blockquote>
      )}
      {action && !level && (
        <p className="deduction-action">
          <b>Next time:</b> {tidyText(action)}
        </p>
      )}
      <div className="deduction-links">
        {targets.length ? (
          targets.map((target) => (
            <button type="button" key={target.id} className="deduction-evidence-link" onClick={() => jumpToEvidence(target.id)}>
              {target.label}
              <i aria-hidden="true">↓</i>
            </button>
          ))
        ) : (
          <small>{level ? 'Based on the whole conversation, so there is no single message to open.' : 'The evidence could not be matched to one message; this needs a manual review.'}</small>
        )}
      </div>
    </section>
  );
}

function MetricReview({ category, title, score, comment, correction, canReview, savingResult, onSave, deductions = [], timeline = [], metrics = {}, hideComment = false, resolutionStatus }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(score));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setEditing(false);
    setValue(String(score));
    setReason('');
    setError('');
  }, [savingResult, category]);
  const numeric = Number(value);
  const valid =
    value !== '' && Number.isInteger(numeric) && numeric >= 0 && numeric <= 10 && numeric !== Number(score) && reason.trim().length >= 10;
  return (
    <div className={`comparison-category ${category === 'complexity' ? 'process' : category}`}>
      <div className="metric-review-heading">
        <div className="metric-review-title">
          <b>{title}</b>
          <span className={`metric-review-score score-${scoreTone(score)}`}>
            {score}
            <small>/10</small>
          </span>
          {Number(score) < 10 && deductions.some(item => !item.levelBased) && <em>−{deductions.filter(item => !item.levelBased).reduce((sum, item) => sum + Number(item.pointsDeducted || 0), 0)}</em>}
        </div>
        {canReview && (
          <button
            type="button"
            className="metric-edit-button"
            onClick={() => {
              setValue(String(score));
              setReason('');
              setError('');
              setEditing(!editing);
            }}
            aria-expanded={editing}
          >
            Edit {title} score
          </button>
        )}
      </div>
      {!hideComment && comment && <p className="metric-review-comment">{tidyText(comment)}</p>}
      {deductions.length > 0 ? (
        <div className="deduction-list">
          {deductions.map((item, index) => (
            <DeductionItem key={index} item={item} index={index} timeline={timeline} metrics={metrics} resolutionStatus={resolutionStatus} />
          ))}
        </div>
      ) : (
        Number(score) < 10 && (
          <p className="deduction-empty">
            No itemised reason was saved for these {10 - Number(score)} marks. This audit ran before reasons were required; re-run it for a full explanation.
          </p>
        )
      )}
      {correction && (
        <p className="metric-correction-note">
          Corrected by {correction.reviewer}: {correction.reason}
        </p>
      )}
      {editing && (
        <form
          className="metric-edit-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!valid || busy) return;
            setBusy(true);
            setError('');
            try {
              await onSave(category, numeric, score, reason);
              setEditing(false);
              setReason('');
            } catch (err) {
              setError(err.message || 'Could not save this correction.');
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Corrected {title} score <AuditTip text="Enter a whole number from 0 to 10. Only this metric changes." />
            <input type="number" min="0" max="10" step="1" value={value} required onChange={(event) => setValue(event.target.value)} />
          </label>
          <label>
            Explanation for this {title} correction{' '}
            <AuditTip text="Explain the evidence and why this metric should change. The auditor will review the conversation and this explanation." />
            <textarea
              required
              minLength={10}
              maxLength={4000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={`Explain the ${title.toLowerCase()} correction…`}
            />
          </label>
          {error && (
            <p className="metric-edit-error" role="alert">
              {error}
            </p>
          )}
          <div className="metric-edit-actions">
            <button type="button" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" disabled={busy || !valid}>
              {busy ? 'Reviewing conversation…' : `Save ${title} correction`}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

// Scorecard evidence and Efficiency anchors resolve to a transcript message with the same resolvers the legacy view uses.
function scorecardJumpTarget(target, timeline, metrics) {
  if (target?.type === 'anchor') return anchorTargetId(target.anchor, timeline.map((turn) => turn.id), timeline);
  const item = evidenceAsDeduction(target?.evidence);
  const found = deductionEvidenceTarget(item, 0, timeline, metrics);
  if (found) return found;
  // PSTF findings can quote an internal note, which the customer-message resolver skips.
  const key = normalizeQuote(cleanFlagPhrase(item.transcriptExample));
  if (key.length < 5) return null;
  const note = timeline.find((turn) => turn.timelineKind === 'internal-note' && normalizeQuote(turn.body).includes(key));
  return note ? note.id : null;
}

// One slim line while a conversation is audited again. The server does the work in a single request, so the stage
// names follow the order the audit really runs in and are timed to a typical run; the bar eases toward the end
// and never claims to be finished before the result arrives.
const REAUDIT_STAGES = [
  [0, 'Reading the live conversation'],
  [4, 'Removing personal details'],
  [8, 'Matching current FAQs and notices'],
  [14, 'AI is scoring every criterion'],
  [40, 'A second reviewer is double-checking'],
  [70, 'Almost there, saving the new result'],
];
function ReauditProgress({ startedAt }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(timer); }, []);
  const seconds = Math.max(0, (now - (startedAt || now)) / 1000);
  let stage = 0;
  REAUDIT_STAGES.forEach(([from], index) => { if (seconds >= from) stage = index; });
  const fill = Math.min(94, 94 * (1 - Math.exp(-seconds / 38)));
  return (
    <div className="rv-progress" role="status" aria-live="polite" aria-label={`Auditing again: ${REAUDIT_STAGES[stage][1]}`}>
      <span className="rv-orb" aria-hidden="true"><i /></span>
      <span className="rv-stage" key={stage}>{REAUDIT_STAGES[stage][1]}<span className="rv-dots" aria-hidden="true"><b>.</b><b>.</b><b>.</b></span></span>
      <span className="rv-steps" aria-hidden="true">{REAUDIT_STAGES.map((_, index) => <i key={index} className={index < stage ? 'done' : index === stage ? 'now' : ''} />)}</span>
      <span className="rv-time">{Math.floor(seconds)}s</span>
      <span className="rv-bar" aria-hidden="true"><span style={{ width: `${fill}%` }} /></span>
    </div>
  );
}

function ReviewStepper({ info, onStep }) {
  if (!info || info.index < 0) return null;
  const hasPrev = info.index > 0;
  const hasNext = info.index < info.total - 1;
  return (
    <nav className="rv-step" aria-label="Move between conversations in this batch">
      <button type="button" disabled={!hasPrev} onClick={() => onStep(-1)} title={hasPrev ? 'Previous conversation (←)' : 'This is the first conversation in the batch'}>
        <span aria-hidden="true">‹</span> {hasPrev ? 'Previous' : 'No earlier'}
      </button>
      <span className="rv-step-count" aria-live="polite" title={info.label ? `Filter: ${info.label}` : 'All conversations in this batch'}>{info.index + 1} of {info.total}{info.label ? <em> · {info.label}</em> : null}</span>
      <button type="button" disabled={!hasNext} onClick={() => onStep(1)} title={hasNext ? 'Next conversation (→)' : 'This is the last conversation in the batch'}>
        {hasNext ? 'Next' : 'No more'} <span aria-hidden="true">›</span>
      </button>
    </nav>
  );
}

function ConversationReviewModal({ state, onClose, onStep, stepInfo, onReaudit, onSubmitDispute, onReviewDispute, onEditScore, onEditScorecard, onDraftSnippet, canReview, canCalibrate }) {
  const [confirmingReaudit, setConfirmingReaudit] = useState(false);
  const reauditKey = state?.result?.id;
  useEffect(() => { setConfirmingReaudit(false); }, [reauditKey]);
  useEffect(() => {
    if (!state || !stepInfo) return undefined;
    const onKey = (event) => {
      const tag = (event.target && event.target.tagName) || '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag) || event.target?.isContentEditable || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ArrowLeft' && stepInfo.index > 0) onStep(-1);
      if (event.key === 'ArrowRight' && stepInfo.index < stepInfo.total - 1) onStep(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state, stepInfo, onStep]);
  const [previewImage, setPreviewImage] = useState(null);
  const [showDispute, setShowDispute] = useState(false);
  const [reason, setReason] = useState('');
  const [metricKey, setMetricKey] = useState('');
  const [decisionNote, setDecisionNote] = useState('');
  const [correction, setCorrection] = useState('');
  const [saving, setSaving] = useState(false);
  if (!state) return null;
  const result = state.result || {};
  const disputeMetrics = [
    ...((result.scorecard?.critical?.items || []).map((item) => ({ ...item, critical: true }))),
    ...((result.scorecard?.clusters || []).map((item) => ({ ...item, critical: false }))),
  ];
  const needsMetric = disputeMetrics.length > 0;
  const verdictWord = (value) => (value === 'failed' ? 'Failed' : 'Met');
  const audit = result.audit || {};
  const turns = state.conversation?.turns || [];
  const deductions = displayDeductions(audit);
  const finalScore = calculatedFinal(audit);
  const flags = flagSpecs(audit);
  const timeline = comparisonTimeline(turns, result);
  const metrics = result.metrics || {};
  async function submit() {
    setSaving(true);
    try {
      await onSubmitDispute(result, reason, metricKey);
      setShowDispute(false);
      setReason('');
      setMetricKey('');
    } finally {
      setSaving(false);
    }
  }
  async function review(decision) {
    setSaving(true);
    try {
      await onReviewDispute(result, decision, decisionNote, correction);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div
      className="audit-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="audit-comparison-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Audit and conversation ${result.conversationId}`}
      >
        <header>
          <div>
            <span>Conversation review</span>
            <h2>
              {result.agentName} · {result.conversationId}
            </h2>
          </div>
          <ReviewStepper info={stepInfo} onStep={onStep} />
          <div>
            {onReaudit && result.status === 'completed' && result.scorecard && (
              confirmingReaudit && state.reaudit?.phase !== 'running' ? (
                <span className="rv-confirm" role="group" aria-label="Confirm audit again">
                  <span className="rv-confirm-text">Replace the current scores and verdict?</span>
                  <button type="button" className="rv-go" onClick={() => { setConfirmingReaudit(false); onReaudit(result); }}>Yes, audit again</button>
                  <button type="button" onClick={() => setConfirmingReaudit(false)}>Cancel</button>
                </span>
              ) : (
                <button type="button" className={`rv-reaudit${state.reaudit?.phase === 'running' ? ' busy' : ''}`} disabled={state.reaudit?.phase === 'running' || state.loading} onClick={() => setConfirmingReaudit(true)}>
                  {state.reaudit?.phase === 'running' ? (<><span className="rv-spin" aria-hidden="true" /> Auditing again…</>) : (<><span aria-hidden="true">✦</span> Audit Again with AI</>)}
                </button>
              )
            )}
            <CopyConversationId value={result.conversationId} />
            <a href={conversationHref(result)} target="_blank" rel="noreferrer">
              Open in Intercom ↗
            </a>
            <button type="button" onClick={onClose} aria-label="Close comparison">
              ×
            </button>
          </div>
        </header>
        {state.reaudit?.phase === 'running' && <ReauditProgress startedAt={state.reaudit.startedAt} />}
        {state.reaudit && state.reaudit.phase !== 'running' && (
          <div className={`rv-banner ${state.reaudit.phase}`} role="status" aria-live="polite">
            <span aria-hidden="true" className="rv-mark">{state.reaudit.phase === 'done' ? '✓' : '!'}</span>
            <span>{state.reaudit.message}</span>
            <button type="button" aria-label="Dismiss" onClick={() => onReaudit && onReaudit(null)}>×</button>
          </div>
        )}
        {state.loading ? (
          <div className="comparison-loading">
            <StatusOrb state="checking" />
            <h3>Loading the live Intercom conversation…</h3>
            <p>The transcript is fetched only for this view and is not added to audit history.</p>
          </div>
        ) : state.error ? (
          <div className="comparison-loading error">
            <h3>Could not load the conversation</h3>
            <p>{state.error}</p>
          </div>
        ) : (
          <div className="comparison-columns">
            <article className={`comparison-verdict${state.reaudit?.phase === 'running' ? ' rv-refreshing' : state.reaudit?.phase === 'done' ? ' rv-fresh' : ''}`}>
              {result.scorecard ? (
                <ScorecardVerdict turns={state.conversation?.turns || []}
                  result={result}
                  canReview={canReview}
                  canCalibrate={!!canCalibrate}
                  onDraftSnippet={canCalibrate ? (key, failed, reason) => onDraftSnippet(result, key, failed, reason) : undefined}
                  onEdit={(key, failed, reason, snippet) => onEditScorecard(result, key, failed, reason, snippet)}
                  onJump={(target) => {
                    const id = scorecardJumpTarget(target, timeline, metrics);
                    if (id) jumpToEvidence(id);
                  }}
                  canJump={(target) => !!scorecardJumpTarget(target, timeline, metrics)}
                />
              ) : (
              <>
              <section className="verdict-hero">
                <ScoreRing value={finalScore} />
                <div className="verdict-hero-copy">
                  <span>Final score</span>
                  <h3>{audit.primaryIssue || 'Conversation audit'}</h3>
                  <small>
                    ({audit.quality} + {audit.efficiency} + {audit.complexity}) ÷ 3
                  </small>
                </div>
              </section>
              <div className="verdict-scorebar">
                {[
                  ['quality', 'Quality', audit.quality],
                  ['efficiency', 'Efficiency', audit.efficiency],
                  ['process', 'Complexity', audit.complexity],
                ].map(([key, label, value]) => (
                  <div key={key} className={`score-pill score-${scoreTone(value)}`}>
                    <span>{label}</span>
                    <strong>
                      {value}
                      <small>/10</small>
                    </strong>
                  </div>
                ))}
              </div>
              <TimingChips timing={conversationTiming(metrics)} />
              {audit.mainFinding && (
                <section className="verdict-summary">
                  <span>AI verdict</span>
                  <p>{tidyText(audit.mainFinding)}</p>
                </section>
              )}
              {audit.manualReview && (
                <section className="verdict-notice" role="note">
                  <b>Needs a human look</b>
                  {(audit.manualReviewReasons || []).length > 0 && (
                    <ul>
                      {audit.manualReviewReasons.map((reasonText) => (
                        <li key={reasonText}>{reasonText}</li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
              <div className="verdict-sections">
                {[
                  ['quality', 'Quality', 'qualityComment', 'quality'],
                  ['efficiency', 'Efficiency', 'efficiencyComment', 'efficiency'],
                  ['complexity', 'Complexity', 'complexityComment', 'process'],
                ].map(([category, title, comment, deductionCategory]) => {
                  const items = deductions.filter((item) => item.category === deductionCategory);
                  return (
                    <MetricReview
                      key={`${result.id}-${category}`}
                      category={category}
                      title={title}
                      score={audit[category]}
                      comment={audit[comment]}
                      hideComment={category === 'efficiency' && items.length > 0}
                      deductions={items}
                      timeline={timeline}
                      metrics={metrics}
                      resolutionStatus={audit.resolutionStatus}
                      correction={audit.scoreCorrections?.[category]}
                      canReview={canReview}
                      savingResult={result.id}
                      onSave={(metric, score, originalScore, reason) => onEditScore(result, metric, score, originalScore, reason)}
                    />
                  );
                })}
              </div>
              <AhtVerification result={result} />
              {(audit.accuracyIssues || []).map((item, index) => (
                <div className="modal-accuracy" key={index}>
                  <b>Accuracy correction</b>
                  <p>
                    <strong>Shared:</strong> {item.wrongInformation}
                  </p>
                  <p>
                    <strong>Correct:</strong> {item.correctInformation}
                  </p>
                  {item.evidenceUrl && (
                    <a href={item.evidenceUrl} target="_blank" rel="noreferrer">
                      Open source ↗
                    </a>
                  )}
                </div>
              ))}
              </>
              )}
              <section className="audit-dispute-panel">
                <div>
                  <b>Audit dispute</b>
                  {result.dispute && (
                    <span className={`audit-dispute-status ${result.dispute.status}`}>
                      {result.dispute.status === 'pending' ? 'Disputed' : result.dispute.status}
                    </span>
                  )}
                </div>
                {result.dispute ? (
                  <>
                    {result.dispute.metricName && (
                      <p className="audit-dispute-metric">
                        <b>Disputed metric:</b> {result.dispute.metricName}
                        <span>
                          {verdictWord(result.dispute.currentVerdict)} → {verdictWord(result.dispute.proposedVerdict)}
                          {result.dispute.status === 'pending' ? ' (requested)' : result.dispute.status === 'approved' ? ' (applied)' : ' (not changed)'}
                        </span>
                      </p>
                    )}
                    <p>{result.dispute.reason}</p>
                    {result.dispute.scoreChange?.from != null && (
                      <small>
                        <b>Score:</b> {result.dispute.scoreChange.from} → {result.dispute.scoreChange.to} points after the change.
                      </small>
                    )}
                    {result.dispute.reviewerNote && (
                      <small>
                        <b>Decision note:</b> {result.dispute.reviewerNote}
                      </small>
                    )}
                    {result.dispute.correction && (
                      <small>
                        <b>Approved audit guidance:</b> {result.dispute.correction}
                      </small>
                    )}
                    {canReview && result.dispute.status === 'pending' && (
                      <div className="audit-dispute-review">
                        {result.dispute.metricName && (
                          <p className="audit-dispute-apply">
                            Approving will change <b>{result.dispute.metricName}</b> from {verdictWord(result.dispute.currentVerdict)} to{' '}
                            {verdictWord(result.dispute.proposedVerdict)} and recalculate the score.
                          </p>
                        )}
                        <textarea
                          value={decisionNote}
                          onChange={(event) => setDecisionNote(event.target.value)}
                          placeholder="Decision note for the agent"
                        />
                        <textarea
                          value={correction}
                          onChange={(event) => setCorrection(event.target.value)}
                          placeholder="Correct audit guidance (required to approve)"
                        />
                        <div>
                          <button disabled={saving} onClick={() => review('rejected')}>
                            Reject
                          </button>
                          <button className="approve" disabled={saving || correction.trim().length < 20} onClick={() => review('approved')}>
                            Approve &amp; save audit guidance
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                ) : showDispute ? (
                  <div className="audit-dispute-form">
                    {needsMetric && (
                      <label className="audit-dispute-metric-pick">
                        Which metric do you dispute?
                        <select value={metricKey} onChange={(event) => setMetricKey(event.target.value)}>
                          <option value="">Choose a metric…</option>
                          {disputeMetrics.map((item) => (
                            <option key={item.key} value={item.key}>
                              {item.critical ? 'Critical · ' : ''}{item.name} — currently {item.failed ? 'Failed' : 'Met'}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <textarea
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="Explain what the audit got wrong and what should be reconsidered."
                    />
                    <div>
                      <button onClick={() => setShowDispute(false)}>Cancel</button>
                      <button className="approve" disabled={saving || reason.trim().length < 10 || (needsMetric && !metricKey)} onClick={submit}>
                        Submit dispute
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p>Agents and leads can ask for a manual review of this result.</p>
                    <button className="open-dispute" onClick={() => setShowDispute(true)}>
                      Dispute this audit
                    </button>
                  </>
                )}
              </section>
            </article>
            <article className="comparison-transcript" id={turnDomId('transcript')}>
              <div className="transcript-heading">
                <div>
                  <span>Live Intercom transcript</span>
                  {state.translationStatus === 'loading' && <small role="status">Translating messages to English… {state.translationDone ? `${state.translationDone} of ${state.translationParts || 3} parts ready` : 'usually a few seconds'}</small>}
                  {state.translationStatus === 'ready' && <small role="status">Translations appear above the original messages.</small>}
                  {state.translationStatus === 'partial' && <small role="status">Some messages could not be translated; originals remain visible.</small>}
                  {state.translationStatus === 'failed' && <small role="alert">Translation unavailable; originals remain visible.</small>}
                  <div className="transcript-legend">
                    <i className="client" />
                    Client
                    <i className="ai" />
                    FundedNext AI
                    <i className="agent" />
                    Agent
                    <i className="internal-note" />
                    Internal note
                    <i className="event" />
                    Event
                  </div>
                </div>
                <b>{turns.filter((turn) => turn.body && !/^\[/.test(turn.body)).length} messages</b>
              </div>
              {timeline.map((turn) => {
                const matched = ['agent', 'client'].includes(turn.timelineKind) ? matchedFlags(turn.body, flags) : [];
                const event = turn.timelineKind === 'event';
                const body = event ? readableEvent(turn.body || turn.partType) : turn.body || `[${turn.partType}]`;
                return (
                  <div
                    id={turnDomId(turn.id)}
                    key={turn.id}
                    className={`transcript-turn ${turn.timelineKind} ${turn.metricTone || ''} ${matched.length ? `flagged flag-border-${matched[0].category}` : ''}`}
                  >
                    <div>
                      <b>
                        {turn.timelineKind === 'bot'
                          ? 'FundedNext AI'
                          : turn.timelineKind === 'internal-note'
                            ? 'Internal note · not visible to client'
                            : event
                              ? 'Intercom event'
                              : turn.authorName}
                      </b>
                      <time>{formatDate(new Date((turn.displayAt ?? turn.at) * 1000).toISOString())}{turn.elapsedLabel && <small className="turn-elapsed" title="Elapsed since the preceding Intercom message or event">{turn.elapsedLabel}</small>}</time>
                    </div>
                    <div className="transcript-message">
                      {state.translations?.[String(turn.id)] ? (
                        <>
                          <section className="transcript-translation" lang="en">
                            <span className="transcript-language-label">English translation</span>
                            <TranscriptBody text={state.translations[String(turn.id)]} />
                          </section>
                          <section className="transcript-original">
                            <span className="transcript-language-label">Original message</span>
                            <TranscriptBody text={body} flags={flags} highlight={['agent', 'client'].includes(turn.timelineKind)} />
                          </section>
                        </>
                      ) : (
                        <TranscriptBody text={body} flags={flags} highlight={['agent', 'client'].includes(turn.timelineKind)} />
                      )}
                    </div>
                    {(turn.attachments || []).length > 0 && (
                      <div className="transcript-attachments">
                        {turn.attachments.map((attachment) =>
                          /^image\//i.test(attachment.mimeType || '') || /\.(?:png|jpe?g|gif|webp)(?:\?|$)/i.test(attachment.url) ? (
                            <button
                              type="button"
                              key={attachment.id || attachment.url}
                              onClick={() => setPreviewImage(attachment)}
                              aria-label={`Preview ${attachment.name || 'image'}`}
                            >
                              <img src={attachment.url} loading="lazy" alt={attachment.name || 'Conversation attachment'} />
                            </button>
                          ) : (
                            <a key={attachment.id || attachment.url} href={attachment.url} target="_blank" rel="noreferrer">
                              <span>↗ {attachment.name || 'Open attachment'}</span>
                            </a>
                          ),
                        )}
                      </div>
                    )}
                    {matched.length > 0 && (
                      <small className="flag-reason">Referenced in verdict · {matched.map((item) => item.label).join(' · ')}</small>
                    )}
                  </div>
                );
              })}
            </article>
          </div>
        )}
      </section>
      {previewImage && (
        <div
          className="attachment-preview-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreviewImage(null);
          }}
        >
          <div className="attachment-preview" role="dialog" aria-modal="true" aria-label="Image preview">
            <button type="button" onClick={() => setPreviewImage(null)} aria-label="Close image preview">
              ×
            </button>
            <img src={previewImage.url} alt={previewImage.name || 'Conversation attachment'} />
          </div>
        </div>
      )}
    </div>
  );
}

export default function Audits() {
  const [theme, setTheme] = useState('dark');
  const [session, setSession] = useState('');
  const [data, setData] = useState(null);
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [view, setViewState] = useState('control');
  // The open section lives in the address bar (?view=…) so it survives a reload and can be opened in its own tab.
  function setView(next) {
    setViewState(next);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('view', next);
      window.history.pushState({}, '', url);
    } catch { /* navigation state is a convenience only */ }
  }
  function viewHref(key) {
    const url = new URL(window.location.href);
    url.searchParams.set('view', key);
    return url.toString();
  }
  // Plain click switches section in place; Ctrl/Cmd/middle click opens it in a new tab.
  function openView(event, key) {
    if (event.ctrlKey || event.metaKey || event.button === 1) {
      event.preventDefault();
      // A real link click inside the user gesture opens a tab reliably; window.open can be blocked or become a popup.
      const link = document.createElement('a');
      link.href = viewHref(key);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      link.remove();
      return;
    }
    if (event.type === 'auxclick') return;
    setView(key);
  }
  const navProps = (key) => ({
    onClick: (event) => openView(event, key),
    onAuxClick: (event) => { if (event.button === 1) openView(event, key); },
    onMouseDown: (event) => { if (event.button === 1) event.preventDefault(); },
    title: 'Ctrl+click to open in a new tab',
  });
  const [conversationIds, setConversationIds] = useState('');
  const [selectedAgents, setSelectedAgents] = useState([]);
  const [agentSearch, setAgentSearch] = useState('');
  const [perAgent, setPerAgent] = useState(false);
  const [from, setFrom] = useState(today(-6));
  const [to, setTo] = useState(today());
  const [sampleSize, setSampleSize] = useState(10);
  const [customSample, setCustomSample] = useState('');
  const [currentJob, setCurrentJob] = useState(null);
  const [results, setResults] = useState([]);
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [pace, setPace] = useState(null);
  const paceRef = useRef(null);
  const [syncingAgents, setSyncingAgents] = useState(false);
  const [enabledDraft, setEnabledDraft] = useState([]);
  const [level2Draft, setLevel2Draft] = useState([]);
  const [adminAgentSearch, setAdminAgentSearch] = useState('');
  const [accessDraft, setAccessDraft] = useState('');
  const [selfAccessDraft, setSelfAccessDraft] = useState('');
  const [modelsDraft, setModelsDraft] = useState('');
  const [thresholdDraft, setThresholdDraft] = useState({
    standard: { frtSeconds: 30, artSeconds: 90, ahtSeconds: 1200 },
    level2: { frtSeconds: 30, artSeconds: 90, ahtSeconds: 300 },
  });
  const [savingAdmin, setSavingAdmin] = useState('');
  const [developerKeyName, setDeveloperKeyName] = useState('Codex testing');
  const [developerKeyDays, setDeveloperKeyDays] = useState('7');
  const [revealedDeveloperKey, setRevealedDeveloperKey] = useState('');
  const [developerConnection, setDeveloperConnection] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [selectedHistoryJobs, setSelectedHistoryJobs] = useState([]);
  const [deletingHistory, setDeletingHistory] = useState(false);
  const [failsFirst,setFailsFirst] = useState(false);
  const [resultFilter, setResultFilter] = useState('all');
  useEffect(() => { setResultFilter('all'); }, [currentJob?.id]);
  const [historyAttention, setHistoryAttention] = useState('all');
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyRange, setHistoryRange] = useState({ from: '', to: '' });
  const [historyAgents, setHistoryAgents] = useState([]);
  const [historyFilter, setHistoryFilter] = useState('scorecard');
  const stopRef = useRef(false);
  const processingRef = useRef(false);
  const directMode = conversationIds.trim().length > 0;

  const headers = (json = false) => ({ ...(json ? { 'Content-Type': 'application/json' } : {}), 'x-app-session': session });
  const enabledAgents = useMemo(() => (data?.agents || []).filter((agent) => (data?.enabledAgentIds || []).includes(agent.id)), [data]);
  const visibleAgents = useMemo(
    () => enabledAgents.filter((agent) => `${agent.name} ${agent.email}`.toLowerCase().includes(agentSearch.toLowerCase())),
    [enabledAgents, agentSearch],
  );
  const adminVisibleAgents = useMemo(() => {
    const query = adminAgentSearch.trim().toLowerCase();
    if (!query) return data?.agents || [];
    return (data?.agents || []).filter((agent) =>
      `${agent.name || ''} ${agent.email || ''} ${agent.id || ''}`.toLowerCase().includes(query),
    );
  }, [data?.agents, adminAgentSearch]);
  const completedResults = results.filter((item) => item.status === 'completed');
  // Manager filters for a scorecard batch. Flags and Risks never change a score; they only help a manager find chats worth a look.
  const resultTags = (result) => {
    const tags = new Set();
    const card = result.scorecard;
    if (!card || result.status !== 'completed') return tags;
    if (card.critical?.failed) tags.add('critical');
    if (['fail', 'critical_fail'].includes(card.outcome)) tags.add('below');
    if (card.manualReview) tags.add('manual');
    for (const item of resultAttention(result)) { tags.add(item.type); if (item.type === 'risk') tags.add(`risk-${item.key}`); }
    return tags;
  };
  const tagCounts = {};
  for (const result of results) for (const tag of resultTags(result)) tagCounts[tag] = (tagCounts[tag] || 0) + 1;
  const filteredResults = currentJob?.scorecard === true && resultFilter !== 'all' ? results.filter((result) => resultTags(result).has(resultFilter)) : results;
  const attentionTotals = attentionSummary(completedResults.filter((item) => item.scorecard).map((item) => item.scorecard));
  // Results may be saved out of order by parallel workers before the job's
  // sequential checkpoint advances. Derive the visible totals from the same
  // saved result set used for the cards and averages.
  const completedConversationCount = new Set(completedResults.map((item) => String(item.conversationId || '')).filter(Boolean)).size;
  const batchTiming = useMemo(() => summarizeTiming(results.filter((item) => item.status === 'completed' && item.metrics).map((item) => conversationTiming(item.metrics))), [results]);

  useEffect(() => {
    const saved = localStorage.getItem('theme') || 'light';
    setTheme(saved);
    document.documentElement.setAttribute('data-theme', saved);
  }, []);

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem('theme', next);
    document.documentElement.setAttribute('data-theme', next);
  }

  useEffect(() => {
    const token = localStorage.getItem('appSession') || '';
    setSession(token);
    // A link opened in its own tab shows its section at once instead of flashing Audit control.
    try { const wantedNow = new URLSearchParams(window.location.search).get('view') || ''; if (/^[a-z0-9-]{3,40}$/.test(wantedNow) && wantedNow !== 'undefined') setViewState(wantedNow); } catch { /* the address is optional */ }
    if (!token) {
      setLoading(false);
      return;
    }
    bootstrap(token, true);
    const onPop = () => {
      const wanted = new URLSearchParams(window.location.search).get('view');
      if (wanted && /^[a-z0-9-]{3,40}$/.test(wanted)) setViewState(wanted);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      stopRef.current = true;
      window.removeEventListener('popstate', onPop);
    };
  }, []);

  // Scrolling while Ctrl is held (or a trackpad pinch, which browsers send as Ctrl + wheel) would shrink the whole page.
  // Keyboard zoom (Ctrl and +/-) still works.
  useEffect(() => {
    const keepZoom = (event) => { if (event.ctrlKey) event.preventDefault(); };
    window.addEventListener('wheel', keepZoom, { passive: false });
    return () => window.removeEventListener('wheel', keepZoom);
  }, []);

  useEffect(() => {
    if (!running) {
      setElapsed(0);
      return;
    }
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [running]);

  async function request(action, body = {}, token = session) {
    let response;
    try {
      response = await fetch('/api/audits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-app-session': token },
        body: JSON.stringify({ action, ...body }),
      });
    } catch {
      const lost = new Error('The connection was interrupted.');
      lost.transient = true;
      throw lost;
    }
    let result = {};
    try {
      result = await response.json();
    } catch {
      result = {};
    }
    if (response.status === 401) {
      localStorage.removeItem('appSession');
      try { localStorage.removeItem('auditBootstrapCache'); } catch { /* optional */ }
      setSession('');
    }
    if (!response.ok) {
      const failure = new Error(result.error || (response.status >= 500 ? 'The server took too long to answer.' : 'Audit request failed.'));
      failure.errors = result.errors; failure.status = response.status;
      failure.transient = [502, 503, 504].includes(response.status) || (response.status >= 500 && !result.error);
      throw failure;
    }
    return result;
  }

  // Remember the last answer so a section opened in a new tab can show at once while fresh data loads behind it.
  function paintBootstrap(result, { first = true } = {}) {
    setData(result);
    if (first) setSelectedAgents([]);
    setEnabledDraft(result.enabledAgentIds || []);
    setLevel2Draft(result.level2AgentIds || []);
    if (result.thresholds) setThresholdDraft(result.thresholds);
    setAccessDraft((result.access?.config?.emails || []).join('\n'));
    setSelfAccessDraft((result.access?.selfConfig?.emails || []).join('\n'));
    setModelsDraft((result.models || []).join('\n'));
    const wanted = new URLSearchParams(window.location.search).get('view') || '';
    if (/^[a-z0-9-]{3,40}$/.test(wanted) && wanted !== 'undefined') setViewState(wanted);
    else if (first && result.access?.permission === 'self') setViewState('history');
    return wanted;
  }

  // Keep the saved copy current so a reload never opens on an older list of batches.
  useEffect(() => {
    if (!data?.access || !session) return undefined;
    const timer = setTimeout(() => { try { localStorage.setItem('auditBootstrapCache', JSON.stringify({ token: session.slice(-16), at: Date.now(), result: data })); } catch { /* storage may be full or blocked */ } }, 1200);
    return () => clearTimeout(timer);
  }, [data, session]);

  // The batch list alone answers in about a second; the summaries behind it take longer.
  // Show new batches from this fast answer at once and keep the richer details already loaded.
  function loadBatchListQuickly(token) {
    fetch('/api/audits?action=history-jobs', { headers: { 'x-app-session': token } })
      .then((response) => (response.ok ? response.json() : null))
      .then((quick) => {
        if (!quick?.jobs) return;
        setData((current) => {
          if (!current?.access) return current;
          const known = new Map((current.jobs || []).map((job) => [String(job.id), job]));
          return { ...current, jobs: quick.jobs.map((job) => {
            const old = known.get(String(job.id));
            return old ? { ...job, scoreSummary: job.scoreSummary || old.scoreSummary, timingSummary: job.timingSummary || old.timingSummary, conversationPeriod: job.conversationPeriod || old.conversationPeriod, agentNames: old.agentNames?.length ? old.agentNames : job.agentNames } : job;
          }) };
        });
      })
      .catch(() => {});
  }

  async function bootstrap(token = session, visit = false, { historyOnly = false } = {}) {
    let painted = false;
    loadBatchListQuickly(token);
    if (!historyOnly && visit) {
      try {
        const saved = JSON.parse(localStorage.getItem('auditBootstrapCache') || 'null');
        if (saved?.token === token.slice(-16) && saved.result?.access && Date.now() - Number(saved.at || 0) < 30 * 60 * 1000) {
          paintBootstrap(saved.result);
          painted = true;
          setLoading(false);
        }
      } catch { /* a missing or damaged cache just means the normal load */ }
    }
    if (!historyOnly && !painted) setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/audits?action=bootstrap' + (visit ? '&visit=1' : ''), { headers: { 'x-app-session': token } });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 403) setAccessDenied(true);
        try { localStorage.removeItem('auditBootstrapCache'); } catch { /* optional */ }
        throw new Error(result.error || 'Could not load Conversation Audit.');
      }
      if (historyOnly) {
        setData(current => ({ ...current, jobs: result.jobs }));
        return;
      }
      const wanted = paintBootstrap(result, { first: !painted });
      try { localStorage.setItem('auditBootstrapCache', JSON.stringify({ token: token.slice(-16), at: Date.now(), result })); } catch { /* storage may be full or blocked */ }
      const active = (result.jobs || []).find((job) => ['queued', 'running', 'paused'].includes(job.status));
      if (active && result.access?.canRun) await loadJob(active.id, token, { keepView: /^[a-z0-9-]{3,40}$/.test(wanted) && wanted !== 'undefined' });
      if (result.access?.canRun) checkHealth(token);
      else
        setHealth({
          state: 'healthy',
          checkedAt: new Date().toISOString(),
          intercom: { connected: true, detail: 'My Audits access ready' },
          gemini: [],
          healthyGeminiKeys: 0,
        });
    } catch (err) {
      setError(err.message);
    } finally {
      if (!historyOnly) setLoading(false);
    }
  }
  async function checkHealth(token = session) {
    setHealth({ state: 'checking', checkedAt: null, intercom: { detail: 'Checking Intercom…' }, gemini: [], healthyGeminiKeys: 0 });
    try {
      const result = await request('health', {}, token);
      setHealth(result.health);
    } catch (err) {
      setHealth({
        state: 'offline',
        checkedAt: new Date().toISOString(),
        intercom: { connected: false, detail: err.message },
        gemini: [],
        healthyGeminiKeys: 0,
      });
    }
  }

  async function loadJob(id, token = session, { keepView = false } = {}) {
    setError('');
    try {
      const response = await fetch(`/api/audits?action=job&visit=1&id=${encodeURIComponent(id)}`, { headers: { 'x-app-session': token } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load this audit.');
      setCurrentJob(result.job);
      setResults(result.results || []);
      if (!keepView) setView('results');
      if (['queued', 'running'].includes(result.job.status) && !result.job.pauseRequested) runQueue(result.job.id, token);
    } catch (err) {
      setError(err.message);
    }
  }

  async function startAudit() {
    if (!directMode && !selectedAgents.length) return setError('Select at least one agent or enter specific conversation IDs.');
    setError('');
    setNotice('');
    setRunning(true);
    stopRef.current = false;
    setResults([]);
    setCurrentJob(null);
    setView('results');
    try {
      const size = customSample ? Number(customSample) : sampleSize;
      if (
        !Number.isInteger(size) ||
        size < 1 ||
        size > 100 ||
        (perAgent && selectedAgents.length > 1 && size * selectedAgents.length > 100)
      )
        throw new Error('Choose a whole number with no more than 100 conversations in total.');
      const result = await request('create-job', {
        scorecard: true,
        conversationIds,
        agentIds: selectedAgents,
        from,
        to,
        sampleSize: size,
        perAgent: selectedAgents.length > 1 && perAgent,
      });
      setCurrentJob(result.job);
      setView('results');
      await runQueue(result.job.id);
      await bootstrap(session, false, { historyOnly: true });
    } catch (err) {
      setError(err.message);
      setRunning(false);
      setView('control');
    }
  }

  async function retryConversation(conversationId) {
    if (!conversationId || running) return;
    setError('');
    setNotice('Retrying this conversation inside its original batch…');
    setRunning(true);
    stopRef.current = false;
    setView('results');
    try {
      const jobId = currentJob?.id;
      if (!jobId) throw new Error('Open the batch this conversation belongs to, then retry.');
      const result = await request('retry-conversation', { jobId, conversationId: String(conversationId) });
      setCurrentJob(result.job);
      setResults((current) => current.filter((item) => !(String(item.conversationId) === String(conversationId) && item.status === 'failed')));
      setView('results');
      await runQueue(result.job.id);
      await bootstrap(session, false, { historyOnly: true });
    } catch (err) {
      setError(err.message);
      setRunning(false);
    }
  }

  async function runQueue(jobId, token = session) {
    if (processingRef.current) return;
    processingRef.current = true;
    setRunning(true);
    stopRef.current = false;
    paceRef.current = null;
    setPace(null);
    let interruptions = 0;
    let lastJob = null;
    try {
      while (!stopRef.current) {
        let result;
        try {
          result = await request('process-next', { jobId }, token);
          if (interruptions) setNotice('');
          interruptions = 0;
        } catch (err) {
          // Every finished conversation is already saved, so a cut-off call just continues from the last checkpoint.
          if (err.transient && ++interruptions <= 6) {
            setNotice('The server took too long on this step. Nothing is lost; continuing from the last saved checkpoint…');
            await new Promise((resolve) => setTimeout(resolve, 2000));
            continue;
          }
          throw err;
        }
        lastJob = result.job;
        // Real pace: only conversations finished during this session count, and an estimate needs at least two.
        const finishedNow = Number(result.job?.processed || 0);
        if (!paceRef.current && finishedNow > 0) paceRef.current = { at: Date.now(), base: finishedNow };
        else if (paceRef.current && finishedNow - paceRef.current.base >= 1) setPace({ perChat: (Date.now() - paceRef.current.at) / 1000 / (finishedNow - paceRef.current.base) });
        setCurrentJob(result.job);
        if (result.results?.length) setResults((current) => {
          const seen = new Set(); const merged = [];
          for (const item of [...current, ...result.results]) {
            const identity = item.conversationId ? `${item.conversationId}:${item.agentId || ''}:${item.status === 'completed' ? 'c' : item.status}` : `id:${item.id}`;
            if (seen.has(String(item.id)) || seen.has(identity)) continue;
            seen.add(String(item.id)); seen.add(identity); merged.push(item);
          }
          return merged;
        });
        if (result.processed && result.processed.status !== 'completed') {
          const fresh = await fetch(`/api/audits?action=job&id=${encodeURIComponent(jobId)}`, { headers: { 'x-app-session': token } }).then(
            (response) => response.json(),
          );
          if (fresh.results) setResults(fresh.results);
        }
        if (['completed', 'cancelled'].includes(result.job?.status) || result.done) break;
        if (result.retryAfterMs) await new Promise((resolve) => setTimeout(resolve, Math.min(result.retryAfterMs, 30000)));
        else await new Promise((resolve) => setTimeout(resolve, 350));
      }
      // Read the batch back from the database so the saved status and results on screen are what is really stored.
      if (lastJob && ['completed', 'cancelled'].includes(lastJob.status)) {
        const fresh = await fetch(`/api/audits?action=job&id=${encodeURIComponent(jobId)}`, { headers: { 'x-app-session': token } })
          .then((response) => response.json())
          .catch(() => null);
        if (fresh?.job) {
          setCurrentJob(fresh.job);
          if (fresh.results) setResults(fresh.results);
        }
      }
    } catch (err) {
      setError(err.message);
    } finally {
      processingRef.current = false;
      setRunning(false);
    }
  }

  async function pauseAudit() {
    if (!currentJob?.id) return;
    stopRef.current = true;
    setNotice('Pause requested. The current conversation will finish saving, then the batch will stop.');
    try {
      const result = await request('pause-job', { jobId: currentJob.id });
      setCurrentJob(result.job);
    } catch (err) {
      setError(err.message);
    }
  }

  async function resumeAudit() {
    if (!currentJob?.id || running) return;
    setError('');
    setNotice('Resuming from the next saved checkpoint…');
    stopRef.current = false;
    try {
      const result = await request('resume-job', { jobId: currentJob.id });
      setCurrentJob(result.job);
      await runQueue(result.job.id);
    } catch (err) {
      setError(err.message);
      setRunning(false);
    }
  }

  async function cancelAudit() {
    if (!currentJob?.id || currentJob.status === 'completed' || currentJob.status === 'cancelled') return;
    if (!window.confirm('Cancel this audit batch? Completed results will remain saved, but unprocessed conversations will not run.'))
      return;
    stopRef.current = true;
    setNotice('Cancelling the audit. Completed results remain saved.');
    try {
      const result = await request('cancel-job', { jobId: currentJob.id });
      setCurrentJob(result.job);
      setRunning(false);
    } catch (err) {
      setError(err.message);
    }
  }

  async function deleteSelectedHistory() {
    const jobs = (data?.jobs || []).filter((job) => selectedHistoryJobs.includes(String(job.id)));
    if (!jobs.length || deletingHistory) return;
    const evaluations = jobs.reduce((sum, job) => sum + Number(job.evaluations || 0), 0);
    if (
      !window.confirm(`Permanently delete ${jobs.length} audit batch${jobs.length === 1 ? '' : 'es'} and ${evaluations} saved evaluation${evaluations === 1 ? '' : 's'}? The saved scores, feedback, evidence references, and timing details will be removed. This cannot be undone.`)) return;
    setDeletingHistory(true);
    setError('');
    try {
      const result = await request('delete-jobs', { jobIds: jobs.map((job) => job.id) });
      setData((current) => ({
        ...current,
        jobs: (current.jobs || []).filter((job) => !result.jobIds.map(String).includes(String(job.id))),
      }));
      setSelectedHistoryJobs([]);
      setNotice(
        `Deleted ${result.deletedJobs} audit batch${result.deletedJobs === 1 ? '' : 'es'} and ${result.deletedResults} saved result${result.deletedResults === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setDeletingHistory(false);
    }
  }

  async function syncAgents() {
    setSyncingAgents(true);
    setError('');
    try {
      const result = await request('sync-agents');
      setData((current) => ({
        ...current,
        agents: result.agents,
        enabledAgentIds: result.enabledAgentIds,
        level2AgentIds: result.level2AgentIds,
      }));
      setEnabledDraft(result.enabledAgentIds);
      setLevel2Draft(result.level2AgentIds || []);
      setNotice(`Intercom connected · ${result.agents.length} agents found.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSyncingAgents(false);
    }
  }

  async function saveAdmin(action, payload, success) {
    setSavingAdmin(action);
    setError('');
    try {
      const result = await request(action, payload);
      setNotice(success);
      if (result.enabledAgentIds) {
        setData((current) => ({
          ...current,
          enabledAgentIds: result.enabledAgentIds,
          level2AgentIds: result.level2AgentIds || current.level2AgentIds || [],
        }));
        setEnabledDraft(result.enabledAgentIds);
        setLevel2Draft(result.level2AgentIds || []);
      }
      if (result.access) setData((current) => ({ ...current, access: { ...current.access, config: result.access } }));
      if (result.models) setData((current) => ({ ...current, models: result.models }));
      if (result.thresholds) {
        setData((current) => ({ ...current, thresholds: result.thresholds }));
        setThresholdDraft(result.thresholds);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingAdmin('');
    }
  }

  async function createDeveloperKey() {
    setSavingAdmin('create-external-key');
    setError('');
    setDeveloperConnection(null);
    try {
      const result = await request('create-external-key', {
        name: developerKeyName,
        expiresInDays: Number(developerKeyDays),
        scopes: data.developerScopes || [],
      });
      setData((current) => ({ ...current, developerKeys: result.keys }));
      setRevealedDeveloperKey(result.key);
      const response = await fetch('/api/external/health', { headers: { Authorization: `Bearer ${result.key}` } });
      const healthResult = await response.json();
      setDeveloperConnection({
        connected: response.ok && healthResult.connected,
        detail: response.ok
          ? `Connected · ${healthResult.knowledge?.articles || 0} FAQs visible · ${healthResult.knowledge?.activeNotices || 0} active Notices`
          : healthResult.error,
      });
      setNotice('Developer API key created and tested. Copy it now; the full key will not be shown again.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingAdmin('');
    }
  }

  async function revokeDeveloperKey(id) {
    setSavingAdmin(`revoke-${id}`);
    setError('');
    try {
      const result = await request('revoke-external-key', { id });
      setData((current) => ({ ...current, developerKeys: result.keys }));
      setNotice('Developer API key revoked.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingAdmin('');
    }
  }

  async function repairDisputes() {
    setSavingAdmin('repair-disputes');
    setError('');
    try {
      const report = await request('repair-disputes');
      await bootstrap(session, false, { historyOnly: false });
      setView('disputes');
      setNotice(`Checked ${report.checked} approved disputes: ${report.linked} linked to their score edit, ${report.snippetsRetired} duplicate snippets retired${report.unlinked.length ? `, ${report.unlinked.length} need a manual look (${report.unlinked.map((item) => `#${item.disputeId} ${item.reason}`).join('; ')})` : ''}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingAdmin('');
    }
  }

  // Removes revoked/expired keys only; active keys must be revoked first. id === null deletes them all.
  async function deleteDeveloperKeys(id) {
    const all = id == null;
    const message = all ? 'Permanently delete every revoked and expired developer key?' : 'Permanently delete this developer key record?';
    if (!window.confirm(message)) return;
    setSavingAdmin(all ? 'delete-key-all' : `delete-key-${id}`);
    setError('');
    try {
      const result = await request('delete-external-key', all ? { allInactive: true } : { id });
      setData((current) => ({ ...current, developerKeys: result.keys }));
      setNotice(`${result.removed} developer key${result.removed === 1 ? '' : 's'} deleted.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingAdmin('');
    }
  }

  async function download(format, detailed = false) {
    if (!currentJob) return;
    setNotice('Preparing your download…');
    try {
      const response = await fetch(`/api/audits?action=export&jobId=${currentJob.id}&format=${format}${detailed ? '&detailed=1' : ''}`, {
        headers: headers(),
      });
      if (!response.ok) {
        const problem = await response.json();
        throw new Error(problem.error || 'Download failed.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const base = auditDownloadBase(currentJob, results);
      link.href = url;
      link.download = `${base}${format === 'csv' ? (detailed ? '-detailed' : '-summary') : ''}.${format}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`${format.toUpperCase()} report downloaded.`);
    } catch (err) {
      setError(err.message);
    }
  }

  const [batchRerun, setBatchRerun] = useState(null);
  const batchRunRef = useRef(null);
  // A finished rerun's summary is kept for this batch, so it is still there after a reload.
  useEffect(() => {
    if (!currentJob?.id || batchRerun?.jobId === currentJob.id) return;
    try { const saved = JSON.parse(localStorage.getItem('auditRerun:' + currentJob.id) || 'null'); if (saved?.items) setBatchRerun(saved); } catch { /* optional */ }
  }, [currentJob?.id]);
  // Audits every saved conversation in this batch again, three at a time, so new snippets can fix old results.
  async function rerunBatch(retryIds = null) {
    if (!currentJob || batchRerun?.running) return;
    const pool = results.filter((item) => item.status === 'completed' && item.scorecard);
    const targets = retryIds ? pool.filter((item) => retryIds.includes(String(item.id))) : pool;
    if (!targets.length) return;
    if (!retryIds && !window.confirm(`Rerun all ${targets.length} conversations in this batch with the AI?\n\nEach one is audited again using your saved snippets, and its score is replaced. Score edits made without a snippet are replaced too. Keep this tab open until it finishes. A summary of every change is shown when it is done.`)) return;
    const previousItems = retryIds && batchRerun?.jobId === currentJob.id ? batchRerun.items.filter((item) => !retryIds.includes(String(item.id))) : [];
    const run = { jobId: currentJob.id, total: pool.length, startedAt: Date.now(), running: true, cancel: false, current: [], items: previousItems };
    run.base = previousItems.length; run.done = previousItems.length; run.failed = previousItems.filter((item) => item.status === 'failed').length;
    batchRunRef.current = run;
    const publish = () => setBatchRerun({ ...run, items: [...run.items], current: [...run.current] });
    publish();
    const flags = (card) => new Map([...(card?.critical?.items || []), ...(card?.clusters || [])].map((entry) => [entry.key, { name: entry.name, failed: !!entry.failed }]));
    const queue = [...targets];
    async function worker() {
      while (queue.length && !run.cancel) {
        const target = queue.shift();
        const label = { id: String(target.id), conversationId: target.conversationId, agentName: target.agentName };
        run.current.push(label); publish();
        try {
          // When the AI provider is cooling down, every worker waits and the conversation is tried again, up to five times.
          let response; let lastError;
          for (let attempt = 1; attempt <= 5 && !response; attempt += 1) {
            while (Date.now() < (run.pauseUntil || 0) && !run.cancel) await new Promise((resolve) => setTimeout(resolve, 1000));
            if (run.cancel && attempt > 1) break;
            try { response = await request('reaudit-result', { resultId: target.id, batch: true }); }
            catch (err) {
              lastError = err;
              if (!/cooling|temporar|rate limit|quota|too long|timed? ?out|unavailable|overloaded|429|503/i.test(String(err?.message || '')) || attempt === 5) break;
              run.pauseUntil = Math.max(run.pauseUntil || 0, Date.now() + 20000 * attempt); run.waitingSince = Date.now(); publish();
            }
          }
          if (!response) throw lastError || new Error('Could not be audited again.');
          const fresh = response.result;
          const before = flags(target.scorecard); const after = flags(fresh.scorecard);
          const changes = [...after.entries()].filter(([key, entry]) => before.has(key) && before.get(key).failed !== entry.failed).map(([, entry]) => ({ name: entry.name, to: entry.failed ? 'failed' : 'met' }));
          run.items.push({ ...label, status: 'done', before: { total: target.scorecard.total, outcome: target.scorecard.outcome }, after: { total: fresh.scorecard.total, outcome: fresh.scorecard.outcome }, changes, snippets: fresh.reaudit?.snippetsApplied || 0 });
          setResults((current) => current.map((item) => (String(item.id) === String(target.id) ? { ...item, ...fresh, dispute: item.dispute } : item)));
        } catch (err) { run.failed += 1; run.items.push({ ...label, status: 'failed', error: String(err?.message || 'Could not be audited again.').slice(0, 200) }); }
        run.done += 1; run.current = run.current.filter((item) => item.id !== label.id); publish();
      }
    }
    await Promise.all(Array.from({ length: 2 }, worker));
    run.running = false; run.finishedAt = Date.now(); run.cancelled = run.cancel && queue.length > 0; run.current = [];
    publish();
    try { localStorage.setItem('auditRerun:' + run.jobId, JSON.stringify({ ...run, items: run.items.slice(0, 120) })); } catch { /* storage may be full */ }
    window.dispatchEvent(new Event('audit-scores-changed'));
    bootstrap(session, false, { historyOnly: true }).catch(() => {});
    setNotice(run.cancelled ? 'Batch rerun stopped. Conversations already audited again keep their new results.' : run.failed ? `Batch rerun finished: ${run.done - run.failed} audited again, ${run.failed} could not be (their earlier results are unchanged).` : `Batch rerun finished: all ${run.total} conversations were audited again.`);
  }

  const resultKey = (r) => String(r.id || `${r.conversationId}-${r.agentId}-${r.status}`);
  const orderedResults = failsFirst ? [...filteredResults].sort((a, b) => Number(isFailedEvaluation(b)) - Number(isFailedEvaluation(a))) : filteredResults;
  const reviewable = orderedResults.filter((r) => r.status === 'completed');
  const [lastViewed, setLastViewed] = useState('');
  function closeComparison() {
    const current = comparison;
    setComparison(null);
    if (!current?.fromList) return;
    const rk = resultKey(current.result);
    setLastViewed(rk);
    // Wait for the modal to unmount, then bring the row into view and wobble it.
    setTimeout(() => {
      const el = Array.from(document.querySelectorAll('[data-rk]')).find((node) => node.getAttribute('data-rk') === rk);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      el.classList.remove('rc-wobble');
      void el.offsetWidth;
      el.classList.add('rc-wobble');
      setTimeout(() => el.classList.remove('rc-wobble'), 1100);
    }, 60);
  }
  // Audits the open conversation again and swaps the new verdict into the modal and the batch list, in place.
  async function reauditFromModal(target) {
    if (!target) { setComparison((current) => (current ? { ...current, reaudit: null } : current)); return; }
    const id = String(target.id);
    const same = (current) => current?.result && String(current.result.id) === id;
    setComparison((current) => (same(current) ? { ...current, reaudit: { phase: 'running', startedAt: Date.now() } } : current));
    try {
      const response = await request('reaudit-result', { resultId: target.id });
      const fresh = response.result;
      const pct = (card) => (card && card.total != null ? `${Math.round(card.total * 1000) / 10}%` : '–');
      const outcomeText = (card) => (card?.outcome === 'critical_fail' ? 'Critical failure' : card?.outcome === 'pass' ? 'Pass' : card?.outcome === 'fail' ? 'Below pass mark' : '');
      const message = `Audit updated: ${pct(target.scorecard)} ${outcomeText(target.scorecard)} → ${pct(fresh.scorecard)} ${outcomeText(fresh.scorecard)}. Scores, verdict and findings below are the new ones.`;
      const merge = (item) => ({ ...item, ...fresh, dispute: item.dispute });
      setResults((current) => current.map((item) => (String(item.id) === id ? merge(item) : item)));
      setComparison((current) => (same(current) ? { ...current, result: merge(current.result), reaudit: { phase: 'done', message } } : current));
      window.dispatchEvent(new Event('audit-scores-changed'));
      bootstrap(session, false, { historyOnly: true }).catch(() => {});
    } catch (err) {
      setComparison((current) => (same(current) ? { ...current, reaudit: { phase: 'error', message: `The conversation could not be audited again, so the earlier result is unchanged. ${err.message || ''}`.trim() } } : current));
    }
  }
  function stepComparison(dir) {
    if (!comparison?.fromList) return;
    // The order is the list as it was filtered when this conversation was opened, so browsing stays steady even if a
    // re-audit moves a conversation out of the active filter.
    const keys = comparison.nav?.keys || [];
    const index = keys.indexOf(resultKey(comparison.result));
    let step = index + dir; let next = null;
    while (index >= 0 && step >= 0 && step < keys.length && !next) {
      next = results.find((r) => resultKey(r) === keys[step] && r.status === 'completed') || null;
      if (!next) step += dir;
    }
    if (next) {
      setLastViewed(resultKey(next));
      openComparison(next, true, comparison.nav);
    }
  }

  const filterNames = { critical: 'Critical failure', below: 'Below pass mark', manual: 'Manual review', flag: 'Flagged', risk: 'Any risk', 'risk-art': 'ART risk', 'risk-aht': 'AHT risk' };
  const makeNav = () => ({ keys: reviewable.map(resultKey), label: currentJob?.scorecard === true && resultFilter !== 'all' ? (filterNames[resultFilter] || '') : '' });
  async function openComparison(result, fromList = false, nav = null) {
    setComparison({ result, fromList, nav, loading: true, conversation: null, error: '' });
    try {
      const response = await request('conversation-view', { conversationId: result.conversationId, resultId: result.id });
      const same = (current) => current?.result && String(current.result.id) === String(result.id);
      // A translation already fetched in this browser tab appears at once.
      let remembered = null;
      try { remembered = JSON.parse(sessionStorage.getItem('transcriptTranslation:' + result.conversationId) || 'null'); } catch { /* optional */ }
      if (remembered?.translations && Date.now() - Number(remembered.at || 0) < 6 * 3600 * 1000) {
        setComparison((current) => same(current) ? { ...current, loading: false, conversation: response.conversation, error: '', translationStatus: 'ready', translations: remembered.translations } : current);
        return;
      }
      setComparison((current) => same(current) ? { ...current, result: current.result, loading: false, conversation: response.conversation, error: '', translationStatus:'loading', translations:{}, translationDone: 0, translationParts: 3 } : current);
      // Load the transcript first; translation runs in the background. Ignore
      // responses from a modal that has since closed or switched conversations.
      // The transcript is translated in three parts at once, shown as each one arrives.
      const merged = {}; let finished = 0; let failures = 0; let incomplete = false;
      for (let chunk = 0; chunk < 3; chunk++) {
        request('translate-transcript', { conversationId: result.conversationId, chunk, chunks: 3 }).then((translated) => {
          Object.assign(merged, translated.translations || {});
          if (translated.partial) incomplete = true;
        }).catch(() => { failures += 1; }).finally(() => {
          finished += 1;
          const status = finished < 3 ? 'loading' : failures === 3 ? 'failed' : (failures || incomplete ? 'partial' : 'ready');
          if (status === 'ready') { try { sessionStorage.setItem('transcriptTranslation:' + result.conversationId, JSON.stringify({ at: Date.now(), translations: merged })); } catch { /* storage may be full */ } }
          setComparison((current) => same(current) ? { ...current, translations: { ...merged }, translationStatus: status, translationDone: finished } : current);
        });
      }
    } catch (err) {
      setComparison((current) => current?.result && String(current.result.id) === String(result.id) ? { result: current.result, fromList, nav, loading: false, conversation: null, error: err.message } : current);
    }
  }

  function mergeDispute(resultId, dispute) {
    setResults((current) => current.map((item) => (String(item.id) === String(resultId) ? { ...item, dispute } : item)));
    setComparison((current) =>
      current?.result && String(current.result.id) === String(resultId) ? { ...current, result: { ...current.result, dispute } } : current,
    );
  }

  async function submitAuditDispute(result, reason, metricKey) {
    setError('');
    try {
      const response = await request('submit-dispute', { resultId: result.id, reason, metricKey });
      mergeDispute(result.id, response.dispute);
      setData((current) => ({ ...current, myDisputes: [response.dispute, ...(current?.myDisputes || [])] }));
      setNotice('Audit dispute submitted for review.');
    } catch (err) {
      setError(err.message);
      throw err;
    }
  }

  async function reviewAuditDispute(result, decision, reviewerNote, correction) {
    setError('');
    try {
      const response = await request('review-dispute', { disputeId: result.dispute?.id, decision, reviewerNote, correction });
      mergeDispute(result.id, response.dispute);
      setData((current) => ({
        ...current,
        auditDisputes: (current.auditDisputes || []).map((item) =>
          String(item.id) === String(response.dispute.id) ? { ...item, ...response.dispute } : item,
        ),
        auditSnippets: response.snippet ? [response.snippet, ...(current.auditSnippets || []).filter((item) => String(item.id) !== String(response.snippet.id))] : current.auditSnippets,
        myDisputes: (current.myDisputes || []).map((item) => (String(item.id) === String(response.dispute.id) ? { ...item, ...response.dispute } : item)),
      }));
      if (decision === 'approved' && response.dispute.metricKey) {
        try {
          const fresh = await request('score-result', { resultId: result.id });
          if (fresh.result) {
            setResults((current) => current.map((item) => (String(item.id) === String(result.id) ? { ...item, ...fresh.result, dispute: response.dispute } : item)));
            setComparison((current) => (current?.result && String(current.result.id) === String(result.id) ? { ...current, result: { ...current.result, ...fresh.result, dispute: response.dispute } } : current));
          }
        } catch { /* the saved score is already correct; a reload shows it */ }
      }
      setNotice(
        decision === 'approved'
          ? response.dispute.metricName
            ? `Dispute approved. ${response.dispute.metricName} is now ${response.dispute.proposedVerdict === 'failed' ? 'Failed' : 'Met'} and the score was recalculated. The audit snippet is ready to verify.`
            : `Dispute approved. The audit snippet is ready to verify.`
          : 'Dispute rejected and the agent can now see the decision.',
      );
    } catch (err) {
      setError(err.message);
      throw err;
    }
  }

  async function openAuditDispute(dispute) {
    setError('');
    try {
      const response = await fetch(`/api/audits?action=job&id=${encodeURIComponent(dispute.jobId)}`, { headers: headers() });
      const loaded = await response.json();
      if (!response.ok) throw new Error(loaded.error || 'Could not open the disputed audit.');
      const target = (loaded.results || []).find((item) => String(item.id) === String(dispute.resultId));
      if (!target) throw new Error('The disputed result is no longer available.');
      setCurrentJob(loaded.job);
      setResults(loaded.results || []);
      setView('results');
      await openComparison(target);
    } catch (err) {
      setError(err.message);
    }
  }

  const verdictRefresh = useRef(0);
  async function refreshVerdictSummaries() {
    const revision = ++verdictRefresh.current;
    try {
      const response = await fetch('/api/audits?action=bootstrap', { headers: headers() });
      if (!response.ok) throw new Error();
      const fresh = await response.json();
      if (revision === verdictRefresh.current) {
        setData(current => ({ ...current, jobs: fresh.jobs, auditSnippets: fresh.auditSnippets, auditDisputes: fresh.auditDisputes }));
      }
    } catch {
      if (revision === verdictRefresh.current) setError('Verdict saved. Refresh audit history or snippets to see the latest summary.');
    }
  }

  async function editAuditScore(result, metric, score, originalScore, reason) {
    try {
      const response = await request('edit-ai-score', { resultId: result.id, metric, score, originalScore, reason });
      setResults((current) => current.map((item) => (String(item.id) === String(result.id) ? response.result : item)));
      setComparison((current) => (current ? { ...current, result: response.result } : current));
      setNotice(
        response.snippetActive
          ? 'Score correction saved and audit guidance added.'
          : 'Score correction saved. The snippet is inactive because no supporting FAQ or Notice was found.',
      );
      void refreshVerdictSummaries();
    } catch (err) {
      setError(err.message);
      throw err;
    }
  }

  async function draftSnippet(result, key, failed, reason) {
    return request('draft-audit-snippet', { resultId: result.id, key, failed, reason });
  }

  async function editScorecard(result, key, failed, reason, snippet = null) {
    setError('');
    try {
      const response = await request('edit-scorecard', { resultId: result.id, key, failed, reason, ...(snippet ? { snippet } : {}) });
      const updated = response.result;
      if (!updated) throw new Error('The change was saved but the updated result was not returned. Reload to see it.');
      setResults((current) => current.map((item) => (String(item.id) === String(result.id) ? { ...item, ...updated } : item)));
      setComparison((current) =>
        current?.result && String(current.result.id) === String(result.id) ? { ...current, result: { ...current.result, ...updated } } : current,
      );
      void refreshVerdictSummaries();
      window.dispatchEvent(new Event('audit-scores-changed'));
      setNotice(response.snippetId ? 'Score recalculated and the snippet is live. Press Audit Again with AI to see it applied.' : 'Score recalculated. The dashboards are updated.');
    } catch (err) {
      setError(err.message);
      throw err;
    }
  }

  async function verifyAuditSnippet(snippet) {
    setSavingAdmin('snippet-'+snippet.id);
    setError('');
    try {
      const response = await request('verify-audit-snippet', {id: snippet.id});
      setData(current => ({...current, auditSnippets: current.auditSnippets.map(s => String(s.id) === String(snippet.id) ? response.snippet : s)}));
      setNotice(response.snippet.active ? 'Verified rule is active for future audits.' : 'See the verification explanation on this snippet.');
    } catch (err) { setError(err.message); }
    finally { setSavingAdmin(''); }
  }

  async function saveAuditSnippet(snippet, updates) {
    setSavingAdmin(`snippet-${snippet.id}`);
    setError('');
    try {
      const { snippet: saved } = await request('update-audit-snippet', { id: snippet.id, ...updates });
      const place = (next) => setData(current => ({
        ...current,
        auditSnippets: current.auditSnippets.map(item => String(item.id) === String(snippet.id) ? { ...next, id: item.id } : item),
      }));
      place(saved);
      // A rule only becomes active once it has been checked against FAQs and Notices,
      // so saving an unverified rule verifies it instead of silently leaving it off.
      if (saved.verification && saved.verification !== 'verified') {
        setNotice('Saved. Verifying against FAQs and Notices…');
        const { snippet: verified } = await request('verify-audit-snippet', { id: snippet.id });
        place(verified);
        setNotice(verified.active ? 'Saved and verified. The rule is active for future audits.' : `Saved, but not activated: ${verified.verificationNote || 'the FAQs and Notices do not support this rule yet.'}`);
      } else {
        setNotice(saved.active ? 'Saved. The rule is active.' : 'Saved. The rule is inactive.');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingAdmin('');
    }
  }

  async function deleteAuditSnippet(snippet) {
    if (
      !window.confirm(
        `Delete “${snippet.title || `Audit snippet #${snippet.id}`}” permanently? Future audits will stop using this guidance.`,
      )
    )
      return;
    setSavingAdmin(`snippet-${snippet.id}`);
    setError('');
    try {
      await request('delete-audit-snippet', { id: snippet.id });
      // Update in place: no full reload, so the page stays where it is.
      setData((current) => ({ ...current, auditSnippets: (current.auditSnippets || []).filter((item) => String(item.id) !== String(snippet.id)) }));
      setNotice('Audit snippet deleted.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingAdmin('');
    }
  }

  if (!session)
    return (
      <main className="audit-login">
        <Logo />
        <h1>Conversation Audit</h1>
        <p>Sign in through the FundedNext Support Assistant, then return here.</p>
        <Link className="btn btn-primary" href="/">
          Go to sign in
        </Link>
      </main>
    );
  if (loading) return <AuditLaunchLoader />;
  if (accessDenied)
    return (
      <main className="audit-login">
        <Logo />
        <h1>Audit access is restricted</h1>
        <p>{error || 'A Master Admin can grant your @nextventures.io account access from Audit settings.'}</p>
        <Link className="btn btn-primary" href="/">
          Back to Support Assistant
        </Link>
      </main>
    );

  const settingsPage = view === 'settings' ? 'settings-agents' : view;
  const historyAttentionCount = (job, key) => {
    const s = job.scoreSummary || {};
    return key === 'critical' ? Number(s.criticalFailures || 0) : key === 'flag' ? Number(s.flagged || 0) : key === 'risk' ? Number(s.risky || 0) : key === 'manual' ? Number(s.manualReview || 0) : 1;
  };
  const scorecardJobs = (data?.jobs || []).filter((job) => historyJobMatches(job, historyFilter));
  const historyNeedle = historyQuery.trim().toLowerCase().replace(/^#/, '');
  const historyJobs = (historyFilter === 'scorecard' && historyAttention !== 'all' ? scorecardJobs.filter((job) => historyAttentionCount(job, historyAttention) > 0) : scorecardJobs)
    .filter((job) => !historyNeedle || [job.id, auditAgentLabel(job), ...(job.agentNames || []), job.runnerName, job.runnerEmail].some((part) => String(part || '').toLowerCase().includes(historyNeedle)))
    // Conversation dates (when the chats happened), not the date the batch was run.
    .filter((job) => {
      if (!historyRange.from && !historyRange.to) return true;
      const period = job.conversationPeriod || (job.filters?.from ? { from: job.filters.from, to: job.filters.to || job.filters.from } : null);
      if (!period?.from || !period?.to) return false;
      const start = String(period.from).slice(0, 10); const end = String(period.to).slice(0, 10);
      return (!historyRange.to || start <= historyRange.to) && (!historyRange.from || end >= historyRange.from);
    })
    .filter((job) => !historyAgents.length || (job.agentNames || []).some((name) => historyAgents.includes(name)));
  const historyAgentOptions = [...new Set((data?.jobs || []).flatMap((job) => job.agentNames || []).filter(Boolean))].sort((a, b) => a.localeCompare(b))
    .map((name) => ({ id: name, name, count: (data?.jobs || []).filter((job) => (job.agentNames || []).includes(name)).length }));
  const historyFiltered = !!(historyRange.from || historyRange.to || historyAgents.length);
  const progress = currentJob?.total ? Math.round((currentJob.processed / currentJob.total) * 100) : 0;
  const avg = (key) =>
    completedResults.length
      ? (
          completedResults.reduce(
            (sum, item) => sum + (key === 'finalScore' ? calculatedFinal(item.audit) : Number(item.audit?.[key] || 0)),
            0,
          ) / completedResults.length
        ).toFixed(2)
      : '—';

  const complexityScores = completedResults.map((item) => item.audit?.complexity)
    .filter((value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)))
    .map(Number);
  const avgComplexity = complexityScores.length
    ? (complexityScores.reduce((sum, value) => sum + value, 0) / complexityScores.length).toFixed(2)
    : '—';

  return (
    <>
      <Head>
        <title>Conversation Audit · FundedNext</title>
      </Head>
      <div className="audit-shell">
        <aside className="audit-sidebar">
          <div className="audit-brand">
            <Logo />
            <div>
              <b>FundedNext</b>
              <span>Conversation Audit</span>
            </div>
          </div>
          <nav>
            {data?.access?.canRun && (
              <button className={view === 'control' ? 'active' : ''} {...navProps('control')}>
                <i>⌁</i>
                <span>Audit control</span>
              </button>
            )}
            <button className={view === 'results' ? 'active' : ''} {...navProps('results')}>
              <i>▤</i>
              <span>Results</span>
              {results.length > 0 && <em>{results.length}</em>}
            </button>
            <button className={view === 'history' ? 'active' : ''} {...navProps('history')}>
              <i>◷</i>
              <span>Audit history</span>
            </button>
            <button className={view === 'my-disputes' ? 'active' : ''} {...navProps('my-disputes')}>
              <i>✉</i>
              <span>My disputes</span>
              {(data?.myDisputes || []).some((item) => item.status === 'pending') && (
                <em>{data.myDisputes.filter((item) => item.status === 'pending').length}</em>
              )}
            </button>
            {data?.access?.canReviewDisputes && (
              <button className={view === 'disputes' ? 'active' : ''} {...navProps('disputes')}>
                <i>⚑</i>
                <span>Disputes</span>
                {data.auditDisputes?.filter((item) => item.status === 'pending').length > 0 && (
                  <em>{data.auditDisputes.filter((item) => item.status === 'pending').length}</em>
                )}
              </button>
            )}
            {data?.access?.canReviewDisputes && (
              <button className={view === 'snippets' ? 'active' : ''} {...navProps('snippets')}>
                <i>⌘</i>
                <span>Audit snippets</span>
                {data.auditSnippets?.filter((item) => item.active !== false).length > 0 && (
                  <em>{data.auditSnippets.filter((item) => item.active !== false).length}</em>
                )}
              </button>
            )}
            {[...(data?.access?.canRun ? [['Metric Scores', 'metrics', 'M']] : []), ['Agent Scores', 'agents', 'A']].map(([groupTitle, prefix, initial]) => (
              <div className="scv-nav-group" key={prefix} role="group" aria-label={groupTitle}>
                <span className="scv-nav-title">{groupTitle}</span>
                {['L1', 'L2'].map((lvl) => {
                  const key = `${prefix}-${lvl.toLowerCase()}`;
                  return (
                    <button key={key} className={`scv-nav-sub ${view === key ? 'active' : ''}`} aria-label={`${groupTitle}, ${lvl} Agents`} aria-current={view === key ? 'page' : undefined} {...navProps(key)}>
                      <i aria-hidden="true">{initial}{lvl.slice(1)}</i>
                      <span>{lvl} Agents</span>
                    </button>
                  );
                })}
              </div>
            ))}
            {data?.access?.canManage && (
              <div className="scv-nav-group" role="group" aria-label="Audit settings">
                <span className="scv-nav-title">Audit settings</span>
                {SETTINGS_SECTIONS.map(([key, label, icon]) => (
                  <button key={key} className={`scv-nav-sub ${settingsPage === key ? 'active' : ''}`} aria-current={settingsPage === key ? 'page' : undefined} {...navProps(key)}>
                    <i aria-hidden="true">{icon}</i>
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}
          </nav>
          <div className="sidebar-health">
            <StatusOrb state={health?.state || 'checking'} />
            <div>
              <b>
                {data?.access?.permission === 'self'
                  ? 'My Audits ready'
                  : health?.state === 'healthy'
                    ? 'Systems connected'
                    : health?.state === 'degraded'
                      ? 'Fallback available'
                      : health?.state === 'offline'
                        ? 'Connection needed'
                        : 'Checking systems'}
              </b>
              <small>
                {data?.access?.permission === 'self'
                  ? 'Private results matched by email'
                  : `${health?.healthyGeminiKeys || 0} Gemini keys healthy`}
              </small>
            </div>
          </div>
          <div className="audit-side-foot">
            <div className="audit-credit"><small>Developed by</small><strong>Faiyaz Ahmed</strong></div>
            <Link href="/">← Support assistant</Link>
            {data?.access?.canManage && <Link href="/admin">Admin console</Link>}
          </div>
        </aside>

        <main className="audit-main">
          <header className="audit-topbar">
            <div>
              <span className="eyebrow">Customer Experience Intelligence</span>
              <h1>
                {view === 'control'
                  ? 'Audit conversations'
                  : view === 'results'
                    ? 'Audit results'
                    : view === 'history'
                      ? data?.access?.permission === 'self'
                        ? 'My Audits'
                        : 'Audit history'
                      : view === 'my-disputes'
                        ? 'My disputes'
                      : view === 'disputes'
                        ? 'Audit disputes'
                        : view === 'snippets'
                          ? 'Audit snippets'
                          : view.startsWith('metrics-')
                            ? `Metric Scores, ${view.slice(-2).toUpperCase()} Agents`
                            : view.startsWith('agents-')
                              ? `Agent Scores, ${view.slice(-2).toUpperCase()} Agents`
                              : SETTINGS_SECTIONS.find(([key]) => key === settingsPage)?.[1] || 'Audit settings'}
              </h1>
            </div>
            <div className="audit-top-actions">
              <button className="theme-toggle" onClick={toggleTheme} aria-label="Change theme">
                <span>{theme === 'dark' ? '☀' : '☾'}</span>
                {theme === 'dark' ? 'Light mode' : 'Dark mode'}
              </button>
              {data?.access?.canRun && (
                <button className="health-refresh" onClick={() => checkHealth()}>
                  <span className={health?.state === 'checking' ? 'spin' : ''}>↻</span> Check connections
                </button>
              )}
            </div>
          </header>
          {error && (
            <div className="audit-alert error">
              <b>Action needed</b>
              <span>{error}</span>
              <button onClick={() => setError('')}>×</button>
            </div>
          )}
          {notice && (
            <div className="audit-alert success">
              <b>Done</b>
              <span>{notice}</span>
              <button onClick={() => setNotice('')}>×</button>
            </div>
          )}

          {['results', 'history', 'metrics-l1', 'metrics-l2', 'agents-l1', 'agents-l2'].includes(view) && (
            <ConversationSearch key={`lookup-${view}`} request={request} onOpen={openComparison} />
          )}

          {(view === 'metrics-l1' || view === 'metrics-l2') && data?.access?.canRun && (
            <MetricScoresView key={view} level={view === 'metrics-l2' ? 'L2' : 'L1'} request={request} DateFilter={AuditDateRangeFilter} onOpenResult={(result) => openComparison(result)} />
          )}
          {(view === 'agents-l1' || view === 'agents-l2') && (
            <AgentScoresView key={view} level={view === 'agents-l2' ? 'L2' : 'L1'} request={request} DateFilter={AuditDateRangeFilter} onOpenResult={(result) => openComparison(result)} />
          )}

          {view === 'control' && data?.access?.canRun && (
            <div className="audit-control-layout">
              <section className="audit-card connection-card">
                <div className="card-heading">
                  <div>
                    <span>Live readiness</span>
                    <h2>
                      Connections and capacity{' '}
                      <AuditTip text="Shows whether Intercom, the Gemini key pool, and saved knowledge are ready before an audit starts." />
                    </h2>
                    <p>Live checks use harmless test requests and never send a customer conversation.</p>
                  </div>
                  <StatusOrb state={health?.state || 'checking'} />
                </div>
                <div className="connection-grid">
                  <div className={health?.intercom?.connected ? 'connected' : health?.state === 'checking' ? 'checking' : 'disconnected'}>
                    <ConnectionLogo
                      type="intercom"
                      state={health?.intercom?.connected ? 'connected' : health?.state === 'checking' ? 'checking' : 'disconnected'}
                    />
                    <span>
                      <b>Intercom</b>
                      <small>{health?.intercom?.detail || 'Checking connection…'}</small>
                    </span>
                  </div>
                  <div
                    className={
                      (health?.healthyGeminiKeys || 0) > 0 ? 'connected' : health?.state === 'checking' ? 'checking' : 'disconnected'
                    }
                  >
                    <ConnectionLogo
                      type="gemini"
                      state={
                        (health?.healthyGeminiKeys || 0) > 0 ? 'connected' : health?.state === 'checking' ? 'checking' : 'disconnected'
                      }
                    />
                    <span>
                      <b>Gemini pool</b>
                      <small>
                        {health?.state === 'checking'
                          ? 'Testing saved keys…'
                          : `${health?.healthyGeminiKeys || 0} of ${health?.gemini?.length ?? data?.connection?.geminiKeyCount ?? 0} keys ready`}
                      </small>
                    </span>
                  </div>
                  <div className="connected">
                    <ConnectionLogo type="knowledge" state="connected" />
                    <span>
                      <b>Knowledge</b>
                      <small>Live FAQs, Notices and corrections</small>
                    </span>
                  </div>
                </div>
              </section>

              <section className={`audit-card direct-card ${directMode ? 'engaged' : ''}`}>
                <div className="card-heading">
                  <div>
                    <span>Direct audit</span>
                    <h2>
                      Specific conversation IDs{' '}
                      <AuditTip text="Audits only the IDs entered here. Agent, date, and sample controls are ignored while this field contains an ID." />
                    </h2>
                    <p>Enter one or multiple Intercom conversation IDs separated by commas or new lines.</p>
                  </div>
                  {directMode && <b className="override-pill">Override active</b>}
                </div>
                <textarea
                  value={conversationIds}
                  onChange={(event) => setConversationIds(event.target.value)}
                  placeholder={'Paste one or more real Intercom conversation IDs here…'}
                  rows={4}
                />
                {directMode && (
                  <div className="override-note">
                    <i>↳</i>
                    <span>
                      <b>Direct conversation mode</b>Agent, date and priority-sample filters below will be ignored. If several agents helped in one chat, each gets their own result.
                    </span>
                  </div>
                )}
              </section>

              <div className={`sample-controls ${directMode ? 'disabled' : ''}`} aria-disabled={directMode}>
                <section className="audit-card agent-card">
                  <div className="card-heading">
                    <div>
                      <span>Step 1</span>
                      <h2>
                        Select agents{' '}
                        <AuditTip text="Choose whose conversations can enter this batch. No agent is selected automatically." />
                      </h2>
                      <p>
                        {selectedAgents.length} selected from {enabledAgents.length} enabled agents.
                      </p>
                    </div>
                    <button
                      onClick={() =>
                        setSelectedAgents(selectedAgents.length === enabledAgents.length ? [] : enabledAgents.map((agent) => agent.id))
                      }
                    >
                      {selectedAgents.length === enabledAgents.length ? 'Clear all' : 'Select all'}
                    </button>
                  </div>
                  <input
                    className="agent-search"
                    value={agentSearch}
                    onChange={(event) => setAgentSearch(event.target.value)}
                    placeholder="Search agents…"
                  />
                  {selectedAgents.length > 0 && (
                    <div className="selected-agent-chips" aria-label="Selected agents">
                      {enabledAgents
                        .filter((agent) => selectedAgents.includes(agent.id))
                        .map((agent) => (
                          <button
                            type="button"
                            key={agent.id}
                            onClick={() => setSelectedAgents((current) => current.filter((id) => id !== agent.id))}
                            aria-label={`Remove ${agent.name}`}
                          >
                            {agent.name} <span aria-hidden="true">×</span>
                          </button>
                        ))}
                    </div>
                  )}
                  <div className="agent-picker">
                    {visibleAgents.map((agent) => (
                      <label key={agent.id} className={selectedAgents.includes(agent.id) ? 'selected' : ''}>
                        <input
                          type="checkbox"
                          checked={selectedAgents.includes(agent.id)}
                          onChange={() =>
                            setSelectedAgents((current) =>
                              current.includes(agent.id) ? current.filter((id) => id !== agent.id) : [...current, agent.id],
                            )
                          }
                        />
                        <span className="agent-avatar">
                          {agent.name
                            .split(/\s+/)
                            .map((part) => part[0])
                            .slice(0, 2)
                            .join('')}
                        </span>
                        <span>
                          <b>{agent.name}</b>
                          <small>{agent.email || `Intercom ID ${agent.id}`}</small>
                        </span>
                        <i>✓</i>
                      </label>
                    ))}
                  </div>
                </section>
                <section className="audit-card sample-card">
                  <div className="card-heading">
                    <div>
                      <span>Step 2</span>
                      <h2>
                        Choose the sample{' '}
                        <AuditTip text="The date range limits eligible conversations; the requested sample size is shared across all selected agents." />
                      </h2>
                      <p>
                        Bot-only chats are excluded, then the conversations with the most messages from each selected agent are prioritized.
                      </p>
                    </div>
                  </div>
                  <AuditDateRangeFilter
                    from={from}
                    to={to}
                    onApply={(nextFrom, nextTo) => {
                      setFrom(nextFrom);
                      setTo(nextTo);
                    }}
                  />
                  {selectedAgents.length > 1 && (
                    <fieldset className="sample-mode">
                      <legend>
                        How should the sample be allocated?{' '}
                        <AuditTip text="Choose one shared total, or request the same number for each agent. If enough unique conversations cannot be found for an agent, the batch will stop and explain the shortage." />
                      </legend>
                      <label className={!perAgent ? 'chosen' : ''}>
                        <input type="radio" name="sample-mode" checked={!perAgent} onChange={() => setPerAgent(false)} />
                        <span>
                          <b>Shared total</b>
                          <small>The selected number is spread across the selected agents.</small>
                        </span>
                      </label>
                      <label className={perAgent ? 'chosen' : ''}>
                        <input type="radio" name="sample-mode" checked={perAgent} onChange={() => setPerAgent(true)} />
                        <span>
                          <b>Per agent</b>
                          <small>Request the selected number for each agent.</small>
                        </span>
                      </label>
                      <p>
                        {perAgent
                          ? `${customSample || sampleSize} per agent × ${selectedAgents.length} agents = ${Number(customSample || sampleSize) * selectedAgents.length} conversations`
                          : `${customSample || sampleSize} conversations total across ${selectedAgents.length} agents`}
                        . Maximum 100 per batch.
                      </p>
                    </fieldset>
                  )}
                  <label className="sample-label">
                    {perAgent && selectedAgents.length > 1 ? 'Conversations per agent' : 'Total priority conversations'}{' '}
                    <AuditTip text="The auditor favors conversations with the most messages written by the selected agent because they provide more evidence of handling skill." />
                  </label>
                  <div className="sample-options">
                    {[10, 20, 30, 40].map((value) => (
                      <button
                        key={value}
                        className={!customSample && sampleSize === value ? 'active' : ''}
                        onClick={() => {
                          setSampleSize(value);
                          setCustomSample('');
                        }}
                      >
                        {value}
                      </button>
                    ))}
                    <label className={customSample ? 'active' : ''}>
                      <span>Custom</span>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={customSample}
                        onChange={(event) => setCustomSample(event.target.value)}
                        placeholder="50"
                      />
                    </label>
                  </div>
                  <div className="sampling-note">
                    <i>⌁</i>
                    <span>
                      <b>
                        Insight-first selection{' '}
                        <AuditTip text="Selection is based on the selected agent's own meaningful replies, not total bot or customer message volume." />
                      </b>
                      The auditor compares a broad candidate pool and selects the conversations with the highest message count from the
                      chosen agent. Recent conversations break ties.
                    </span>
                  </div>
                </section>
              </div>
              <section className="launch-card">
                <div>
                  <span>Ready when you are</span>
                  <h2>
                    {directMode
                      ? `${conversationIds.split(/[\s,]+/).filter(Boolean).length} specific conversation${conversationIds.split(/[\s,]+/).filter(Boolean).length === 1 ? '' : 's'}`
                      : `${perAgent && selectedAgents.length > 1 ? Number(customSample || sampleSize) * selectedAgents.length : customSample || sampleSize} priority conversations across ${selectedAgents.length} agent${selectedAgents.length === 1 ? '' : 's'}`}
                  </h2>
                  <p>Audits are saved after every conversation and can safely resume after a refresh.</p>
                  <p className="scm-launch-note">
                    Scorecard audit: L1 agents are scored on Live Chat; L2 agents on Email, or PSTF when the agent answered in the linked ticket.
                  </p>
                </div>
                <div className="launch-action">
                  <AuditTip text="Creates a saved batch and processes one conversation at a time. Progress survives refreshes and can be paused or cancelled." />
                  <button className="launch-button" disabled={running || health?.state === 'offline'} onClick={startAudit}>
                    <span>{running ? 'Auditing…' : 'Start audit'}</span>
                    <i>{running ? '◌' : '→'}</i>
                  </button>
                </div>
              </section>
            </div>
          )}

          {view === 'results' && (
            <div className="audit-results-page">
              {currentJob ? (
                <>
                  <section className={`audit-progress-card ${running ? 'running' : ''}`}>
                    <div className="progress-visual">
                      <div className="progress-orbit">
                        <i />
                        <i />
                        <b>{currentJob.status === 'completed' ? '✓' : 'QA'}</b>
                      </div>
                    </div>
                    <div className="progress-copy">
                      <span>
                        Batch #{currentJob.id} · {currentJob.mode === 'direct' ? 'Direct conversation audit' : 'Priority sample'}
                      </span>
                      <BatchRunner job={currentJob} results={results} />
                      <h2>{currentJob.stage || 'Preparing audit'}</h2>
                      <p>
                        {currentJob.status === 'completed'
                          ? `Completed ${formatDate(currentJob.updatedAt)}`
                          : currentJob.status === 'failed'
                            ? currentJob.error
                            : `${elapsed}s in this session · every selection checkpoint and result is saved`}
                      </p>
                      <div className="progress-track">
                        <i
                          style={{
                            width: `${Math.max(currentJob.selection?.checked ? Math.round((currentJob.selection.checked / Math.max(1, currentJob.selection.available)) * 12) : currentJob.processed ? 4 : 0, progress)}%`,
                          }}
                        />
                      </div>
                      <small>
                        {currentJob.selection && !currentJob.selection.completed && currentJob.processed === 0
                          ? `Checked ${currentJob.selection.checked} of ${currentJob.selection.available} candidates · selecting ${currentJob.selection.requested}`
                          : `${currentJob.processed} of ${currentJob.total} conversations · ${progress}%`}
                      </small>
                    </div>
                    <div className="progress-actions">
                      {data?.access?.canRun && running && (
                        <>
                          <span>
                            <AuditTip text="Stops after the current conversation is safely saved. The batch remains resumable on any device." />
                            <button onClick={pauseAudit}>Pause safely</button>
                          </span>
                          <span>
                            <AuditTip text="Stops the remaining queue permanently. Results already completed stay saved." />
                            <button className="danger" onClick={cancelAudit}>
                              Cancel audit
                            </button>
                          </span>
                        </>
                      )}
                      {data?.access?.canRun && !running && currentJob.status === 'paused' && (
                        <>
                          <span>
                            <AuditTip text="Continues from the next saved checkpoint in this batch." />
                            <button onClick={resumeAudit}>Resume audit</button>
                          </span>
                          <span>
                            <AuditTip text="Stops the remaining queue permanently. Results already completed stay saved." />
                            <button className="danger" onClick={cancelAudit}>
                              Cancel audit
                            </button>
                          </span>
                        </>
                      )}
                      {data?.access?.canRun && !running && ['completed', 'cancelled', 'failed'].includes(currentJob.status) && (
                        <button
                          onClick={() => {
                            setView('control');
                            setCurrentJob(null);
                            setResults([]);
                            setSelectedAgents([]);
                          }}
                        >
                          New audit
                        </button>
                      )}
                    </div>
                  </section>
                  <ProgressReport job={currentJob} results={results} running={running} elapsed={elapsed} pace={pace} />
                  <div className="audit-kpis">
                    {currentJob?.scorecard === true ? (
                      (() => {
                        const kpi = scorecardKpis(results);
                        return (
                          <>
                            <Metric label="Completed chats" value={completedConversationCount} />
                            <Metric label="Agent evaluations" value={kpi.evaluations} />
                            <Metric label="Average score" value={kpi.average} tone="accent" />
                            <Metric label="Pass rate" value={kpi.passRate} />
                            <Metric label="Critical failures" value={kpi.criticalFailures} />
                            <Metric label="Manual review" value={kpi.manualReview} />
                            <Metric label="Flagged" value={attentionTotals.flagged} />
                            <Metric label="Timing risks" value={attentionTotals.risky} />
                          </>
                        );
                      })()
                    ) : (
                      <>
                        <Metric label="Completed chats" value={completedConversationCount} />
                        <Metric label="Agent evaluations" value={completedResults.length} />
                        <Metric label="Average quality" value={avg('quality')} />
                        <Metric label="Average efficiency" value={avg('efficiency')} />
                        <Metric label="Average complexity" value={avgComplexity} />
                        <Metric label="Average final" value={avg('finalScore')} tone="accent" />
                        <Metric label="Manual review" value={completedResults.filter((item) => item.audit?.manualReview).length} />
                      </>
                    )}
                  </div>
                  <section className="speed-summary" aria-label="Speed averages for this batch">
                    <header>
                      <h3>Speed</h3>
                      <p>Average of every conversation in this batch; a time that could not be measured is left out, never counted as zero.</p>
                    </header>
                    <div className="speed-tiles">
                      <SpeedTile label="FRT" name="Average first response" value={batchTiming.frt} target={batchTiming.targets.frt} count={batchTiming.frtCount} total={batchTiming.total} />
                      <SpeedTile label="ART" name="Average response time" value={batchTiming.art} target={batchTiming.targets.art} count={batchTiming.artCount} total={batchTiming.total} />
                      <SpeedTile label="AHT" name="Average handling time" value={batchTiming.aht} target={currentJob?.scorecard ? null : batchTiming.targets.aht} count={batchTiming.ahtCount} total={batchTiming.total} />
                    </div>
                  </section>
                  {batchRerun?.jobId === currentJob?.id && (
                    <BatchRerunPanel run={batchRerun} onCancel={() => { if (batchRunRef.current) batchRunRef.current.cancel = true; }} onRetry={(ids) => rerunBatch(ids)} onDismiss={() => { try { localStorage.removeItem('auditRerun:' + batchRerun.jobId); } catch { /* optional */ } setBatchRerun(null); }} onOpen={(id) => { const found = results.find((item) => String(item.id) === String(id)); if (found) openComparison(found, true, makeNav()); }} />
                  )}
                  <section className="results-toolbar">
                    <div>
                      <h2>Conversation evaluations</h2><label className="audit-fails-toggle"><input type="checkbox" checked={failsFirst} onChange={event=>setFailsFirst(event.target.checked)} /><span>Show failed evaluations first</span></label>
                      <p>
                        {filteredResults.length === results.length ? `${results.length} saved result${results.length === 1 ? 's' : ''} in this batch.` : `Showing ${filteredResults.length} of ${results.length} saved results.`}
                      </p>
                    </div>
                    <div>
                      {data?.access?.canManage && currentJob?.scorecard === true && results.some((item) => item.status === 'completed' && item.scorecard) && (
                        <button type="button" className="batch-rerun-button" disabled={!!batchRerun?.running} onClick={() => rerunBatch()}>
                          {batchRerun?.running ? `Rerunning ${batchRerun.done} of ${batchRerun.total}…` : 'Rerun this audit batch with AI'}
                        </button>
                      )}
                      <button onClick={() => download('csv')}>⇩ Summary CSV</button>
                      <button onClick={() => download('csv', true)}>⇩ Detailed CSV</button>
                      <button className="primary" onClick={() => download('html')}>
                        ⇩ HTML report
                      </button>
                    </div>
                  </section>
                  {currentJob?.scorecard === true && !!results.length && (
                    <div className="scm-filterbar" role="group" aria-label="Filter conversations">
                      <span>Filter</span>
                      {[
                        ['all', 'All', results.length, ''],
                        ['critical', 'Critical failure', tagCounts.critical || 0, ''],
                        ['below', 'Below pass mark', tagCounts.below || 0, ''],
                        ['manual', 'Manual review', tagCounts.manual || 0, ''],
                        ['flag', 'Flagged', tagCounts.flag || 0, 'flag'],
                        ['risk', 'Any risk', tagCounts.risk || 0, 'caution'],
                        ['risk-art', 'ART risk', tagCounts['risk-art'] || 0, 'caution'],
                        ['risk-aht', 'AHT risk', tagCounts['risk-aht'] || 0, 'caution'],
                      ].map(([key, label, count, tone]) => (
                        <button key={key} type="button" className={`scm-filter ${tone}`} aria-pressed={resultFilter === key} disabled={key !== 'all' && !count && resultFilter !== key} onClick={() => setResultFilter(key)}>
                          {key === 'flag' && <FlagIcon />}
                          {key.startsWith('risk') && <RiskIcon />}
                          {label}
                          <b>{count}</b>
                        </button>
                      ))}
                    </div>
                  )}                  <div className="audit-result-list">
                    {orderedResults.map((result) => {
                      const rk = String(result.id || `${result.conversationId}-${result.agentId}-${result.status}`);
                      return (
                        <div key={rk} data-rk={rk} className={`rc-wrap${lastViewed === rk ? ' rc-last' : ''}`}>
                          <ResultCard request={request}
                            result={result}
                            onCompare={(r) => openComparison(r, true, makeNav())}
                            onRetry={data?.access?.canRun ? retryConversation : null}
                          />
                        </div>
                      );
                    })}
                    {!!results.length && !filteredResults.length && (
                      <div className="empty-results">
                        <h3>No conversations match this filter</h3>
                        <p>Choose another filter above, or All to see every result.</p>
                      </div>
                    )}
                    {!results.length && (
                      <div className="empty-results">
                        <StatusOrb state={running ? 'checking' : 'offline'} />
                        <h3>{running ? 'The first conversation is being prepared' : 'No results saved yet'}</h3>
                        <p>Live status and the first scored result will appear here automatically.</p>
                      </div>
                    )}
                  </div>
                </>
              ) : running ? (
                <AuditBatchPreparation
                  elapsed={elapsed}
                  direct={directMode}
                  requested={directMode ? conversationIds.split(/[\s,]+/).filter(Boolean).length : Number(customSample || sampleSize)}
                />
              ) : (
                <div className="empty-results large">
                  <span>▤</span>
                  <h2>No audit selected</h2>
                  <p>Start a new audit or open one from Audit history.</p>
                  <button onClick={() => setView('control')}>Open audit control</button>
                </div>
              )}
            </div>
          )}

          {view === 'history' && (
            <div className="audit-history">
              <section className="audit-card">
                <div className="card-heading">
                  <div>
                    <span>Saved securely</span>
                    <h2>{data?.access?.permission === 'self' ? 'My Audits' : 'Recent audit batches'}</h2>
                    <p>
                      {data?.access?.permission === 'self'
                        ? 'Only results matched to your verified Intercom email appear here.'
                        : 'Each batch stores structured scores, feedback, evidence references, and timing details. Raw Intercom transcripts and temporary identity mappings are not stored.'}
                    </p>
                  </div>
                  <div className="history-heading-actions">
                    <button onClick={() => bootstrap()}>Refresh</button>
                    {data?.access?.canManage && (
                      <button
                        className="history-delete"
                        disabled={!selectedHistoryJobs.length || deletingHistory}
                        onClick={deleteSelectedHistory}
                      >
                        {deletingHistory
                          ? 'Deleting…'
                          : `Delete selected${selectedHistoryJobs.length ? ` (${selectedHistoryJobs.length})` : ''}`}
                      </button>
                    )}
                  </div>
                </div>
                <div className="hx-search">
                  <input type="search" value={historyQuery} onChange={(event) => { setHistoryQuery(event.target.value); setSelectedHistoryJobs([]); }} placeholder="Search batches by agent name, batch number or who ran it" aria-label="Search audit batches" autoComplete="off" />
                  {(historyQuery || historyFiltered) && <small>{historyJobs.length} of {scorecardJobs.length} batches</small>}
                </div>
                <div className="hx-filters">
                  <AuditDateRangeFilter from={historyRange.from} to={historyRange.to} allowAll label="Conversation date" onApply={(from, to) => { setHistoryRange({ from, to }); setSelectedHistoryJobs([]); }} />
                  <AgentFilter options={historyAgentOptions} value={historyAgents} countLabel="batches" onChange={(ids) => { setHistoryAgents(ids); setSelectedHistoryJobs([]); }} />
                  {historyFiltered && <button type="button" className="af-clear" onClick={() => { setHistoryRange({ from: '', to: '' }); setHistoryAgents([]); setSelectedHistoryJobs([]); }}>Reset filters</button>}
                </div>
                <div className="scm-history-filter">
                  <label>
                    <span>Show</span>
                    <select
                      value={historyFilter}
                      onChange={(event) => {
                        setHistoryFilter(event.target.value);
                        setSelectedHistoryJobs([]);
                      }}
                    >
                      <option value="scorecard">Scorecard evaluations</option>
                      <option value="legacy">Old Metrics Evaluations</option>
                    </select>
                  </label>
                </div>
                {historyFilter === 'scorecard' && (
                  <div className="scm-filterbar" role="group" aria-label="Filter audit batches">
                    <span>Batches with</span>
                    {[['all', 'Any result', ''], ['critical', 'Critical failures', ''], ['manual', 'Manual review', ''], ['flag', 'Flags', 'flag'], ['risk', 'Timing risks', 'caution']].map(([key, label, tone]) => (
                      <button key={key} type="button" className={`scm-filter ${tone}`} aria-pressed={historyAttention === key} onClick={() => { setHistoryAttention(key); setSelectedHistoryJobs([]); }}>
                        {key === 'flag' && <FlagIcon />}
                        {key === 'risk' && <RiskIcon />}
                        {label}
                        <b>{key === 'all' ? scorecardJobs.length : scorecardJobs.filter((job) => historyAttentionCount(job, key) > 0).length}</b>
                      </button>
                    ))}
                  </div>
                )}                {data?.access?.canManage && !!historyJobs.length && (
                  <div className="history-selection-bar">
                    <label>
                      <input
                        type="checkbox"
                        checked={
                          historyJobs.filter((job) => !['queued', 'running', 'paused'].includes(job.status)).length > 0 &&
                          historyJobs
                            .filter((job) => !['queued', 'running', 'paused'].includes(job.status))
                            .every((job) => selectedHistoryJobs.includes(String(job.id)))
                        }
                        onChange={(event) =>
                          setSelectedHistoryJobs(
                            event.target.checked
                              ? historyJobs
                                  .filter((job) => !['queued', 'running', 'paused'].includes(job.status))
                                  .map((job) => String(job.id))
                              : [],
                          )
                        }
                      />{' '}
                      Select all finished batches
                    </label>
                    <small>
                      {selectedHistoryJobs.length
                        ? `${selectedHistoryJobs.length} batch${selectedHistoryJobs.length === 1 ? '' : 'es'} selected · ${(data.jobs || []).filter((job) => selectedHistoryJobs.includes(String(job.id))).reduce((sum, job) => sum + Number(job.evaluations || 0), 0)} saved evaluations`
                        : 'Select completed or cancelled batches for permanent deletion'}
                    </small>
                  </div>
                )}
                <div className="history-list">
                  {historyJobs.map((job) => {
                    const active = ['queued', 'running', 'paused'].includes(job.status);
                    const selected = selectedHistoryJobs.includes(String(job.id));
                    return (
                      <article key={job.id} className={`hx-card ${selected ? 'selected' : ''} ${active ? 'is-active' : ''}`}>
                        <label className="hx-select" title={active ? 'Cancel or complete this audit before deleting it' : `Select audit ${job.id}`}>
                          <input
                            type="checkbox"
                            disabled={active || !data?.access?.canManage}
                            checked={selected}
                            onChange={(event) =>
                              setSelectedHistoryJobs((current) =>
                                event.target.checked
                                  ? [...new Set([...current, String(job.id)])]
                                  : current.filter((id) => id !== String(job.id)),
                              )
                            }
                          />
                        </label>
                        <button type="button" className="hx-open" onClick={() => loadJob(job.id)}>
                          <span className="hx-top">
                            <span className={`history-state ${job.status}`}>{job.status}</span>
                            <span className="hx-title"><b>{auditAgentLabel(job)}</b><small>Audit #{job.id}</small></span>
                            <span className="hx-when">{formatDate(job.createdAt)}</span>
                            <span className="hx-count"><b>{job.processed}/{job.total}</b><small>{job.evaluations} evaluations</small></span>
                            <i className="hx-arrow" aria-hidden="true">→</i>
                          </span>
                          <BatchRunner job={job} />
                          {job.scorecard === true && job.scoreSummary?.scorecard ? (
                            <span className="hx-stats" aria-label="Scorecard summary">
                              <span className={`hx-stat hx-lead hx-${batchTone(job.scoreSummary.avgScore)}`} title="Average score"><small>Average</small><b>{job.scoreSummary.avgScore ?? '—'}%</b></span>
                              <span className={`hx-stat hx-${batchTone(job.scoreSummary.passRate, 50)}`} title="Pass rate"><small>Pass rate</small><b>{job.scoreSummary.passRate ?? '—'}%</b></span>
                              <span className={`hx-stat ${job.scoreSummary.criticalFailures ? 'hx-bad' : 'hx-good'}`} title="Critical failures"><small>Critical</small><b>{job.scoreSummary.criticalFailures ?? 0}</b></span>
                              <span className={`hx-stat ${job.scoreSummary.manualReview ? 'hx-warn' : ''}`} title="Results that need a manual review"><small>Manual</small><b>{job.scoreSummary.manualReview ?? 0}</b></span>
                              <span className={`hx-stat ${job.scoreSummary.flagged ? 'hx-flag' : ''}`} title="Conversations with a manager flag"><small><FlagIcon /> Flags</small><b>{job.scoreSummary.flagged ?? 0}</b></span>
                              <span className={`hx-stat ${job.scoreSummary.risky ? 'hx-warn' : ''}`} title="Conversations with an ART or AHT risk (no marks deducted)"><small><RiskIcon /> Risks</small><b>{job.scoreSummary.risky ?? 0}</b></span>
                              {(job.scoreSummary.frt != null || job.scoreSummary.art != null || job.scoreSummary.aht != null) && (
                                <>
                                  <span className="hx-divider" aria-hidden="true" />
                                  <span className="hx-stat hx-time" title="Average first response time"><small>FRT</small><b>{secondsText(job.scoreSummary.frt)}</b></span>
                                  <span className="hx-stat hx-time" title="Average response time"><small>ART</small><b>{secondsText(job.scoreSummary.art)}</b></span>
                                  <span className="hx-stat hx-time" title="Average handling time"><small>AHT</small><b>{secondsText(job.scoreSummary.aht)}</b></span>
                                </>
                              )}
                            </span>
                          ) : job.scoreSummary ? (
                            <span className="hx-stats" aria-label="Old metrics summary">
                              <span className="hx-stat"><small>Quality</small><b>{job.scoreSummary.quality}</b></span>
                              <span className="hx-stat"><small>Efficiency</small><b>{job.scoreSummary.efficiency}</b></span>
                              <span className="hx-stat"><small>Process</small><b>{job.scoreSummary.process}</b></span>
                              <span className="hx-stat hx-lead"><small>Final</small><b>{job.scoreSummary.final}</b></span>
                              {job.timingSummary && (
                                <>
                                  <span className="hx-divider" aria-hidden="true" />
                                  <span className="hx-stat hx-time"><small>FRT</small><b>{secondsText(job.timingSummary.frt)}</b></span>
                                  <span className="hx-stat hx-time"><small>ART</small><b>{secondsText(job.timingSummary.art)}</b></span>
                                  <span className="hx-stat hx-time"><small>AHT</small><b>{secondsText(job.timingSummary.aht)}</b></span>
                                </>
                              )}
                            </span>
                          ) : null}
                        </button>
                      </article>
                    );
                  })}
                  {!data?.jobs?.length && (
                    <div className="empty-results">
                      <h3>No audit history yet</h3>
                      <p>Your completed and resumable batches will appear here.</p>
                    </div>
                  )}
                  {!!data?.jobs?.length && !historyJobs.length && (
                    <div className="empty-results">
                      <h3>{historyFilter === 'legacy' ? 'No old metrics evaluations' : 'No scorecard evaluations yet'}</h3>
                      <p>{historyFilter === 'legacy' ? 'Batches scored with the old three metrics would appear here.' : 'Choose Old Metrics Evaluations to see earlier batches.'}</p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {view === 'my-disputes' && (
            <div className="audit-admin-page">
              <section className="audit-card">
                <div className="card-heading">
                  <div>
                    <span>Your disputes</span>
                    <h2>Disputes and decisions</h2>
                    <p>Every dispute you raised or that concerns your audits, with the metric challenged, the decision, and any score change.</p>
                  </div>
                  <button onClick={() => bootstrap()}>Refresh</button>
                </div>
                <div className="audit-admin-summary">
                  {['pending', 'approved', 'rejected'].map((status) => (
                    <div key={status}>
                      <b>{(data?.myDisputes || []).filter((item) => item.status === status).length}</b>
                      <span>{status === 'pending' ? 'Waiting for review' : status === 'approved' ? 'Approved' : 'Rejected'}</span>
                    </div>
                  ))}
                </div>
                <div className="audit-dispute-queue">
                  {(data?.myDisputes || []).map((item) => (
                    <article key={item.id}>
                      <div>
                        <span className={`audit-dispute-status ${item.status}`}>
                          {item.status === 'pending' ? 'Waiting for review' : item.status === 'approved' ? 'Approved' : 'Rejected'}
                        </span>
                        <h3>
                          {item.metricName ? `${item.metricName} · ` : ''}Conversation {item.conversationId}
                        </h3>
                        <small>Raised {formatDate(item.createdAt)}{item.reviewedAt ? ` · Decided ${formatDate(item.reviewedAt)}${item.reviewedBy ? ` by ${item.reviewedBy}` : ''}` : ''}</small>
                        {item.metricName && (
                          <p className="audit-dispute-metric">
                            <b>{item.metricName}</b>
                            <span>
                              {item.currentVerdict === 'failed' ? 'Failed' : 'Met'} → {item.proposedVerdict === 'failed' ? 'Failed' : 'Met'}
                              {item.status === 'approved' ? ' (applied)' : item.status === 'pending' ? ' (requested)' : ' (not changed)'}
                            </span>
                          </p>
                        )}
                        <p>{item.reason}</p>
                        {item.scoreChange?.from != null && (
                          <small><b>Score:</b> {item.scoreChange.from} → {item.scoreChange.to} points</small>
                        )}
                        {item.reviewerNote && (
                          <small><b>Reviewer note:</b> {item.reviewerNote}</small>
                        )}
                      </div>
                      {item.jobId && <button onClick={() => openAuditDispute(item)}>Open result →</button>}
                    </article>
                  ))}
                  {!(data?.myDisputes || []).length && (
                    <div className="empty-results">
                      <h3>No disputes yet</h3>
                      <p>Open any audit result and choose “Dispute this audit” to challenge a metric. Its progress appears here.</p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {view === 'disputes' && data?.access?.canReviewDisputes && (
            <div className="audit-admin-page">
              <section className="audit-card">
                <div className="card-heading">
                  <div>
                    <span>Review queue</span>
                    <h2>Audit disputes</h2>
                    <p>
                      Pending items appear first. Open the original result to review the full verdict, transcript, and highlighted evidence
                      before deciding. Approving a dispute changes the disputed metric and recalculates the score.
                    </p>
                  </div>
                  <div className="card-heading-actions">
                    {data?.access?.canManage && (
                      <button disabled={savingAdmin === 'repair-disputes'} onClick={repairDisputes} title="Links disputes you approved earlier to the score edits you made by hand, and retires their duplicate snippets">
                        {savingAdmin === 'repair-disputes' ? 'Linking…' : 'Link earlier approvals'}
                      </button>
                    )}
                    <button onClick={() => bootstrap()}>Refresh</button>
                  </div>
                </div>
                <div className="audit-admin-summary">
                  <div>
                    <b>{data.auditDisputes?.filter((item) => item.status === 'pending').length || 0}</b>
                    <span>Pending</span>
                  </div>
                  <div>
                    <b>{data.auditDisputes?.filter((item) => item.status === 'approved').length || 0}</b>
                    <span>Approved</span>
                  </div>
                  <div>
                    <b>{data.auditDisputes?.filter((item) => item.status === 'rejected').length || 0}</b>
                    <span>Rejected</span>
                  </div>
                </div>
                <div className="audit-dispute-queue">
                  {[...(data.auditDisputes || [])]
                    .sort(
                      (a, b) =>
                        (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) ||
                        Date.parse(b.createdAt) - Date.parse(a.createdAt),
                    )
                    .map((item) => (
                      <article key={item.id}>
                        <div>
                          <span className={`audit-dispute-status ${item.status}`}>
                            {item.status === 'pending' ? 'Needs decision' : item.status}
                          </span>
                          <h3>
                            {item.agentName || 'Unknown agent'} · Conversation {item.conversationId}
                          </h3>
                          <small>
                            Submitted by {item.submittedBy || item.submittedByEmail || 'Unknown'} · {formatDate(item.createdAt)}
                          </small>
                          {item.metricName && (
                            <p className="audit-dispute-metric">
                              <b>{item.metricName}</b>
                              <span>
                                {item.currentVerdict === 'failed' ? 'Failed' : 'Met'} → {item.proposedVerdict === 'failed' ? 'Failed' : 'Met'}
                                {item.status === 'approved' ? ' (applied)' : item.status === 'pending' ? ' (requested)' : ' (not changed)'}
                              </span>
                            </p>
                          )}
                          <p>{item.reason}</p>
                          {item.status !== 'pending' && (
                            <small>
                              Reviewed by {item.reviewedBy || 'Unknown'} · {formatDate(item.reviewedAt)}
                            </small>
                          )}
                        </div>
                        <button onClick={() => openAuditDispute(item)}>
                          {item.status === 'pending' ? 'Review dispute' : 'Open decision'} →
                        </button>
                      </article>
                    ))}
                  {!data.auditDisputes?.length && (
                    <div className="empty-results">
                      <h3>No audit disputes</h3>
                      <p>Submitted disputes will appear here automatically.</p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {view === 'snippets' && data?.access?.canReviewDisputes && (
            <div className="audit-admin-page">
              <section className="audit-card">
                <div className="card-heading">
                  <div>
                    <span>Audit-only knowledge</span>
                    <h2>Approved audit snippets</h2>
                    <p>
                      These instructions improve future audits only. They never enter the support chatbot. Disable guidance temporarily or
                      delete it permanently.
                    </p>
                  </div>
                  <button onClick={() => bootstrap()}>Refresh</button>
                </div>
                <div className="audit-admin-summary">
                  <div>
                    <b>{data.auditSnippets?.filter((item) => item.active !== false).length || 0}</b>
                    <span>Active</span>
                  </div>
                  <div>
                    <b>{data.auditSnippets?.filter((item) => item.active === false).length || 0}</b>
                    <span>Inactive</span>
                  </div>
                  <div>
                    <b>{data.auditSnippets?.reduce((sum, item) => sum + (item.evidence?.length || 0), 0) || 0}</b>
                    <span>Evidence links</span>
                  </div>
                </div>
                <div className="audit-snippet-list">
                  {(data.auditSnippets || []).map((snippet) => (
                    <AuditSnippetEditor
                      key={`${snippet.id}-${snippet.updatedAt || ''}`}
                      snippet={snippet}
                      busy={savingAdmin === `snippet-${snippet.id}`}
                      onVerify={verifyAuditSnippet} onSave={saveAuditSnippet}
                      onDelete={deleteAuditSnippet}
                    />
                  ))}
                  {!data.auditSnippets?.length && (
                    <div className="empty-results">
                      <h3>No approved audit snippets</h3>
                      <p>Approving a dispute creates audit-only guidance here after a fresh FAQ and Notices check.</p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}

          {view.startsWith('settings') && data?.access?.canManage && (
            <div className="audit-settings-grid single">
              <div hidden={settingsPage !== 'settings-prompt'}><AuditPromptEditor request={request} /></div>
              <section className="audit-card" hidden={settingsPage !== 'settings-agents'}>
                <div className="card-heading">
                  <div>
                    <span>Intercom directory</span>
                    <h2>
                      Agents and support level{' '}
                      <AuditTip text="Enabled agents appear in audit selection. Level 2 agents are measured on AHT only because their work follows an email-style response cadence." />
                    </h2>
                    <p>Sync the live directory, choose who can be sampled, and mark Level 2 email support.</p>
                  </div>
                  <button disabled={syncingAgents} onClick={syncAgents}>
                    {syncingAgents ? 'Syncing…' : '↻ Sync Intercom'}
                  </button>
                </div>
                <div className="admin-agent-search">
                  <span aria-hidden="true">⌕</span>
                  <input
                    value={adminAgentSearch}
                    onChange={(event) => setAdminAgentSearch(event.target.value)}
                    placeholder="Search by agent name, email, or Intercom ID…"
                    aria-label="Search Intercom agents"
                  />
                  {adminAgentSearch && (
                    <button type="button" onClick={() => setAdminAgentSearch('')} aria-label="Clear agent search">
                      ×
                    </button>
                  )}
                  <small>
                    {adminVisibleAgents.length} of {(data.agents || []).length}
                  </small>
                </div>
                <div className="admin-agent-list">
                  {adminVisibleAgents.map((agent) => {
                    const enabled = enabledDraft.includes(agent.id);
                    const level2 = level2Draft.includes(agent.id);
                    return (
                      <div key={agent.id} className={`admin-agent-row ${enabled ? 'enabled' : ''}`}>
                        <label>
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={() => {
                              setEnabledDraft((current) =>
                                current.includes(agent.id) ? current.filter((id) => id !== agent.id) : [...current, agent.id],
                              );
                              if (enabled) setLevel2Draft((current) => current.filter((id) => id !== agent.id));
                            }}
                          />
                          <span>
                            <b>{agent.name}</b>
                            <small>{agent.email || agent.id}</small>
                          </span>
                          <em>{agent.hasInboxSeat ? 'Inbox seat' : 'No inbox seat'}</em>
                        </label>
                        <span className="level2-control">
                          <button
                            type="button"
                            className={`level2-toggle ${level2 ? 'active' : ''}`}
                            disabled={!enabled}
                            aria-pressed={level2}
                            onClick={() =>
                              setLevel2Draft((current) =>
                                current.includes(agent.id) ? current.filter((id) => id !== agent.id) : [...current, agent.id],
                              )
                            }
                          >
                            {level2 ? 'Level 2 · AHT only' : 'Standard · FRT + ART + AHT'}
                          </button>
                          <AuditTip text="Level 2 removes FRT and ART from scoring. Each AHT episode runs through the snooze or manual-close event after the reply; a returning client starts a new episode." />
                        </span>
                      </div>
                    );
                  })}
                  {!adminVisibleAgents.length && (
                    <div className="admin-agent-empty">
                      <b>No matching agents</b>
                      <span>Try a name, email address, or Intercom ID.</span>
                    </div>
                  )}
                </div>
                <button
                  className="settings-save"
                  disabled={savingAdmin === 'save-agents'}
                  onClick={() =>
                    saveAdmin(
                      'save-agents',
                      { agentIds: enabledDraft, level2AgentIds: level2Draft },
                      'Audit agents and Level 2 rules updated.',
                    )
                  }
                >
                  {savingAdmin === 'save-agents' ? 'Saving…' : `Save ${enabledDraft.length} enabled agents`}
                </button>
              </section>
              <section className="audit-card" hidden={settingsPage !== 'settings-access'}>
                <div className="card-heading">
                  <div>
                    <span>Restricted access</span>
                    <h2>Authorized auditors</h2>
                    <p>One verified @nextventures.io email per line. Faiyaz and Master access remain protected.</p>
                  </div>
                </div>
                <textarea
                  rows={8}
                  value={accessDraft}
                  onChange={(event) => setAccessDraft(event.target.value)}
                  placeholder="name@nextventures.io"
                />
                <button
                  className="settings-save"
                  disabled={savingAdmin === 'save-access'}
                  onClick={() =>
                    saveAdmin('save-access', { emails: accessDraft.split(/[\s,]+/).filter(Boolean) }, 'Conversation Audit access updated.')
                  }
                >
                  {savingAdmin === 'save-access' ? 'Saving…' : 'Save audit access'}
                </button>
              </section>
              <section className="audit-card" hidden={settingsPage !== 'settings-self'}>
                <div className="card-heading">
                  <div>
                    <span>Agent visibility</span>
                    <h2>My Audits access</h2>
                    <p>
                      These users can see only audit results matched to their own Intercom email, open their transcripts, and submit
                      disputes. They cannot run audits or see developer API keys.
                    </p>
                  </div>
                </div>
                <textarea
                  rows={8}
                  value={selfAccessDraft}
                  onChange={(event) => setSelfAccessDraft(event.target.value)}
                  placeholder="agent@nextventures.io"
                />
                <button
                  className="settings-save"
                  disabled={savingAdmin === 'save-self-access'}
                  onClick={() =>
                    saveAdmin('save-self-access', { emails: selfAccessDraft.split(/[\s,]+/).filter(Boolean) }, 'My Audits access updated.')
                  }
                >
                  {savingAdmin === 'save-self-access' ? 'Saving…' : 'Save My Audits access'}
                </button>
              </section>
              <section className="audit-card" hidden={settingsPage !== 'settings-models'}>
                <div className="card-heading">
                  <div>
                    <span>Failover order</span>
                    <h2>Gemini model chain</h2>
                    <p>One stable model ID per line. The next model and key are tried automatically.</p>
                  </div>
                </div>
                <textarea
                  className="mono"
                  rows={8}
                  value={modelsDraft}
                  onChange={(event) => setModelsDraft(event.target.value)}
                  placeholder="gemini-3.5-flash-lite"
                />
                <button
                  className="settings-save"
                  disabled={savingAdmin === 'save-models'}
                  onClick={() =>
                    saveAdmin('save-models', { models: modelsDraft.split(/[\s,]+/).filter(Boolean) }, 'Gemini audit model chain updated.')
                  }
                >
                  {savingAdmin === 'save-models' ? 'Saving…' : 'Save model chain'}
                </button>
              </section>
              <section className="audit-card developer-api-card" hidden={settingsPage !== 'settings-keys'}>
                <div className="card-heading">
                  <div>
                    <span>Controlled testing access</span>
                    <h2>Developer API keys</h2>
                    <p>
                      Create a temporary, revocable key for deployed chatbot and auditor testing. Intercom and Gemini secrets remain inside
                      the app.
                    </p>
                  </div>
                  <span className={`developer-live-state ${developerConnection?.connected ? 'connected' : ''}`}>
                    <i />
                    {developerConnection?.connected ? 'Connected' : 'Scoped access'}
                  </span>
                </div>
                <div className="developer-key-form">
                  <label>
                    Name
                    <input
                      value={developerKeyName}
                      maxLength={80}
                      onChange={(event) => setDeveloperKeyName(event.target.value)}
                      placeholder="Codex testing"
                    />
                  </label>
                  <label>
                    Expires
                    <select value={developerKeyDays} onChange={(event) => setDeveloperKeyDays(event.target.value)}>
                      <option value="1">24 hours</option>
                      <option value="7">7 days</option>
                      <option value="30">30 days</option>
                    </select>
                  </label>
                  <button className="settings-save" disabled={savingAdmin === 'create-external-key'} onClick={createDeveloperKey}>
                    {savingAdmin === 'create-external-key' ? 'Creating and testing…' : 'Generate testing key'}
                  </button>
                </div>
                <div className="developer-scopes">
                  {(data.developerScopes || []).map((scope) => (
                    <span key={scope}>✓ {scope}</span>
                  ))}
                </div>
                {revealedDeveloperKey && (
                  <div className="developer-key-reveal">
                    <div>
                      <span>Copy this key now</span>
                      <b>{developerConnection?.connected ? 'Connection verified' : 'Testing connection…'}</b>
                    </div>
                    <code>{revealedDeveloperKey}</code>
                    <button onClick={() => navigator.clipboard.writeText(revealedDeveloperKey)}>Copy key</button>
                    <small>{developerConnection?.detail || 'The full key is displayed only once.'}</small>
                  </div>
                )}
                <div className="developer-endpoints">
                  <span>Available endpoints</span>
                  <code>POST /api/external/chat-test</code>
                  <code>POST /api/external/audit?action=create-job</code>
                  <code>GET /api/external/audit?action=job&amp;id=…</code>
                  <code>GET /api/external/health</code>
                  <code>GET /api/external/diagnostics</code>
                </div>
                {(data.developerKeys || []).some((item) => item.status !== 'active') && (
                  <div className="developer-key-cleanup">
                    <span>{(data.developerKeys || []).filter((item) => item.status !== 'active').length} revoked or expired keys</span>
                    <button className="danger" disabled={savingAdmin === 'delete-key-all'} onClick={() => deleteDeveloperKeys(null)}>
                      Delete all revoked and expired
                    </button>
                  </div>
                )}
                <div className="developer-key-list">
                  {(data.developerKeys || []).map((item) => (
                    <article key={item.id} className={item.status}>
                      <div>
                        <b>{item.name}</b>
                        <small>
                          {item.prefix}… · expires {formatDate(item.expiresAt)}
                        </small>
                        <small>{item.lastUsedAt ? `Last used ${formatDate(item.lastUsedAt)}` : 'Never used'}</small>
                      </div>
                      <span>{item.status}</span>
                      {item.status === 'active' ? (
                        <button disabled={savingAdmin === `revoke-${item.id}`} onClick={() => revokeDeveloperKey(item.id)}>
                          Revoke
                        </button>
                      ) : (
                        <button className="danger" disabled={savingAdmin === `delete-key-${item.id}`} onClick={() => deleteDeveloperKeys(item.id)}>
                          Delete
                        </button>
                      )}
                    </article>
                  ))}
                  {!(data.developerKeys || []).length && <p className="developer-empty">No developer keys have been generated.</p>}
                </div>
              </section>
              <section className="audit-card thresholds-card editable" hidden={settingsPage !== 'settings-thresholds'}>
                <div className="card-heading">
                  <div>
                    <span>Confirmed scoring targets</span>
                    <h2>Efficiency thresholds</h2>
                    <p>
                      Saved values are snapshotted into every new audit batch. Existing reports keep the targets they were scored against.
                    </p>
                  </div>
                </div>
                <ThresholdGroup
                  title="Level 1 / live support"
                  value={thresholdDraft.standard}
                  onChange={(standard) => setThresholdDraft((current) => ({ ...current, standard }))}
                  note="FRT, ART and AHT all apply. AHT is displayed and edited in minutes."
                />
                <ThresholdGroup
                  title="Level 2 / email support"
                  value={thresholdDraft.level2}
                  onChange={(level2) => setThresholdDraft((current) => ({ ...current, level2 }))}
                  note="AHT currently drives Level 2 timing. FRT and ART remain configurable here for any future policy change."
                />
                <button
                  className="settings-save"
                  disabled={savingAdmin === 'save-thresholds'}
                  onClick={() =>
                    saveAdmin(
                      'save-thresholds',
                      { thresholds: thresholdDraft },
                      'Efficiency thresholds saved. Every new audit will use these values.',
                    )
                  }
                >
                  {savingAdmin === 'save-thresholds' ? 'Saving…' : 'Save efficiency thresholds'}
                </button>
              </section>
            </div>
          )}
        </main>
      </div>
      <ConversationReviewModal
        state={comparison}
        onClose={closeComparison}
        onStep={stepComparison}
        onReaudit={data?.access?.canRun ? reauditFromModal : null}
        stepInfo={comparison?.fromList && comparison.nav ? (() => { const keys = comparison.nav.keys; return { index: keys.indexOf(resultKey(comparison.result)), total: keys.length, label: comparison.nav.label }; })() : null}
        onSubmitDispute={submitAuditDispute}
        onReviewDispute={reviewAuditDispute}
        onEditScore={editAuditScore}
        onEditScorecard={editScorecard}
        onDraftSnippet={draftSnippet}
        canReview={data?.access?.canReviewDisputes}
        canCalibrate={!!data?.access?.canManage}
      />
    </>
  );
}
