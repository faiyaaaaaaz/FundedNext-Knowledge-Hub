import { averageReplyMetric, handlingEventAnchors, liveChatEfficiency, attentionOf, hideTimeLimits } from '../lib/scorecards.mjs';
import { useEffect, useId, useState } from 'react';
import {
  anchorLabel,
  efficiencyShort,
  formatDhaka,
  formatDhakaDate,
  metricStatusInfo,
  outcomeInfo,
  percentOf,
  safeUrl,
  secondsText,
  sourceKindLabel,
  speakerLabel,
  targetText,
  trackLabel,
  valueText,
} from './scorecardFormat.mjs';

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------
function Chip({ tone = 'none', strong = false, title, children }) {
  return (
    <span className={`scm-chip scm-tone-${tone}${strong ? ' scm-strong' : ''}`} title={title}>
      {children}
    </span>
  );
}

// Manager attention: Flags (something outside the scorecard) and Risks (timing that passed but deserves a look).
// Neither ever changes a score.
export function FlagIcon() {
  return (
    <svg className="scm-ico" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false">
      <path d="M3.5 14V2.2M3.5 2.8h8.2l-1.9 3 1.9 3H3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
export function RiskIcon() {
  return (
    <svg className="scm-ico" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false">
      <path d="M8 2.2 14.3 13H1.7L8 2.2Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M8 6.6v3M8 11.4v.1" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
export function AttentionChip({ item }) {
  return (
    <Chip tone={item.type === 'flag' ? 'flag' : 'caution'} title={item.reason}>
      {item.type === 'flag' ? <FlagIcon /> : <RiskIcon />}
      {item.type === 'flag' ? `Flag · ${item.label}` : item.label}
    </Chip>
  );
}
export function resultAttention(result) {
  return result?.scorecard ? attentionOf(reviewMetrics(result)) : [];
}

export function ScorecardRing({ percent, tone = 'good', size = '' }) {
  return (
    <div className={`score-ring scm-ring scm-tone-${tone} ${size}`} style={{ '--score': `${percent}%` }} role="img" aria-label={`Score ${percent} percent`}>
      <span>
        <b>{percent}</b>
        <small>%</small>
      </span>
    </div>
  );
}

// Accessible disclosure row. The Edit button (if any) sits beside the toggle, never inside it.
function Row({ id, level = 1, open, onToggle, name, meta, chip, edit, children }) {
  const panel = `${id}-panel`;
  return (
    <div className={`scm-row scm-level-${level}${open ? ' scm-open' : ''}`}>
      <div className="scm-row-head">
        <button type="button" className="scm-toggle" aria-expanded={open} aria-controls={panel} onClick={onToggle}>
          <span className="scm-chev" aria-hidden="true" />
          <span className="scm-name">{name}</span>
          {meta ? <span className="scm-meta">{meta}</span> : null}
          {chip}
        </button>
        {edit}
      </div>
      <div id={panel} className={`scm-collapse${open ? ' is-open' : ''}`}>
        <div className="scm-collapse-inner">
          <div className="scm-body">{children}</div>
        </div>
      </div>
    </div>
  );
}

function StaticRow({ level = 2, name, meta, chip, note }) {
  return (
    <div className={`scm-row scm-level-${level} scm-static`}>
      <div className="scm-row-head">
        <div className="scm-toggle scm-plain">
          <span className="scm-chev scm-chev-none" aria-hidden="true" />
          <span className="scm-name">{name}</span>
          {meta ? <span className="scm-meta">{meta}</span> : null}
          {chip}
        </div>
      </div>
      {note ? <p className="scm-static-note">{note}</p> : null}
    </div>
  );
}

function EditForm({ name, failed, onCancel, onSave, canCalibrate = false, onDraftSnippet }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [teach, setTeach] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [snippet, setSnippet] = useState({ title: '', body: '', triggerTerms: '' });
  const [draftNote, setDraftNote] = useState('');
  const [draftedFor, setDraftedFor] = useState('');
  const [seconds, setSeconds] = useState(0);
  const next = failed ? 'met' : 'failed';
  const count = reason.trim().length;
  const valid = count >= 10;
  const snippetReady = !teach || snippet.body.replace(/\s+/g, ' ').trim().length >= 20;
  const groupId = useId();
  // The draft takes a while (the AI re-reads the chat), so show what is happening and how long it has been.
  useEffect(() => {
    if (!drafting) { setSeconds(0); return undefined; }
    const timer = setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [drafting]);
  const stale = teach && !drafting && !!snippet.body && draftedFor !== '' && draftedFor !== reason.trim();
  const draft = async () => {
    if (!valid || drafting || typeof onDraftSnippet !== 'function') return;
    setDrafting(true);
    setError('');
    try {
      const response = await onDraftSnippet(next === 'failed', reason.trim());
      setSnippet({ title: response.draft?.title || '', body: response.draft?.body || '', triggerTerms: response.draft?.triggerTerms || '' });
      setDraftNote(response.note || '');
      setDraftedFor(reason.trim());
    } catch (err) {
      setError(err?.message || 'Could not draft the snippet.');
    }
    setDrafting(false);
  };
  return (
    <form
      className="metric-edit-form scm-edit-form scm-edit-v2"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid || busy || drafting || !snippetReady) return;
        setBusy(true);
        setError('');
        try {
          await onSave(next === 'failed', reason.trim(), teach ? snippet : null);
        } catch (err) {
          setError(err?.message || 'Could not save this change.');
          setBusy(false);
        }
      }}
    >
      <div className="scm-edit-head">
        <b>Change the verdict for {name}</b>
        <span className="scm-edit-flip" aria-label={`From ${failed ? 'failed' : 'met'} to ${next}`}>
          <i className={`scm-edit-state ${failed ? 'bad' : 'good'}`}>{failed ? 'Failed' : 'Met'}</i>
          <i className="scm-edit-arrow" aria-hidden="true">→</i>
          <i className={`scm-edit-state ${next === 'failed' ? 'bad' : 'good'} now`}>{next === 'failed' ? 'Failed' : 'Met'}</i>
        </span>
      </div>
      <p className="scm-edit-help">The score is recalculated at once, the dashboards follow, and the AI&apos;s original verdict stays on record.</p>
      <label className="scm-edit-reason" htmlFor={`${groupId}-reason`}>
        <span>Why should it change?</span>
        <textarea id={`${groupId}-reason`} required minLength={10} maxLength={800} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Point to what the agent wrote or left out, and what it should have been." />
        <small className={valid ? 'ok' : ''}>{valid ? 'Good' : `${Math.max(0, 10 - count)} more character${10 - count === 1 ? '' : 's'} needed`} · {count}/800</small>
      </label>
      {canCalibrate ? (
        <section className={`scm-teach${teach ? ' on' : ''}`}>
          <label className={`scm-teach-toggle${valid ? '' : ' locked'}`}>
            <input type="checkbox" checked={teach} disabled={!valid || busy} onChange={(event) => { setTeach(event.target.checked); if (event.target.checked && valid && !snippet.body) draft(); }} />
            <span>
              <b>Teach the AI</b>
              <small>{valid ? 'The AI re-reads this chat and your note, then writes a rule for similar chats. It goes live the moment you save and guides every future audit.' : 'Write why the verdict should change first. The AI builds the rule from your note.'}</small>
            </span>
          </label>
          {teach ? (
            <div className="scm-teach-body">
              {drafting ? (
                <div className="scm-teach-working" role="status" aria-live="polite">
                  <span className="scm-teach-spinner" aria-hidden="true" />
                  <div>
                    <b>{seconds < 6 ? 'Reading the conversation\u2026' : seconds < 14 ? 'Understanding your note against what happened\u2026' : 'Writing a rule that fits similar chats\u2026'}</b>
                    <small>{seconds}s \u00B7 this usually takes 10 to 30 seconds. You can keep editing your note meanwhile.</small>
                  </div>
                </div>
              ) : (
                <div className="scm-teach-bar">
                  <small>{stale ? 'Your note changed since this draft. Redraft so the rule matches it.' : 'The rule is written for any similar chat. Names and ids are removed. You can edit it before saving.'}</small>
                  <button type="button" className={`scm-teach-draft${stale ? ' attention' : ''}`} disabled={!valid} onClick={draft}>{snippet.body ? 'Redraft with AI' : 'Draft with AI'}</button>
                </div>
              )}
              {draftNote ? <p className="scm-teach-note">{draftNote}</p> : null}
              <label>
                <span>Title</span>
                <input type="text" maxLength={90} disabled={drafting} value={snippet.title} onChange={(event) => setSnippet((current) => ({ ...current, title: event.target.value }))} />
              </label>
              <label>
                <span>Rule the AI must follow</span>
                <textarea rows={8} maxLength={1500} disabled={drafting} value={snippet.body} onChange={(event) => setSnippet((current) => ({ ...current, body: event.target.value }))} placeholder="Draft it with AI, or write it yourself: what to conclude, when it applies, and when it does not." />
              </label>
              <label>
                <span>Words that should bring it up</span>
                <input type="text" maxLength={300} disabled={drafting} value={snippet.triggerTerms} onChange={(event) => setSnippet((current) => ({ ...current, triggerTerms: event.target.value }))} />
              </label>
              <small className="scm-teach-guard">The criterion and verdict are saved as fixed fields. When this chat is audited again, your verdict is re-applied even if the AI still disagrees.</small>
            </div>
          ) : null}
        </section>
      ) : null}
      {error ? (
        <p className="metric-edit-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="metric-edit-actions">
        <button type="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={busy || !valid || !snippetReady}>
          {busy ? 'Saving…' : teach ? 'Save change and snippet' : 'Save change'}
        </button>
      </div>
    </form>
  );
}

function JumpButton({ target, label, onJump, canJump }) {
  if (!onJump) return null;
  if (canJump && !canJump(target)) return null;
  return (
    <button type="button" className="deduction-evidence-link scm-jump" onClick={() => onJump(target)}>
      {label || 'View evidence in conversation'}
      <i aria-hidden="true">↓</i>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Findings (AI comment, sources, evidence)
// ---------------------------------------------------------------------------
function Sources({ sources }) {
  if (!sources?.length) return null;
  return (
    <div className="scm-sources" aria-label="Policy sources">
      <span className="scm-label">{sources.length === 1 ? 'Policy source' : 'Policy sources'}</span>
      <ul>
        {sources.map((source, index) => {
          const href = safeUrl(source.url);
          const kind = sourceKindLabel(source.kind);
          const posted = /notice/i.test(String(source.kind || '')) ? formatDhakaDate(source.postedAt) : '';
          return (
            <li key={`${source.number ?? index}-${index}`}>
              <Chip tone="none">{kind}</Chip>
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {source.title || kind}
                  <i aria-hidden="true"> ↗</i>
                  <span className="scm-sr"> (opens in a new tab)</span>
                </a>
              ) : (
                <span className="scm-source-title">{source.title || kind}</span>
              )}
              {posted ? <small>Posted {posted}</small> : null}
              {!href ? <small>No link was saved for this source</small> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Evidence({ items, turns, agentId, onJump, canJump }) {
  if (!items?.length) return null;
  return (
    <div className="scm-evidence">
      <span className="scm-label">Evidence</span>
      <ul>
        {items.map((item, index) => {
          const target = { type: 'evidence', evidence: item };
          const normalize = value => String(value || '').normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s+/g,' ').trim().toLowerCase();
          const quote = normalize(item.quote);
          const replies = item.verified && !item.absence && item.speaker === 'agent' && quote && agentId
            ? turns.filter(t => t.id && t.kind === 'agent' && String(t.authorId) === String(agentId) && ['comment','message','source','ticket_description'].includes(t.partType)) : [];
          const cited = replies.find(t => Number(t.at) === Number(item.at) && normalize(t.body).includes(quote));
          const matches = cited ? replies.filter(t => normalize(t.body) === normalize(cited.body)).sort((a,b) => a.at-b.at) : [];
          const when = formatDhaka(item.at);
          const quoted = item.verified && !item.absence && item.quote;
          // For something that is missing, show what the agent actually wrote in that reply instead of the same sentence on every row.
          const written = item.absence ? (turns || []).find((t) => t.kind === 'agent' && !t.internalNote && Number(t.at) === Number(item.at) && String(t.body || '').trim()) : null;
          const writtenText = written ? String(written.body).replace(/\s+/g, ' ').trim() : '';
          return (
            <li key={`${item.ref ?? index}-${index}`}>
              {quoted ? (
                <blockquote className="scm-quote">&ldquo;{item.quote}&rdquo;</blockquote>
              ) : item.absence ? (
                <div className="scm-absence">
                  <b>{index === 0 ? 'Required wording missing from this reply' : 'Also missing from this reply'}</b>
                  {writtenText ? <blockquote className="scm-quote muted">&ldquo;{writtenText.length > 240 ? `${writtenText.slice(0, 240)}\u2026` : writtenText}&rdquo;</blockquote> : <span>The reply did not include what the scorecard requires.</span>}
                </div>
              ) : (
                <p className="scm-unverified">
                  <b>Quote not verified.</b> The AI cited this message but its exact words were not confirmed{item.quote ? `: ${item.quote}` : '.'}
                </p>
              )}
              <div className="scm-evidence-meta">
                <span>{speakerLabel(item.speaker)}</span>
                {when ? <time>{when}</time> : null}
                {matches.length > 1 ? matches.map((t,i) => <JumpButton key={t.id} target={{type:'anchor',anchor:{eventId:t.id}}} label={`View ${i === 0 ? 'original' : 'repeat '+i} · ${formatDhaka(t.at)}`} onJump={onJump} canJump={canJump} />) : <JumpButton target={target} onJump={onJump} canJump={canJump} />}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Finding({ finding, metrics, turns, agentId, onJump, canJump }) {
  const text = String(finding.what || '');
  const times = new Set((finding.evidence || []).map(e => Number(e.at)).filter(Boolean));
  const mentioned = handlingEventAnchors(metrics || {}, 0).filter(a =>
    (a.partType === 'snoozed' ? /snooz/i : /clos(?:e|ing|ure)/i).test(text));
  const linked = mentioned.filter(a => times.has(Number(a.at)) || (metrics?.ahtCycles || []).some(c =>
    String(c.endEventId) === String(a.eventId) && times.has(Number(c.replyAt))));
  const events = linked.length ? linked : mentioned.length === 1 ? mentioned : [];

  return (
    <div className="scm-finding">
      <div className="scm-block">
        <h5>What went wrong</h5>
        <p>{finding.what}</p>
      </div>
      {finding.why ? (
        <div className="scm-block">
          <h5>Why this matters</h5>
          <p>{finding.why}</p>
        </div>
      ) : null}
      {finding.recommendation ? (
        <div className="scm-block">
          <h5>Recommendation</h5>
          <p>{finding.recommendation}</p>
        </div>
      ) : null}
      <Sources sources={finding.sources} />
      {finding.clientContext ? (
        <div className="scm-block">
          <h5>Client context</h5>
          <p>{finding.clientContext}</p>
        </div>
      ) : null}
      {events.map(anchor => <JumpButton key={anchor.eventId || anchor.at} target={{ type: 'anchor', anchor }} label={anchor.label} onJump={onJump} canJump={canJump} />)}
      <Evidence turns={turns} agentId={agentId} items={finding.evidence} onJump={onJump} canJump={canJump} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Efficiency Metrics
// ---------------------------------------------------------------------------
function reviewMetrics(result) {
  const sc = result.scorecard;
  if (sc?.track !== 'live_chat' || !result.metrics || !sc.efficiency) return sc;
  const metrics = sc.efficiency.metrics.map(metric => {
    if (metric.key === 'art' && (result.metrics.responseTimes?.length || result.metrics.responseCycles?.some(c => Number.isFinite(c.seconds)))) {
      return averageReplyMetric(result.metrics, metric.target ?? 90);
    }
    if (metric.key === 'aht') {
      if (!result.metrics.ahtCycles?.length) return metric;
      return liveChatEfficiency(result.metrics, { ahtResponseSeconds: metric.target ?? 720, ahtWrapSeconds: metric.targetWrap ?? 360, frtSeconds: 30, artSeconds: 90 })[2];
    }
    return metric;
  });
  return { ...sc, efficiency: { ...sc.efficiency, metrics } };
}

function HandlingBreakdown({ metric, result, turns, onJump, canJump }) {
  const saved = result.metrics;
  const cycles = saved.ahtCycles;
  const status = metricStatusInfo(metric.status);
  const total = saved.ahtTotalSeconds ?? (cycles.every(c => Number.isFinite(c.seconds) && !c.incomplete) ? cycles.reduce((sum,c) => sum+c.seconds,0) : null);
  const clock = at => at ? new Date(at*1000).toLocaleTimeString('en-GB', {timeZone:'Asia/Dhaka',hour12:false}) : 'Time unavailable';
  const limit = (seconds, target) => seconds == null ? 'Unmeasured' : seconds > target ? 'Flagged as too long' : 'Acceptable';
  const jump = (anchor,label) => <JumpButton target={{type:'anchor',anchor}} label={label} onJump={onJump} canJump={canJump} />;
  const cluster = result.scorecard.clusters?.find(c => c.key === 'efficiency');
  const lateReply = c => !c.incomplete && c.responseSeconds > metric.target;
  const lateEnd = c => !c.incomplete && /^(snoozed?|closed?)$/i.test(c.endType) && c.wrapUpSeconds > metric.targetWrap;
  const actor = c => c.endEventId ? turns.find(t => String(t.id) === String(c.endEventId))?.kind : null;
  const wraps = cycles.filter(lateEnd);
  const misses = cycles.filter(c => lateEnd(c) || lateReply(c)).length;
  const replies = cycles.filter(lateReply).length;
  const automated = wraps.filter(c => actor(c) === 'bot').length;
  return <section className="scm-metric scm-handling"><header><b>AHT · Average Handling Time</b><Chip tone={status.tone}>{status.label}</Chip></header>
    <dl className="scm-aht-stats"><div><dt>Total handling time</dt><dd>{total == null ? 'Unavailable' : secondsText(total)}</dd></div><div><dt>Average per period</dt><dd>{metric.value == null ? 'Unavailable' : secondsText(metric.value)}</dd></div><div><dt>Periods over a time limit</dt><dd data-late={misses > 0}>{misses} / {cycles.length}</dd></div></dl>
    {misses > 0 && <p><strong>Why it breached. </strong>{replies ? `The client waited too long for the final reply in ${replies} period(s). ` : ''}{wraps.length ? `The conversation stayed open too long after the final reply in ${wraps.length} period(s). ` : ''}{automated > 0 && `Intercom recorded a bot as the actor for ${automated} of those late events. `}{!replies && wraps.length > 0 && 'The final replies themselves were timely.'}</p>}
    {wraps.length > 0 && <p><strong>Suggested improvement. </strong>{automated > 0 ? 'Check the workflow trigger and execution timestamps. If the timer routinely fires late, allow a small buffer so the action completes by the deadline.' : 'Use the final reply timestamp to plan the snooze or close. Check who performed the action before assigning coaching.'}</p>}
    {replies > 0 && <p><strong>Reply coaching. </strong>Review the messages between the start and final reply. Look for avoidable waiting and distinguish it from time spent actively helping the customer.</p>}
    <h5>How the average was calculated</h5>
    <p>{total != null && metric.value != null ? `${secondsText(total)} of handling time ÷ ${cycles.length} handling period${cycles.length === 1 ? '' : 's'} = ${secondsText(metric.value)} per period, rounded to the nearest second.` : 'A complete average requires a recorded end for every handling period.'} Time between periods is excluded.</p>
    <h5>What determines the score</h5>
    <p>Each period has two checks: how long the client waited for the final reply, and how long the conversation stayed open after that reply before it was snoozed or closed (including by a workflow). Either check can be flagged even when the average is low.</p>
    {cluster && <p><b>Recorded Efficiency Metrics points: {cluster.earned} / {cluster.max}.</b> A timing breach costs this category once. {result.scorecard.efficiency?.editedByAuditor ? 'A reviewer edited this category.' : ''}</p>}
    {cycles.map((c,i) => {
      const returned = c.basis === 'client_return', assigned = c.basis === 'assignment';
      const start = returned ? 'Customer returned' : assigned ? 'Assigned to agent' : c.basis === 'resumed_after_previous_reply' ? 'Work resumed after previous handling' : 'Recorded handling start';
      const snooze = /^snooz/i.test(c.endType), close = /^close/i.test(c.endType);
      const end = snooze ? 'Snoozed' : close ? 'Closed' : c.incomplete ? 'End missing' : 'Transferred';
      const first = (saved.responseCycles || []).find(r => r.replyAt >= c.startAt && r.replyAt < c.replyAt && r.clientAt >= c.startAt);
      const exceeded = lateReply(c) || lateEnd(c);
      return <details className="scm-period" key={c.replyId || i} open={exceeded || undefined}><summary>Period {i+1} · {c.incomplete ? 'Incomplete' : secondsText(c.seconds)} <strong>{exceeded ? 'Exceeded limit' : c.incomplete ? 'Unmeasured' : 'Within limits'}</strong></summary>
        <ol><li><b>{clock(c.startAt)} · {start}</b> {returned || assigned ? jump({at:c.startAt,exactKind:returned ? 'client' : 'assignment',eventId:assigned && saved.assignmentAt === c.startAt ? saved.assignmentEventId : undefined},returned ? 'View customer message' : 'View assignment') : /^https:\/\/app\.intercom\.com\//.test(c.previousConversationLink || '') ? <a href={c.previousConversationLink} target="_blank" rel="noreferrer">Open preceding conversation ↗</a> : null}</li>
        {first && <li><b>{clock(first.replyAt)} · Earlier agent reply</b> The agent replied during this period. {jump({eventId:first.replyId,at:first.replyAt,exactKind:'agent'},'View earlier reply')}</li>}
        <li><b>{clock(c.replyAt)} · Last agent reply</b> {secondsText(c.responseSeconds)} since the start. {limit(c.responseSeconds,metric.target)}. {jump({eventId:c.replyId,at:c.replyAt,exactKind:'agent'},'View last agent reply')}</li>
        <li><b>{c.incomplete ? '' : clock(c.endAt)+' · '}{end}{actor(c) === 'bot' ? ' by bot' : ''}</b> {snooze || close ? `${secondsText(c.wrapUpSeconds)} after the final reply. ${limit(c.wrapUpSeconds,metric.targetWrap)}.` : ''} {c.endEventId && jump({eventId:c.endEventId,at:c.endAt,partType:snooze?'snoozed':close?'close':undefined},snooze?'View snooze event':close?'View close event':'View transfer')}</li></ol>
      </details>;
    })}
    {(metric.faults || []).map((fault,i)=><p key={i}>{fault.label}</p>)}
    <small>All event times are in Dhaka.</small></section>;
}

// Agents read these pages, so AHT text never states the allowed time. Older saved results still hold
// the original wording; this rewrites it on display without touching the stored verdict.
const AHT_NEUTRAL_DETAIL = 'Measured from Intercom events: how long the client waited for an answer after each query, after any holding reply, and how long the conversation stayed open after the final reply. Time spent waiting for the customer is excluded, and automatic workflow closes are not penalised.';

export function EfficiencyMetric({ metric, result, turns, onJump, canJump }) {
  if (metric.rule === 'query-windows-v2' || metric.rule === 'query-windows-v1') {
    const checks = metric.checks || [];
    const flagged = checks.filter(c => c.limit != null && c.seconds != null && c.seconds > c.limit);
    const other = checks.filter(c => !flagged.includes(c));
    const reasons = (metric.reasons || []).map(hideTimeLimits);
    const saved = result.metrics || {};
    // Every reason is a flag: the tile counts them all, not only the timed windows.
    const flagCount = Math.max(flagged.length, reasons.length);
    const reminders = [...(saved.investigationOnDelays || [])].filter(item => item.requestId || item.warningId);
    const card = (c,i) => {
      const late = c.limit != null && c.seconds != null && c.seconds > c.limit;
      return <div className={`scm-timing-check${late ? ' flagged' : ''}`} key={i}><div><strong>{c.outcome}</strong><span>{c.seconds == null ? 'Timing unavailable' : `${/snooze or close/.test(c.outcome) ? 'Stayed open' : 'Client waited'} ${secondsText(c.seconds)}`} · {c.limit == null ? 'Automatic workflow' : c.seconds == null ? 'Needs review' : late ? 'Flagged as too long' : 'Acceptable'}</span></div><span className="scm-timing-links">{[[c.startId,c.startAt,'View start'],[c.endId,c.endAt,'View event']].filter(([id,at])=>id || at).map(([eventId,at,label])=><JumpButton key={label} target={{type:'anchor',anchor:{eventId,at}}} label={label} onJump={onJump} canJump={canJump}/>)}</span></div>;
    };
    return <section className="scm-metric scm-timing"><header><b>AHT · Average Handling Time</b><Chip tone={metricStatusInfo(metric.status).tone}>{metricStatusInfo(metric.status).label}</Chip></header>
      <div className="scm-timing-summary"><div><small>TOTAL HANDLING</small><strong>{secondsText(result.metrics?.ahtTotalSeconds)}</strong></div><div><small>AVERAGE PER PERIOD</small><strong>{secondsText(metric.value)}</strong></div><div><small>FLAGGED CHECKS</small><strong>{flagCount}</strong></div></div>
      {reasons.length > 0 && <div className="scm-why"><b>Why this was flagged</b><ul>{reasons.map(r => <li key={r}>{r}</li>)}</ul>{reminders.length > 0 && <span className="scm-timing-links">{reminders.flatMap((item, i) => [[item.requestId, item.requestAt, 'View agent message'], [item.warningId, item.warningAt, 'View automatic reminder']].filter(([id, at]) => id || at).map(([eventId, at, label]) => <JumpButton key={`${i}-${label}`} target={{ type: 'anchor', anchor: { eventId, at } }} label={label} onJump={onJump} canJump={canJump} />))}</span>}</div>}
      <p className="scm-detail">{AHT_NEUTRAL_DETAIL}</p>
      {flagged.length > 0 && <div><b>Flagged waits</b>{flagged.map(card)}</div>}
      <details><summary>View all other checks ({other.length})</summary>{other.map(card)}</details></section>;
  }
  if (metric.key === 'aht' && result?.scorecard?.track === 'live_chat' && result.metrics?.ahtCycles?.length) return <HandlingBreakdown {...{metric,result,turns,onJump,canJump}} />;
  const status = metricStatusInfo(metric.status);
  const isAht = metric.key === 'aht';
  const target = isAht ? '' : targetText(metric);
  const anchors = Array.isArray(metric.anchors) ? metric.anchors : [];
  const reasons = (Array.isArray(metric.reasons) ? metric.reasons : []).map((r) => (isAht ? hideTimeLimits(r) : r));
  const faults = (Array.isArray(metric.faults) ? metric.faults : []).filter((fault) => !reasons.includes(fault.label)).map((fault) => (isAht ? { ...fault, label: hideTimeLimits(fault.label) } : fault));
  const hasValue = metric.value !== null && metric.value !== undefined;
  return (
    <section className="scm-metric">
      <header>
        <b>
          {efficiencyShort(metric.key)}
          <span> {metric.label}</span>
        </b>
        <Chip tone={status.tone}>{status.label}</Chip>
      </header>
      <p className="scm-measure">
        <span>
          <small>Measured</small>
          <b>{valueText(metric)}</b>
        </span>
        {target ? (
          <span>
            <small>Target</small>
            <b>{target}</b>
          </span>
        ) : null}
      </p>
      {metric.detail ? <p className="scm-detail">{metric.status === 'unavailable' && !hasValue ? <b>Why: </b> : null}{isAht ? hideTimeLimits(metric.detail).replace(/\s*against an? [\dhms ]+ target\.?/i, '.') : metric.detail}</p> : null}
      {reasons.length || faults.length ? (
        <ul className="scm-reasons">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
          {faults.map((fault, index) => (
            <li key={`${fault.type}-${index}`}>
              {fault.label}
              {fault.at ? <small> · {formatDhaka(fault.at)}</small> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {anchors.length ? (
        <div className="scm-jumps">
          {anchors.map((anchor, index) => (
            <JumpButton key={`${anchor.id || anchor.eventId}-${index}`} target={{ type: 'anchor', anchor }} label={anchorLabel(anchor, anchors.length > 1)} onJump={onJump} canJump={canJump} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Main verdict
// ---------------------------------------------------------------------------
// props:
//   result      saved result row (needs result.scorecard)
//   canReview   show the yellow Edit buttons
//   onEdit      (key, failed, reason) => Promise, throws on failure
//   onJump      ({type:'evidence', evidence} | {type:'anchor', anchor}) => void  (scrolls to and highlights the message)
//   canJump     same argument => boolean (hides the button when no message can be matched)
export default function ScorecardVerdict({ result, turns = [], canReview = false, canCalibrate = false, onEdit, onDraftSnippet, onJump, canJump }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const sc = reviewMetrics(result);
  const [open, setOpen] = useState({});
  const [editKey, setEditKey] = useState(null);
  const editCount = sc?.edits?.length || 0;
  useEffect(() => {
    setOpen({});
    setEditKey(null);
  }, [result?.id]);
  useEffect(() => {
    setEditKey(null);
  }, [editCount]);
  if (!sc) return null;

  const toggle = (id) => setOpen((current) => ({ ...current, [id]: !current[id] }));
  const outcome = outcomeInfo(sc);
  const percent = percentOf(sc);
  const edits = Array.isArray(sc.edits) ? sc.edits : [];
  const lastEdit = (key) => [...edits].reverse().find((entry) => entry.key === key);
  const criticalItems = sc.critical?.items || [];
  const criticalFailed = criticalItems.filter((item) => item.failed).length;
  const clusters = sc.clusters || [];
  const efficiencyCluster = clusters.find((cluster) => cluster.key === 'efficiency');
  const efficiency = sc.efficiency;
  const summary = sc.summary || {};
  const reasons = sc.manualReviewReasons || [];
  const attention = attentionOf(sc);
  const unverified = sc.unverifiedFindings || [];
  const manualChecks = sc.manualChecks || [];
  const rid = (key) => `scm-${uid}-${key}`;
  const editable = canReview && typeof onEdit === 'function';

  const editButton = (key, name, rowId) =>
    editable ? (
      <button
        type="button"
        className="metric-edit-button scm-edit"
        aria-expanded={editKey === key}
        aria-label={`Edit ${name} verdict`}
        onClick={() => {
          setEditKey(editKey === key ? null : key);
          setOpen((current) => ({ ...current, [rowId]: true }));
        }}
      >
        Edit
      </button>
    ) : null;

  const editPanel = (key, name, failed) =>
    editable && editKey === key ? <EditForm name={name} failed={failed} canCalibrate={canCalibrate && typeof onDraftSnippet === 'function'} onDraftSnippet={(nextFailed, reason) => onDraftSnippet(key, nextFailed, reason)} onCancel={() => setEditKey(null)} onSave={(nextFailed, reason, snippet) => onEdit(key, nextFailed, reason, snippet)} /> : null;

  const auditorNote = (key) => {
    const entry = lastEdit(key);
    if (!entry) return null;
    return (
      <p className="scm-auditor-note">
        <b>Auditor change:</b> {entry.from === 'failed' ? 'Failed' : 'Met'} to {entry.to === 'failed' ? 'failed' : 'met'}
        {entry.by ? ` by ${entry.by}` : ''}. {entry.reason}
      </p>
    );
  };

  const causeRow = (cause, parentId) => {
    const id = rid(`${parentId}-${cause.key}`);
    if (cause.marked && (cause.findings || []).length) {
      return (
        <Row key={cause.key} id={id} level={3} open={!!open[id]} onToggle={() => toggle(id)} name={cause.label} chip={<Chip tone="risk">Marked</Chip>}>
          {cause.findings.map((finding, index) => (
            <Finding key={index} finding={finding} turns={turns} agentId={result.agentId} metrics={result.metrics} onJump={onJump} canJump={canJump} />
          ))}
        </Row>
      );
    }
    if (cause.verify === 'manual' && !cause.marked)
      return <StaticRow key={cause.key} level={3} name={cause.label} chip={<Chip tone="watch" title="Needs internal records that a transcript cannot show">Not assessed</Chip>} />;
    return <StaticRow key={cause.key} level={3} name={cause.label} chip={<Chip tone={cause.marked ? 'risk' : 'good'}>{cause.marked ? 'Marked' : 'Clear'}</Chip>} />;
  };

  return (
    <div className="scm-root" data-outcome={outcome.key}>
      <section className="scm-hero">
        <ScorecardRing percent={percent} tone={outcome.tone} size="scm-ring-lg" />
        <div className="scm-hero-copy">
          <div className="scm-chips">
            <Chip tone={outcome.tone} strong={outcome.strong}>
              {outcome.label}
            </Chip>
            <Chip tone="none">{trackLabel(sc)}</Chip>
            {sc.manualReview ? <Chip tone="watch">Manual review</Chip> : null}
            {attention.map((item) => <AttentionChip key={item.key} item={item} />)}
          </div>
          <h3 className="scm-points">
            {sc.totalPoints ?? 0} <span>/ {sc.maxPoints ?? 100} points</span>
          </h3>
          <small>
            {sc.critical?.failed ? 'A Critical check failed, so the score is 0%.' : `Pass mark ${Math.round((sc.passMark ?? 0.9) * 100)}%`}
            {sc.ticket?.id ? ` · Ticket ${sc.ticket.id}${sc.ticket.state ? ` (${sc.ticket.state})` : ''}` : ''}
          </small>
        </div>
      </section>

      {sc.efficiency?.metrics?.some(m => result.scorecard.efficiency.metrics.find(old => old.key === m.key)?.status !== m.status) && (
        <p className="scm-detail">Timing below uses the current rules. The recorded points above were awarded under the earlier rules.</p>
      )}
      {summary.headline ? (
        <section className="scm-summary">
          <span className="scm-label">AI verdict</span>
          <p>{summary.headline}</p>
        </section>
      ) : null}

      {sc.manualReview ? (
        <section className="scm-notice" role="note">
          <b>Needs a human look</b>
          {reasons.length ? (
            <ul>
              {reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}

      {attention.length ? (
        <section className="scm-attention" aria-label="For managers">
          <span className="scm-label">For managers · no marks deducted</span>
          <ul>
            {attention.map((item) => (
              <li key={item.key} className={`scm-att scm-att-${item.type}`}>
                <span className="scm-att-ico">{item.type === 'flag' ? <FlagIcon /> : <RiskIcon />}</span>
                <div>
                  <b>{item.type === 'flag' ? 'Flag' : 'Risk'} · {item.label}</b>
                  <p>{item.reason}</p>
                  {item.evidence?.length ? <Evidence items={item.evidence} turns={turns} agentId={result.agentId} onJump={onJump} canJump={canJump} /> : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {(summary.strengths || []).length ? (
        <section className="scm-list-block">
          <span className="scm-label">Strengths</span>
          <ul>
            {summary.strengths.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="scm-metrics" role="list" aria-label="Scorecard metrics">
        {criticalItems.length ? (
          <div role="listitem">
            <Row
              id={rid('critical')}
              level={1}
              open={!!open[rid('critical')]}
              onToggle={() => toggle(rid('critical'))}
              name="Critical checks"
              meta={criticalFailed ? `${criticalFailed} of ${criticalItems.length} failed` : `None of ${criticalItems.length} failed`}
              chip={<Chip tone={criticalFailed ? 'risk' : 'good'}>{criticalFailed ? 'Failed' : 'Met'}</Chip>}
            >
              {criticalItems.map((item) => {
                const id = rid(`c-${item.key}`);
                const marked = (item.rootCauses || []).filter((cause) => cause.marked).length;
                return (
                  <Row
                    key={item.key}
                    id={id}
                    level={2}
                    open={!!open[id]}
                    onToggle={() => toggle(id)}
                    name={item.name}
                    meta={item.failed ? 'Failed' : 'Met'}
                    chip={<Chip tone={item.failed ? 'risk' : 'good'}>{marked ? `${marked} marked` : item.failed ? 'Edited' : 'None marked'}</Chip>}
                    edit={editButton(item.key, item.name, id)}
                  >
                    {editPanel(item.key, item.name, !!item.failed)}
                    {auditorNote(item.key)}
                    <div className="scm-causes">{(item.rootCauses || []).map((cause) => causeRow(cause, `c-${item.key}`))}</div>
                  </Row>
                );
              })}
            </Row>
          </div>
        ) : null}

        {clusters.map((cluster) => {
          const id = rid(`m-${cluster.key}`);
          if (cluster.deterministic && efficiency) {
            const status = metricStatusInfo(efficiency.status);
            return (
              <div role="listitem" key={cluster.key}>
                <Row
                  id={id}
                  level={1}
                  open={!!open[id]}
                  onToggle={() => toggle(id)}
                  name="Efficiency Metrics"
                  meta={`${cluster.earned} / ${cluster.max}`}
                  chip={<Chip tone={status.tone}>{status.label}</Chip>}
                  edit={editButton(cluster.key, 'Efficiency Metrics', id)}
                >
                  {editPanel(cluster.key, 'Efficiency Metrics', !!cluster.failed)}
                  {auditorNote(cluster.key)}
                  <p className="scm-note">Measured by the system from Intercom events, not judged by the AI.</p>
                  {(efficiency.metrics || []).map((metric) => (
                    <EfficiencyMetric turns={turns} result={result} key={metric.key} metric={metric} onJump={onJump} canJump={canJump} />
                  ))}
                </Row>
              </div>
            );
          }
          const anyMarked = (cluster.rootCauses || []).some((cause) => cause.marked);
          return (
            <div role="listitem" key={cluster.key}>
              <Row
                id={id}
                level={1}
                open={!!open[id]}
                onToggle={() => toggle(id)}
                name={cluster.name}
                meta={`${cluster.earned} / ${cluster.max}`}
                chip={<Chip tone={cluster.failed ? 'risk' : 'good'}>{cluster.failed ? 'Failed' : 'Met'}</Chip>}
                edit={editButton(cluster.key, cluster.name, id)}
              >
                {editPanel(cluster.key, cluster.name, !!cluster.failed)}
                {auditorNote(cluster.key)}
                {cluster.failed && !anyMarked && !lastEdit(cluster.key) ? <p className="scm-note">Marked failed without a root cause on record.</p> : null}
                <div className="scm-causes">{(cluster.rootCauses || []).map((cause) => causeRow(cause, `m-${cluster.key}`))}</div>
              </Row>
            </div>
          );
        })}

        {!efficiencyCluster && efficiency ? (
          <div role="listitem">
            {(() => {
              const id = rid('efficiency');
              const status = metricStatusInfo(efficiency.status);
              const pts = efficiency.points;
              return (
                <Row
                  id={id}
                  level={1}
                  open={!!open[id]}
                  onToggle={() => toggle(id)}
                  name="Efficiency Metrics"
                  meta={pts && pts.max ? `${pts.earned} / ${pts.max}` : 'Not scored'}
                  chip={<Chip tone={status.tone}>{status.label}</Chip>}
                >
                  <p className="scm-note">Measured by the system. This track does not give Efficiency Metrics points of their own.</p>
                  {(efficiency.metrics || []).map((metric) => (
                    <EfficiencyMetric turns={turns} result={result} key={metric.key} metric={metric} onJump={onJump} canJump={canJump} />
                  ))}
                </Row>
              );
            })()}
          </div>
        ) : null}
      </div>

      {(summary.coaching || []).length ? (
        <div className="scm-metrics scm-secondary">
          <Row id={rid('coaching')} level={1} open={!!open[rid('coaching')]} onToggle={() => toggle(rid('coaching'))} name="Coaching" meta={`${summary.coaching.length} suggestion${summary.coaching.length === 1 ? '' : 's'}`}>
            <ul className="scm-plain-list">
              {summary.coaching.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </Row>
        </div>
      ) : null}

      {unverified.length || manualChecks.length ? (
        <div className="scm-metrics scm-secondary">
          <Row
            id={rid('unscored')}
            level={1}
            open={!!open[rid('unscored')]}
            onToggle={() => toggle(rid('unscored'))}
            name="Not scored"
            meta={`${unverified.length + manualChecks.length} item${unverified.length + manualChecks.length === 1 ? '' : 's'}`}
            chip={<Chip tone="watch">Needs a human look</Chip>}
          >
            <p className="scm-note">Nothing here changed the score. These are things the AI raised that could not be confirmed from the transcript or sources.</p>
            {unverified.length ? (
              <div className="scm-unscored">
                <span className="scm-label">Not verified</span>
                <ul>
                  {unverified.map((item, index) => (
                    <li key={index}>
                      <b>{item.rootCauseLabel || item.clusterName || item.cluster || 'Possible finding'}</b>
                      <p>{item.reason}</p>
                      {item.what ? (
                        <p className="scm-claimed">
                          <small>The AI claimed</small>
                          {item.what}
                        </p>
                      ) : null}
                      {item.evidence?.length ? <Evidence items={item.evidence} turns={turns} agentId={result.agentId} onJump={onJump} canJump={canJump} /> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {manualChecks.length ? (
              <div className="scm-unscored">
                <span className="scm-label">Needs internal records</span>
                <ul>
                  {manualChecks.map((item, index) => (
                    <li key={index}>
                      <b>{item.rootCauseLabel || item.clusterName || item.cluster}</b>
                      <p>{item.reason}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Row>
        </div>
      ) : null}

      {edits.length ? (
        <section className="scm-edits">
          <span className="scm-label">Auditor edit history</span>
          <ul>
            {edits.map((entry, index) => (
              <li key={`${entry.key}-${index}`}>
                <b>{entry.name || entry.key}</b>
                <span>
                  {entry.from === 'failed' ? 'Failed' : 'Met'} to {entry.to === 'failed' ? 'failed' : 'met'}
                  {entry.by ? ` by ${entry.by}` : ''}
                  {entry.at && formatDhaka(Date.parse(entry.at) / 1000) ? ` · ${formatDhaka(Date.parse(entry.at) / 1000)}` : ''}
                </span>
                <p>{entry.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Result list card (scorecard variant). The caller supplies the conversation line
// (link, copy button, dispute badge) so it matches the legacy card exactly.
// ---------------------------------------------------------------------------
export function ResultFacts({ result, request }) {
  const [count, setCount] = useState(null);
  const [state, setState] = useState('');
  async function loadCount() {
    setState('Loading…');
    try {
      const data = await request('conversation-view', { conversationId: result.conversationId, resultId: result.id });
      if (!Array.isArray(data.conversation?.turns)) throw Error();
      setCount(data.conversation.turns.filter(t => String(t.authorId) === String(result.agentId) && t.kind === 'agent' && ['source','comment','message','ticket_description'].includes(t.partType) && String(t.body || '').trim()).length);
      setState('');
    } catch { setState('Retry count'); }
  }
  return <dl className="result-facts">
    <div><dt>Conversation date</dt><dd>{formatDhakaDate(result.conversationDate) || 'Unavailable'}</dd></div>
    <div><dt>Audit date</dt><dd>{formatDhakaDate(result.createdAt || result.scorecard?.auditedAt) || 'Unavailable'}</dd></div>
    <div><dt>Agent messages</dt><dd>{result.metrics?.agentMessageCount ?? count ?? (request ? <button type="button" disabled={state === 'Loading…'} onClick={loadCount}>{state || 'Load count'}</button> : 'Not recorded')}</dd></div>
  </dl>;
}

// Why a conversation lost marks, in plain words: one row per failed Critical check or scored metric.
export function failureReasons(sc) {
  const rows = [];
  const clip = (value, max = 220) => { const text = String(value || '').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max - 1)}…` : text; };
  for (const item of sc.critical?.items || []) {
    if (!item.failed) continue;
    const causes = (item.rootCauses || []).filter((cause) => cause.marked);
    const finding = causes.flatMap((cause) => cause.findings || [])[0];
    rows.push({ key: `c-${item.key}`, name: item.name, points: 'Score 0%', critical: true, reason: clip(finding?.what) || causes.map((cause) => cause.label).join(', ') || 'Overturned by an auditor edit.' });
  }
  for (const cluster of sc.clusters || []) {
    if (!cluster.failed) continue;
    let reason = '';
    if (cluster.deterministic) {
      const slips = (sc.efficiency?.metrics || []).filter((metric) => metric.status === 'breach' && metric.key !== 'resolution');
      reason = slips.map((metric) => {
        const hasValue = metric.value !== null && metric.value !== undefined;
        const target = targetText(metric);
        const detail = metric.key === 'aht' && metric.reasons?.length ? clip(metric.reasons[0], 120) : '';
        return `${efficiencyShort(metric.key)} ${hasValue ? secondsText(metric.value) : 'not met'}${target ? ` against a ${target} target` : ''}${detail ? ` · ${detail}` : ''}`;
      }).join(' · ') || 'A timing target was missed.';
    } else {
      const causes = (cluster.rootCauses || []).filter((cause) => cause.marked);
      const finding = causes.flatMap((cause) => cause.findings || [])[0];
      reason = clip(finding?.what) || causes.map((cause) => cause.label).join(', ') || 'Overturned by an auditor edit.';
    }
    rows.push({ key: cluster.key, name: cluster.name, points: sc.critical?.failed ? '' : `−${Math.max(0, (cluster.max || 0) - (cluster.earned || 0))} pts`, critical: false, reason });
  }
  return rows;
}

export function ScorecardResultCard({ result, onCompare, conversationLine, request }) {
  const sc = reviewMetrics(result);
  const outcome = outcomeInfo(sc);
  const reasons = failureReasons(sc);
  const metrics = (sc.efficiency?.metrics || []).filter((metric) => ['frt', 'art', 'aht', 'sla'].includes(metric.key));
  const attention = attentionOf(sc);
  const shown = attention.slice(0, 3);
  const manual = sc.manualReview ? (sc.manualReviewReasons || []).filter(Boolean).slice(0, 2) : [];
  return (
    <article className={`audit-result-card scm-card scm-c3 scm-outcome-${outcome.key}`}>
      <header className="scm-c3-head">
        <div className="scm-c3-conversation">{conversationLine}</div>
        <div className="scm-c3-badges">
          <Chip tone="none">{trackLabel(sc)}</Chip>
          <Chip tone={outcome.tone} strong={outcome.strong}>{outcome.label}</Chip>
          {sc.manualReview ? <Chip tone="watch" title={manual.join(' ')}>Manual review</Chip> : null}
        </div>
      </header>

      <div className="scm-c3-main">
        <ScorecardRing percent={percentOf(sc)} tone={outcome.tone} />
        <div className="scm-c3-who">
          <h3>{result.agentName}</h3>
          <ResultFacts key={result.id} result={result} request={request} />
        </div>
        <button type="button" className="view-result-button" onClick={() => onCompare(result)}>
          <span>View result</span>
          <i>→</i>
        </button>
      </div>

      {reasons.length ? (
        <ul className="scm-c3-why" aria-label="Why marks were lost">
          {reasons.map((row) => (
            <li key={row.key} className={row.critical ? 'critical' : ''}>
              <span className="scm-c3-x" aria-hidden="true">✕</span>
              <div>
                <b>{row.name}</b>
                <p>{row.reason}</p>
              </div>
              {row.points ? <em>{row.points}</em> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="scm-c3-ok"><span aria-hidden="true">✓</span> Every metric met</p>
      )}

      {manual.length ? <p className="scm-c3-manual"><b>Manual review:</b> {manual.join(' ')}</p> : null}

      <div className="scm-c3-foot">
        {metrics.length ? (
          <div className="scm-c3-speed" aria-label="Speed">
            <span className="scm-card-label">Speed</span>
            <div className="scm-speed-row">
              {metrics.map((metric) => {
                const status = metricStatusInfo(metric.status);
                const hasValue = metric.value !== null && metric.value !== undefined;
                const target = targetText(metric);
                return (
                  <div key={metric.key} className={`scm-speed scm-speed-${status.tone}`} title={`${metric.label}: ${status.label}${target ? ` (target ${target})` : ''}`}>
                    <small>{efficiencyShort(metric.key)}</small>
                    <b>{hasValue ? secondsText(metric.value) : 'n/a'}</b>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
        {shown.length ? (
          <div className="scm-c3-mgr" aria-label="For managers">
            <span className="scm-card-label">For managers · no marks deducted</span>
            <ul className="scm-card-att">
              {shown.map((item) => (
                <li key={item.key} className={`scm-att-${item.type}`} title={item.reason}>
                  <span className="scm-att-ico">{item.type === 'flag' ? <FlagIcon /> : <RiskIcon />}</span>
                  <div>
                    <b>{item.type === 'flag' ? 'Flag' : 'Risk'} · {item.label}</b>
                    <p>{item.reason}</p>
                  </div>
                </li>
              ))}
              {attention.length > shown.length ? <li className="scm-card-more">+{attention.length - shown.length} more in the full result</li> : null}
            </ul>
          </div>
        ) : null}
      </div>
    </article>
  );
}