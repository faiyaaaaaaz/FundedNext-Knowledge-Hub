// CSV and HTML exports for scorecard audits (Scorecard v2). Pure functions: no database or network access.
// Old-format results (Quality / Efficiency / Process 0-10) are still handled by the legacy exporters in audits.js.
import { TRACKS, hideTimeLimits, secondsText } from './scorecards.mjs';

const OUTCOME = { pass: 'Passed', fail: 'Below pass mark', critical_fail: 'Critical failure' };
const STATUS = { hit: 'Met', breach: 'Breached', unavailable: 'Not measured' };
const dhaka = (value, opts = {}) => {
  const date = typeof value === 'number' ? new Date(value * 1000) : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', ...opts }) : '';
};
const num = (value) => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const pct = (fraction) => (Number.isFinite(fraction) ? Math.round(fraction * 1000) / 10 : null);
const intercomLink = (result) => result.intercomLink || (result.conversationId ? `https://app.intercom.com/a/inbox/_/inbox/search?query=${encodeURIComponent(result.conversationId)}` : '');
const mean = (values) => { const list = values.filter((v) => Number.isFinite(v)); return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null; };
export const isScorecardResult = (result) => !!result?.scorecard;
export const hasScorecardResults = (results) => (results || []).some(isScorecardResult);

function esc(value) { return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function csvEscape(value) {
  const text = String(value ?? '').replace(/\r?\n/g, ' ');
  return /[",]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// ---------------------------------------------------------------------------
// Reading one scorecard result
// ---------------------------------------------------------------------------
function metricOf(sc, key) { return (sc?.efficiency?.metrics || []).find((metric) => metric.key === key) || null; }
function metricNotes(metric) {
  if (!metric) return [];
  const raw = [...(metric.reasons || []), ...(metric.faults || []).map((fault) => fault.label)];
  const text = [...new Set(raw)].map((line) => (metric.key === 'aht' ? hideTimeLimits(line) : String(line)));
  return text.filter(Boolean);
}
function findingLine(finding) {
  const quote = finding.sourceQuote || (finding.evidence || []).find((item) => item.verified && item.quote)?.quote || '';
  return [`${finding.rootCauseLabel || finding.rootCause || 'Finding'}: ${finding.what || ''}`.trim(), finding.why && `Why: ${finding.why}`, finding.recommendation && `Next time: ${finding.recommendation}`, quote && `Quote: "${quote}"`].filter(Boolean).join(' — ');
}
function clusterFindings(cluster) { return (cluster?.rootCauses || []).flatMap((cause) => (cause.marked ? cause.findings || [] : [])); }
function outcomeLabel(result) {
  const sc = result.scorecard;
  if (sc) return OUTCOME[sc.outcome] || sc.outcome || '';
  return result.audit?.resolutionStatus || '';
}
function scoreOf(result) {
  if (result.scorecard) return pct(result.scorecard.total);
  const final = num(result.audit?.finalScore);
  return final === null ? null : final * 10;
}
function attentionLines(sc) { return (sc?.flags || []).map((flag) => `${flag.label}: ${flag.reason}`); }

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------
function columnPlan(results) {
  const clusters = []; const critical = []; const metrics = [];
  const seen = { c: new Set(), k: new Set(), m: new Set() };
  const order = Object.keys(TRACKS);
  const sorted = [...results].filter(isScorecardResult).sort((a, b) => order.indexOf(a.scorecard.track) - order.indexOf(b.scorecard.track));
  for (const result of sorted) {
    for (const cluster of result.scorecard.clusters || []) if (!seen.c.has(cluster.key)) { seen.c.add(cluster.key); clusters.push({ key: cluster.key, name: cluster.name, max: cluster.max }); }
    for (const item of result.scorecard.critical?.items || []) if (!seen.k.has(item.key)) { seen.k.add(item.key); critical.push({ key: item.key, name: item.name }); }
    for (const metric of result.scorecard.efficiency?.metrics || []) if (!seen.m.has(metric.key)) { seen.m.add(metric.key); metrics.push({ key: metric.key, label: metric.label || metric.key.toUpperCase() }); }
  }
  return { clusters, critical, metrics };
}
const metricShort = (key, label) => ({ frt: 'FRT', art: 'ART', aht: 'AHT', sla: 'SLA' }[key] || label);

export function scorecardCsv(results, detailed = false) {
  const plan = columnPlan(results);
  const headers = ['Conversation Date', 'Conversation ID', 'Agent', 'Channel', 'Result', 'Score %', 'Points', 'Max Points', 'Critical Failures',
    ...plan.clusters.map((c) => `${c.name} (out of ${c.max})`),
    ...plan.metrics.flatMap((m) => [`${metricShort(m.key, m.label)} (seconds)`, `${metricShort(m.key, m.label)} Status`]),
    'Flags', 'Manual Review', 'Manual Review Reasons', 'Headline', 'Coaching', 'Intercom Link'];
  const detailHeaders = ['Audit Batch ID', 'Rubric Version', 'Scorecard Version', 'Pass Mark %', 'Audited At', 'Confidence %', 'Model', 'Reviewer Edited', 'Reviewer Edits',
    ...plan.critical.map((c) => `Critical: ${c.name}`),
    ...plan.clusters.map((c) => `${c.name} Findings`),
    'Efficiency Notes', 'Flag Details', 'Strengths', 'Unverified Findings', 'Manual Checks', 'Evidence Sources'];
  const rows = (results || []).map((result) => {
    const sc = result.scorecard; const audit = result.audit || {};
    const completed = result.status === 'completed';
    const failedCritical = (sc?.critical?.items || []).filter((item) => item.failed).map((item) => item.name);
    const clusterById = new Map((sc?.clusters || []).map((c) => [c.key, c]));
    const base = [
      result.conversationDate || '', result.conversationId || '', result.agentName || '', sc?.trackLabel || (audit.finalScore !== undefined ? 'Old metrics' : ''),
      completed ? outcomeLabel(result) : (result.status || 'Not scored'), completed ? scoreOf(result) ?? '' : '',
      sc ? sc.totalPoints ?? '' : '', sc ? sc.maxPoints ?? '' : '', failedCritical.join(' | '),
      ...plan.clusters.map((c) => (clusterById.has(c.key) ? clusterById.get(c.key).earned : '')),
      ...plan.metrics.flatMap((m) => { const metric = metricOf(sc, m.key); return [metric && num(metric.value) !== null ? Math.round(Number(metric.value) * 10) / 10 : '', metric ? STATUS[metric.status] || metric.status || '' : '']; }),
      attentionLines(sc).join(' | '), sc ? (sc.manualReview ? 'Yes' : 'No') : (audit.manualReview ? 'Yes' : 'No'), (sc?.manualReviewReasons || []).join(' | '),
      completed ? (sc?.summary?.headline || audit.mainFinding || '') : (result.error || result.skipReason || ''),
      (sc?.summary?.coaching || audit.coachingActions || []).join(' | '), intercomLink(result)
    ];
    if (!detailed) return base.map(csvEscape).join(',');
    const edits = sc?.edits || [];
    const extra = [
      result.jobId || '', result.rubricVersion || '', sc?.version ?? '', sc ? pct(sc.passMark) : '', dhaka(result.createdAt), sc?.confidence ?? audit.confidence ?? '', result.model || '',
      edits.length ? 'Yes' : 'No', edits.map((edit) => `${edit.key}: ${edit.failed ? 'marked failed' : 'marked met'} by ${edit.by || 'reviewer'} — ${edit.reason || ''}`).join(' | '),
      ...plan.critical.map((c) => { const item = (sc?.critical?.items || []).find((i) => i.key === c.key); if (!item) return ''; if (!item.failed) return 'Clear'; return `Failed — ${(item.rootCauses || []).filter((cause) => cause.marked).flatMap((cause) => cause.findings || []).map(findingLine).join(' || ') || 'see conversation'}`; }),
      ...plan.clusters.map((c) => { const cluster = clusterById.get(c.key); if (!cluster) return ''; return cluster.failed ? (clusterFindings(cluster).map(findingLine).join(' || ') || (cluster.deterministic ? 'Measured by the system' : 'Marks lost')) : 'Full marks'; }),
      (sc?.efficiency?.metrics || []).map((metric) => { const notes = metricNotes(metric); return `${metricShort(metric.key, metric.label)}: ${STATUS[metric.status] || metric.status}${notes.length ? ` — ${notes.join(' / ')}` : ''}`; }).join(' | '),
      (sc?.flags || []).map((flag) => `${flag.label}: ${flag.reason}`).join(' | '), (sc?.summary?.strengths || []).join(' | '),
      (sc?.unverifiedFindings || []).length, (sc?.manualChecks || []).map((check) => `${check.clusterName || check.cluster}: ${check.rootCauseLabel || check.rootCause}`).join(' | '),
      [...new Set([...(sc?.clusters || []), ...(sc?.critical?.items || [])].flatMap((c) => (c.rootCauses || []).flatMap((cause) => (cause.findings || []).flatMap((f) => (f.sources || []).map((s) => `${s.kind}: ${s.title}`)))))].join(' | ')
    ];
    return [...base, ...extra].map(csvEscape).join(',');
  });
  return '﻿' + [[...headers, ...(detailed ? detailHeaders : [])].map(csvEscape).join(','), ...rows].join('\r\n');
}

// ---------------------------------------------------------------------------
// HTML report
// ---------------------------------------------------------------------------
const toneOfScore = (score, outcome) => (outcome === 'critical_fail' ? 'bad' : score === null ? 'none' : score >= 90 ? 'good' : score >= 70 ? 'warn' : 'bad');
const toneOfStatus = (status) => (status === 'hit' ? 'good' : status === 'breach' ? 'bad' : 'none');

function ring(value, { size = 64, stroke = 7, tone = 'good', label = '' } = {}) {
  const r = (size - stroke) / 2; const c = 2 * Math.PI * r; const v = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  return `<span class="ring ${tone}" style="--s:${size}px"><svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-bg" stroke-width="${stroke}"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-fg" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${(v / 100) * c} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg><b>${esc(label || (Number.isFinite(value) ? `${Math.round(value)}%` : 'n/a'))}</b></span>`;
}
function donut(segments, centerValue, centerLabel) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  if (!total) return '<p class="muted">No scored conversations.</p>';
  const size = 168; const stroke = 22; const r = (size - stroke) / 2; const c = 2 * Math.PI * r; let offset = 0;
  const arcs = segments.filter((s) => s.value > 0).map((s) => { const len = (s.value / total) * c; const gap = segments.filter((x) => x.value > 0).length > 1 ? Math.min(3, len * 0.2) : 0; const node = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" class="seg ${s.tone}" stroke-width="${stroke}" stroke-dasharray="${Math.max(0, len - gap)} ${c - Math.max(0, len - gap)}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${size / 2} ${size / 2})"><title>${esc(s.label)}: ${s.value}</title></circle>`; offset += len; return node; }).join('');
  const legend = segments.map((s) => `<li><i class="dot ${s.tone}"></i><span>${esc(s.label)}</span><b>${s.value}</b><small>${Math.round((s.value / total) * 100)}%</small></li>`).join('');
  return `<div class="donut"><svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="Outcome mix"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" class="ring-bg" stroke-width="${stroke}"/>${arcs}<text x="50%" y="48%" text-anchor="middle" class="d-val">${esc(centerValue)}</text><text x="50%" y="62%" text-anchor="middle" class="d-lab">${esc(centerLabel)}</text></svg><ul class="legend">${legend}</ul></div>`;
}
function bars(rows) {
  if (!rows.length) return '<p class="muted">No data.</p>';
  return `<ul class="bars">${rows.map((row) => `<li><span class="b-label">${esc(row.label)}</span><span class="b-track"><span class="b-fill ${row.tone}" style="width:${Math.max(1.5, Math.min(100, row.value))}%"></span></span><span class="b-val">${Math.round(row.value)}%<small>${esc(row.note || '')}</small></span></li>`).join('')}</ul>`;
}

function highlightTurn(body, phrases) {
  const source = String(body || ''); const lower = source.toLowerCase(); const hits = [];
  for (const phrase of phrases) { const at = lower.indexOf(phrase.text.toLowerCase()); if (at >= 0) hits.push({ start: at, end: at + phrase.text.length, tone: phrase.tone }); }
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  let html = ''; let cursor = 0;
  for (const hit of hits) { if (hit.start < cursor) continue; html += esc(source.slice(cursor, hit.start)) + `<mark class="${hit.tone}">${esc(source.slice(hit.start, hit.end))}</mark>`; cursor = hit.end; }
  return { html: html + esc(source.slice(cursor)), marked: hits.length > 0 };
}
function transcriptHtml(result) {
  const turns = Array.isArray(result.reportTurns) ? result.reportTurns : [];
  if (!turns.length) return '<details class="sec fold"><summary><span>Chat transcript</span><small>Unavailable</small></summary><p class="muted pad">The live transcript could not be loaded while this report was generated.</p></details>';
  const sc = result.scorecard;
  const phrases = [];
  for (const group of [...(sc.critical?.items || []), ...(sc.clusters || [])]) for (const cause of group.rootCauses || []) for (const finding of cause.marked ? cause.findings || [] : []) {
    const tone = group.failed && (sc.critical?.items || []).includes(group) ? 'crit' : 'warn';
    for (const quote of [finding.sourceQuote, ...(finding.evidence || []).filter((e) => e.verified && e.speaker === 'agent').map((e) => e.quote)]) if (quote && String(quote).trim().length >= 5) phrases.push({ text: String(quote).trim(), tone });
  }
  const selfAssigned = result.metrics?.selfAssigned ? '<div class="turn event warn-ev"><b>Self-assignment</b><span>The agent assigned this conversation to themselves.</span></div>' : '';
  const rows = turns.map((turn) => {
    const kind = turn.kind === 'client' ? 'client' : turn.kind === 'agent' ? 'agent' : 'event';
    const author = kind === 'client' ? (turn.authorName || 'Client') : kind === 'agent' ? (turn.authorName || 'Agent') : (turn.kind === 'bot' ? 'Automation' : 'Event');
    const body = turn.body || `[${turn.partType || 'event'}]`;
    const shown = kind === 'agent' ? highlightTurn(body, phrases) : { html: esc(body), marked: false };
    return `<div class="turn ${kind}${shown.marked ? ' cited' : ''}"><header><b>${esc(author)}</b><time>${esc(dhaka(Number(turn.at || 0), { dateStyle: 'medium', timeStyle: 'medium', hour12: true }))}</time></header><p>${shown.html}</p>${shown.marked ? '<small>Referenced in the verdict</small>' : ''}</div>`;
  }).join('');
  const count = turns.filter((turn) => turn.body && !/^\[/.test(turn.body)).length;
  return `<details class="sec fold"><summary><span>Chat transcript</span><small>${count} messages</small></summary><div class="transcript">${selfAssigned}${rows}</div></details>`;
}

function findingCard(finding, tone) {
  const quote = finding.sourceQuote || (finding.evidence || []).find((item) => item.verified && item.quote)?.quote || '';
  return `<div class="finding ${tone}"><b>${esc(finding.rootCauseLabel || finding.rootCause || 'Finding')}</b><p>${esc(finding.what)}</p>${quote ? `<blockquote>${esc(quote)}</blockquote>` : ''}${finding.why ? `<p class="why"><span>Why it matters</span>${esc(finding.why)}</p>` : ''}${finding.recommendation ? `<p class="fix"><span>Next time</span>${esc(finding.recommendation)}</p>` : ''}${(finding.sources || []).length ? `<small class="src">Source: ${(finding.sources || []).map((s) => (s.url ? `<a href="${esc(s.url)}">${esc(s.title)}</a>` : esc(s.title))).join(' · ')}</small>` : ''}</div>`;
}

function metricTile(metric) {
  const tone = toneOfStatus(metric.status);
  const isAht = metric.key === 'aht';
  const value = num(metric.value) === null ? 'n/a' : secondsText(metric.value);
  const target = !isAht && num(metric.target) !== null ? `<small>Target ${esc(secondsText(metric.target))}</small>` : '';
  const notes = metricNotes(metric);
  return `<div class="metric ${tone}"><header><b>${esc(metricShort(metric.key, metric.label))}</b><span class="pill ${tone}">${esc(STATUS[metric.status] || metric.status || '')}</span></header><strong>${esc(value)}</strong><span class="m-name">${esc(metric.label || '')}</span>${target}${notes.length ? `<ul>${notes.map((note) => `<li>${esc(note)}</li>`).join('')}</ul>` : ''}</div>`;
}

function conversationCard(result, index) {
  const completed = result.status === 'completed' && result.scorecard;
  const id = esc(result.conversationId);
  if (!completed) {
    const legacy = result.status === 'completed' && result.audit;
    return `<article class="conv skipped" data-outcome="${legacy ? 'legacy' : 'skipped'}" data-search="${esc(`${result.conversationId} ${result.agentName}`.toLowerCase())}"><div class="conv-head static"><span class="pill none">${esc(legacy ? 'Old metrics' : result.status || 'Not scored')}</span><div class="who"><b>${esc(result.agentName || 'Agent')}</b><small>Conversation ${id}</small></div><p class="muted">${esc(legacy ? 'This result uses the old metrics format and is not part of the scorecard report.' : (result.error || result.skipReason || 'No scored result.'))}</p></div></article>`;
  }
  const sc = result.scorecard; const score = pct(sc.total); const tone = toneOfScore(score, sc.outcome);
  const critical = sc.critical?.items || []; const clusters = sc.clusters || []; const metrics = sc.efficiency?.metrics || [];
  const failedCritical = critical.filter((item) => item.failed);
  const flags = sc.flags || [];
  const attentionTotal = flags.length;
  const miniMetrics = metrics.filter((m) => ['frt', 'art', 'aht', 'sla'].includes(m.key)).map((m) => `<span class="pill ${toneOfStatus(m.status)}" title="${esc(m.label)}">${esc(metricShort(m.key, m.label))} ${esc(num(m.value) === null ? '' : secondsText(m.value))}</span>`).join('');
  const summary = sc.summary || {};
  const edits = sc.edits || [];
  const search = `${result.conversationId} ${result.agentName} ${sc.trackLabel}`.toLowerCase();
  const headline = summary.headline || (failedCritical.length ? `Critical check failed: ${failedCritical.map((i) => i.name).join(', ')}.` : sc.outcome === 'pass' ? 'Met every scorecard requirement.' : 'Marks were lost in one or more categories.');
  return `<article class="conv ${tone}" id="c-${index}" data-outcome="${esc(sc.outcome)}" data-manual="${sc.manualReview ? 1 : 0}" data-flags="${attentionTotal ? 1 : 0}" data-search="${esc(search)}">
<details${sc.outcome !== 'pass' && index < 3 ? ' open' : ''}><summary class="conv-head">${ring(score, { size: 58, stroke: 7, tone, label: score === null ? 'n/a' : `${Math.round(score)}%` })}
<div class="who"><b>${esc(result.agentName || 'Agent')}</b><small>${esc(sc.trackLabel || '')} · Conversation <a href="${esc(intercomLink(result))}" target="_blank" rel="noopener">${id} ↗</a> · ${esc(result.conversationDate ? dhaka(result.conversationDate, { dateStyle: 'medium' }) : '')}</small></div>
<div class="head-tags"><span class="pill ${tone}">${esc(OUTCOME[sc.outcome] || sc.outcome)}</span>${sc.manualReview ? '<span class="pill warn">Manual review</span>' : ''}${attentionTotal ? `<span class="pill flag">${attentionTotal} flag${attentionTotal === 1 ? '' : 's'}</span>` : ''}${edits.length ? '<span class="pill none">Reviewer edited</span>' : ''}</div>
<div class="head-mini">${miniMetrics}</div><span class="chev" aria-hidden="true"></span></summary>
<div class="conv-body">
<p class="headline">${esc(headline)}</p>
${(summary.strengths || []).length || (summary.coaching || []).length ? `<div class="duo">${(summary.strengths || []).length ? `<section class="sec soft good"><h4>What went well</h4><ul>${summary.strengths.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></section>` : ''}${(summary.coaching || []).length ? `<section class="sec soft warn"><h4>Coaching</h4><ul>${summary.coaching.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></section>` : ''}</div>` : ''}
<section class="sec"><h4>Critical checks <small>${failedCritical.length ? `${failedCritical.length} failed — score set to 0%` : 'all clear'}</small></h4><div class="chips">${critical.map((item) => `<span class="chip ${item.failed ? 'bad' : 'good'}">${item.failed ? '✕' : '✓'} ${esc(item.name)}</span>`).join('') || '<span class="muted">None for this channel.</span>'}</div>${failedCritical.map((item) => (item.rootCauses || []).filter((cause) => cause.marked).flatMap((cause) => cause.findings || []).map((finding) => findingCard(finding, 'bad')).join('')).join('')}</section>
<section class="sec"><h4>Scorecard breakdown <small>${esc(sc.totalPoints ?? '')} of ${esc(sc.maxPoints ?? '')} points</small></h4><ul class="cluster-list">${clusters.map((cluster) => { const ctone = cluster.failed ? 'bad' : 'good'; const findings = clusterFindings(cluster); return `<li class="cluster ${ctone}"><div class="c-row"><b>${esc(cluster.name)}</b><span class="c-bar"><i style="width:${cluster.max ? (cluster.earned / cluster.max) * 100 : 0}%"></i></span><span class="c-pts">${esc(cluster.earned)}/${esc(cluster.max)}</span></div>${cluster.failed ? (cluster.deterministic ? '<p class="c-note">Measured by the system from Intercom events, see Efficiency below.</p>' : findings.map((finding) => findingCard(finding, 'warn')).join('') || '<p class="c-note">Marks were lost. A reviewer changed this verdict.</p>') : ''}</li>`; }).join('')}</ul></section>
<section class="sec"><h4>Efficiency</h4><div class="metrics">${metrics.map(metricTile).join('') || '<p class="muted">No timing data.</p>'}</div></section>
${flags.length || (sc.manualReviewReasons || []).length ? `<section class="sec"><h4>For a manager to check</h4>${flags.map((flag) => `<div class="finding flag"><b>${esc(flag.label)}</b><p>${esc(flag.reason)}</p></div>`).join('')}${(sc.manualReviewReasons || []).length ? `<div class="finding warn"><b>Manual review</b><ul>${sc.manualReviewReasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>` : ''}</section>` : ''}
${edits.length ? `<section class="sec"><h4>Reviewer edits</h4>${edits.map((edit) => `<div class="finding none"><b>${esc(edit.key)} marked ${edit.failed ? 'failed' : 'met'}</b><p>${esc(edit.reason || '')}</p><small class="src">${esc(edit.by || 'Reviewer')} · ${esc(dhaka(edit.at))}</small></div>`).join('')}</section>` : ''}
${transcriptHtml(result)}
<p class="foot">Confidence ${esc(sc.confidence ?? '')}% · Model ${esc(result.model || '')} · Audited ${esc(dhaka(result.createdAt))}</p>
</div></details></article>`;
}

const THEME_LIGHT = '--bg:#f4f5fa;--surface:#fff;--surface2:#f0f2f8;--line:#dfe3ee;--ink:#161a2b;--muted:#5b647c;--accent:#5b4bff;--accent-soft:#ecebff;--good:#12905f;--good-soft:#e1f6ec;--warn:#b8780a;--warn-soft:#fdf1d9;--bad:#d1343b;--bad-soft:#fde8e9;--none:#7b849b;--none-soft:#eceef4;--shadow:0 1px 2px rgba(20,24,43,.06),0 8px 24px rgba(20,24,43,.06)';
const THEME_DARK = '--bg:#0d1120;--surface:#151a2e;--surface2:#1b2138;--line:#2a3150;--ink:#eef1fb;--muted:#99a2bf;--accent:#8f84ff;--accent-soft:#25244d;--good:#3ed598;--good-soft:#12312a;--warn:#f2b84b;--warn-soft:#3a2d12;--bad:#ff6b73;--bad-soft:#40181d;--none:#8b94b3;--none-soft:#232a44;--shadow:0 1px 2px rgba(0,0,0,.3),0 10px 30px rgba(0,0,0,.35)';

const CSS = `
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 Inter,"Segoe UI",system-ui,-apple-system,Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent)}b,strong{font-weight:700}h1,h2,h3,h4,p,ul{margin:0}ul{padding:0;list-style:none}.muted{color:var(--muted)}.pad{padding:12px 16px}
.bar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:14px;padding:12px clamp(16px,4vw,40px);background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(12px);border-bottom:1px solid var(--line)}
.brand{font-weight:800;letter-spacing:.02em;display:flex;align-items:center;gap:10px}.brand i{width:28px;height:28px;border-radius:9px;background:linear-gradient(135deg,var(--accent),#22c1a0);display:inline-block}
.bar .sp{flex:1}.btn{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:10px;padding:8px 14px;font:inherit;font-size:13px;font-weight:600;cursor:pointer}.btn:hover{border-color:var(--accent);color:var(--accent)}
.wrap{max-width:1240px;margin:0 auto;padding:28px clamp(16px,4vw,40px) 80px;display:flex;flex-direction:column;gap:22px}
.hero{display:grid;grid-template-columns:auto 1fr;gap:28px;align-items:center;padding:28px;border-radius:24px;background:linear-gradient(135deg,var(--accent-soft),var(--surface));border:1px solid var(--line);box-shadow:var(--shadow)}
.hero .ring{--s:132px}.hero h1{font-size:clamp(24px,3.4vw,34px);letter-spacing:-.02em}.kicker{font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--accent)}
.meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.meta span{padding:5px 12px;border-radius:999px;background:var(--surface);border:1px solid var(--line);font-size:12.5px;color:var(--muted);font-weight:600}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.kpi{padding:16px 18px;border-radius:16px;background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow)}
.kpi small{display:block;color:var(--muted);font-size:12px;font-weight:600}.kpi b{display:block;font-size:28px;letter-spacing:-.02em;margin-top:2px}.kpi.good b{color:var(--good)}.kpi.bad b{color:var(--bad)}.kpi.warn b{color:var(--warn)}
.card{padding:20px 22px;border-radius:20px;background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow)}.card h3{font-size:15px;margin-bottom:14px}.card h3 small{color:var(--muted);font-weight:500;margin-left:6px}
.grid3{display:grid;grid-template-columns:1.1fr 1.4fr 1fr;gap:16px}
.insights{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}.insight{display:flex;gap:12px;padding:14px 16px;border-radius:16px;border:1px solid var(--line);background:var(--surface);border-left:4px solid var(--none)}
.insight.good{border-left-color:var(--good)}.insight.warn{border-left-color:var(--warn)}.insight.bad{border-left-color:var(--bad)}.insight b{display:block;font-size:14px}.insight span{color:var(--muted);font-size:13px}
.ring{position:relative;display:inline-grid;place-items:center;width:var(--s);height:var(--s);flex:none}.ring svg{position:absolute;inset:0}.ring b{position:relative;font-size:calc(var(--s) * .26);letter-spacing:-.02em}
.ring-bg{fill:none;stroke:var(--surface2)}.ring-fg{fill:none;stroke:var(--none)}.ring.good .ring-fg{stroke:var(--good)}.ring.warn .ring-fg{stroke:var(--warn)}.ring.bad .ring-fg{stroke:var(--bad)}
.donut{display:flex;flex-wrap:wrap;gap:18px;align-items:center}.d-val{font-size:30px;font-weight:800;fill:var(--ink)}.d-lab{font-size:11px;fill:var(--muted);letter-spacing:.08em;text-transform:uppercase}
.seg.good{stroke:var(--good)}.seg.warn{stroke:var(--warn)}.seg.bad{stroke:var(--bad)}.seg.none{stroke:var(--none)}.legend{display:flex;flex-direction:column;gap:8px;min-width:150px;flex:1}.legend li{display:grid;grid-template-columns:12px 1fr auto auto;gap:8px;align-items:center;font-size:13px}.legend small{color:var(--muted);width:34px;text-align:right}
.dot{width:10px;height:10px;border-radius:50%;display:inline-block}.dot.good{background:var(--good)}.dot.warn{background:var(--warn)}.dot.bad{background:var(--bad)}.dot.none{background:var(--none)}
.bars{display:flex;flex-direction:column;gap:11px}.bars li{display:grid;grid-template-columns:1fr auto;gap:6px 12px;align-items:end;font-size:13px}.b-label{font-weight:600}.b-track{grid-column:1/-1;order:3;height:10px;border-radius:99px;background:var(--surface2);overflow:hidden}.b-fill{display:block;height:100%;border-radius:99px;background:var(--none)}.b-fill.good{background:var(--good)}.b-fill.warn{background:var(--warn)}.b-fill.bad{background:var(--bad)}.b-val{font-weight:700;text-align:right;white-space:nowrap}.b-val small{margin-left:8px;color:var(--muted);font-weight:500;font-size:11px}
table{width:100%;border-collapse:collapse;font-size:13.5px}th{text-align:left;color:var(--muted);font-size:11.5px;letter-spacing:.06em;text-transform:uppercase;padding:8px 10px;border-bottom:1px solid var(--line)}td{padding:11px 10px;border-bottom:1px solid var(--line)}tr:last-child td{border-bottom:0}td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}.table-wrap{overflow-x:auto}
.toolbar{position:sticky;top:57px;z-index:15;display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:12px 14px;border-radius:16px;background:color-mix(in srgb,var(--surface) 92%,transparent);backdrop-filter:blur(10px);border:1px solid var(--line);box-shadow:var(--shadow)}
.toolbar input{flex:1;min-width:200px;border:1px solid var(--line);background:var(--surface2);color:var(--ink);border-radius:10px;padding:9px 12px;font:inherit;font-size:14px}.filters{display:flex;flex-wrap:wrap;gap:6px}
.fbtn{border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:6px 13px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}.fbtn[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:#fff}.count{color:var(--muted);font-size:13px;margin-left:auto}
.conv{border-radius:20px;background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow);border-left:5px solid var(--none);overflow:hidden}.conv.good{border-left-color:var(--good)}.conv.warn{border-left-color:var(--warn)}.conv.bad{border-left-color:var(--bad)}.conv.skipped{border-left-color:var(--none)}
.conv summary{list-style:none;cursor:pointer}.conv summary::-webkit-details-marker{display:none}.conv-head{display:grid;grid-template-columns:auto minmax(180px,1fr) auto auto 24px;gap:16px;align-items:center;padding:16px 20px}.conv-head.static{grid-template-columns:auto 1fr 2fr}
.conv-head:hover{background:var(--surface2)}.who b{display:block;font-size:16px}.who small{color:var(--muted);font-size:12.5px}.head-tags,.head-mini{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
.chev{width:10px;height:10px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(45deg);transition:transform .2s}details[open]>summary .chev{transform:rotate(-135deg)}
.conv-body{padding:4px 22px 24px;display:flex;flex-direction:column;gap:16px;border-top:1px solid var(--line)}.headline{font-size:16.5px;font-weight:600;padding-top:16px}
.pill{display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;background:var(--none-soft);color:var(--none);white-space:nowrap}.pill.good{background:var(--good-soft);color:var(--good)}.pill.warn{background:var(--warn-soft);color:var(--warn)}.pill.bad{background:var(--bad-soft);color:var(--bad)}.pill.flag{background:var(--accent-soft);color:var(--accent)}
.sec h4{font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin-bottom:10px}.sec h4 small{text-transform:none;letter-spacing:0;font-weight:500;margin-left:6px}
.duo{display:grid;grid-template-columns:1fr 1fr;gap:12px}.soft{padding:14px 16px;border-radius:14px}.soft.good{background:var(--good-soft)}.soft.warn{background:var(--warn-soft)}.soft li{padding:3px 0 3px 16px;position:relative;font-size:14px}.soft li:before{content:"";position:absolute;left:0;top:11px;width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.5}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{padding:5px 12px;border-radius:10px;font-size:13px;font-weight:600;border:1px solid var(--line)}.chip.good{background:var(--good-soft);color:var(--good);border-color:transparent}.chip.bad{background:var(--bad-soft);color:var(--bad);border-color:transparent}
.cluster-list{display:flex;flex-direction:column;gap:6px}.cluster{border:1px solid var(--line);border-radius:12px;padding:10px 14px}.cluster.bad{border-color:color-mix(in srgb,var(--bad) 45%,var(--line));background:color-mix(in srgb,var(--bad-soft) 55%,transparent)}.c-row{display:grid;grid-template-columns:minmax(160px,1.2fr) 2fr 56px;gap:14px;align-items:center}.c-bar{height:8px;border-radius:99px;background:var(--surface2);overflow:hidden}.c-bar i{display:block;height:100%;background:var(--good);border-radius:99px}.cluster.bad .c-bar i{background:var(--bad)}.c-pts{text-align:right;font-weight:700;font-variant-numeric:tabular-nums}.c-note{color:var(--muted);font-size:13px;margin-top:8px}
.finding{margin-top:10px;padding:12px 14px;border-radius:12px;background:var(--surface2);border-left:4px solid var(--none);font-size:14px}.finding.bad{border-left-color:var(--bad)}.finding.warn{border-left-color:var(--warn)}.finding.flag{border-left-color:var(--accent)}.finding b{display:block;margin-bottom:3px}.finding blockquote{margin:8px 0;padding:8px 12px;border-left:3px solid var(--line);color:var(--muted);font-style:italic;background:var(--surface);border-radius:0 8px 8px 0}
.finding .why,.finding .fix{margin-top:6px;color:var(--muted)}.finding .why span,.finding .fix span{display:block;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--ink)}.finding .src{display:block;margin-top:8px;color:var(--muted)}
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}.metric{padding:14px 16px;border-radius:14px;border:1px solid var(--line);background:var(--surface2);display:flex;flex-direction:column;gap:3px}.metric.bad{border-color:color-mix(in srgb,var(--bad) 45%,var(--line))}.metric header{display:flex;justify-content:space-between;align-items:center}.metric strong{font-size:24px;letter-spacing:-.02em}.m-name,.metric small{color:var(--muted);font-size:12.5px}.metric ul{margin-top:8px;font-size:13px;display:flex;flex-direction:column;gap:6px;padding-top:8px;border-top:1px dashed var(--line)}
.fold{border:1px solid var(--line);border-radius:14px;overflow:hidden}.fold>summary{display:flex;justify-content:space-between;gap:12px;padding:12px 16px;font-weight:700;background:var(--surface2);cursor:pointer;list-style:none}.fold>summary small{color:var(--muted);font-weight:500}
.transcript{padding:12px 14px;display:flex;flex-direction:column;gap:8px;max-height:620px;overflow:auto}.turn{max-width:82%;padding:10px 14px;border-radius:14px;border:1px solid var(--line);background:var(--surface2)}.turn header{display:flex;gap:10px;justify-content:space-between;font-size:12px;color:var(--muted);margin-bottom:3px}.turn p{white-space:pre-wrap;font-size:14px}.turn.agent{margin-left:auto;background:var(--accent-soft);border-color:transparent}.turn.event{margin:2px auto;max-width:70%;background:transparent;border-style:dashed;color:var(--muted);font-size:13px}.turn.cited{box-shadow:0 0 0 2px var(--warn)}.turn small{display:block;margin-top:6px;color:var(--warn);font-weight:700;font-size:11.5px}
mark{padding:1px 3px;border-radius:4px;color:inherit}mark.crit{background:var(--bad-soft);box-shadow:inset 0 -2px 0 var(--bad)}mark.warn{background:var(--warn-soft);box-shadow:inset 0 -2px 0 var(--warn)}
.foot{color:var(--muted);font-size:12px}.empty{padding:40px;text-align:center;color:var(--muted)}.hidden{display:none!important}
@media(max-width:980px){.grid3{grid-template-columns:1fr}.hero{grid-template-columns:1fr;justify-items:start}.conv-head{grid-template-columns:auto 1fr 24px}.head-tags,.head-mini{grid-column:1/-1;justify-content:flex-start}.duo{grid-template-columns:1fr}.turn{max-width:96%}.c-row{grid-template-columns:1fr 56px}.c-bar{grid-column:1/-1;order:3}}
@media print{:root{${THEME_LIGHT}}.bar,.toolbar,.chev{display:none}body{background:#fff}.card,.conv,.kpi,.hero{box-shadow:none}.conv{break-inside:avoid-page}.transcript{max-height:none;overflow:visible}.btn{display:none}}
`;

const SCRIPT = `
(function(){var root=document.documentElement;try{var t=localStorage.getItem('kh-report-theme');if(t)root.setAttribute('data-theme',t)}catch(e){}
var tb=document.getElementById('theme');if(tb)tb.addEventListener('click',function(){var dark=root.getAttribute('data-theme')?root.getAttribute('data-theme')==='dark':matchMedia('(prefers-color-scheme: dark)').matches;var n=dark?'light':'dark';root.setAttribute('data-theme',n);try{localStorage.setItem('kh-report-theme',n)}catch(e){}});
var cards=[].slice.call(document.querySelectorAll('.conv')),q=document.getElementById('q'),count=document.getElementById('count'),active='all';
function apply(){var s=(q.value||'').trim().toLowerCase(),n=0;cards.forEach(function(c){var o=c.dataset.outcome,ok=active==='all'||(active==='manual'&&c.dataset.manual==='1')||(active==='flags'&&c.dataset.flags==='1')||o===active;if(ok&&s&&(c.dataset.search||'').indexOf(s)<0)ok=false;c.classList.toggle('hidden',!ok);if(ok)n++});count.textContent=n+' of '+cards.length+' conversations';document.getElementById('none').classList.toggle('hidden',n>0)}
q.addEventListener('input',apply);[].forEach.call(document.querySelectorAll('.fbtn'),function(b){b.addEventListener('click',function(){active=b.dataset.f;[].forEach.call(document.querySelectorAll('.fbtn'),function(x){x.setAttribute('aria-pressed',x===b)});apply()})});
var open=false,eb=document.getElementById('expand');if(eb)eb.addEventListener('click',function(){open=!open;[].forEach.call(document.querySelectorAll('.conv > details'),function(d){d.open=open});eb.textContent=open?'Collapse all':'Expand all'});
var pb=document.getElementById('print');if(pb)pb.addEventListener('click',function(){[].forEach.call(document.querySelectorAll('details'),function(d){d.open=true});window.print()});
apply()})();`;

export function scorecardHtml(job, results) {
  const all = results || [];
  const scored = all.filter((r) => r.status === 'completed' && r.scorecard);
  const scores = scored.map((r) => pct(r.scorecard.total));
  const avg = mean(scores);
  const count = (outcome) => scored.filter((r) => r.scorecard.outcome === outcome).length;
  const passed = count('pass'); const failed = count('fail'); const crit = count('critical_fail');
  const manual = scored.filter((r) => r.scorecard.manualReview).length;
  const flagged = scored.filter((r) => (r.scorecard.flags || []).length).length;
  const passRate = scored.length ? (passed / scored.length) * 100 : null;
  const heroTone = avg === null ? 'none' : avg >= 90 ? 'good' : avg >= 70 ? 'warn' : 'bad';
  const trackLabels = [...new Set(scored.map((r) => r.scorecard.trackLabel).filter(Boolean))];
  const dates = scored.map((r) => r.conversationDate).filter((d) => d && Number.isFinite(Date.parse(d))).sort();
  const period = dates.length ? `${dhaka(dates[0], { dateStyle: 'medium' })}${dates.length > 1 && dates[0].slice(0, 10) !== dates[dates.length - 1].slice(0, 10) ? ` – ${dhaka(dates[dates.length - 1], { dateStyle: 'medium' })}` : ''}` : '';

  // Category pass rates, grouped by name across channels.
  const categories = new Map();
  for (const r of scored) for (const cluster of r.scorecard.clusters || []) { const row = categories.get(cluster.name) || { name: cluster.name, total: 0, failed: 0 }; row.total += 1; if (cluster.failed) row.failed += 1; categories.set(cluster.name, row); }
  const categoryRows = [...categories.values()].map((row) => ({ label: row.name, value: ((row.total - row.failed) / row.total) * 100, tone: row.failed === 0 ? 'good' : (row.total - row.failed) / row.total >= 0.9 ? 'warn' : 'bad', note: `${row.failed} of ${row.total} lost marks` })).sort((a, b) => a.value - b.value);

  // Efficiency met rates.
  const effRows = ['frt', 'art', 'aht', 'sla'].map((key) => {
    const list = scored.map((r) => metricOf(r.scorecard, key)).filter((m) => m && m.status !== 'unavailable');
    if (!list.length) return null;
    const met = list.filter((m) => m.status === 'hit').length; const label = list[0].label || key.toUpperCase();
    const average = mean(list.map((m) => num(m.value)));
    return { label: `${metricShort(key, label)} · ${label}`, value: (met / list.length) * 100, tone: met === list.length ? 'good' : met / list.length >= 0.8 ? 'warn' : 'bad', note: average === null ? `${list.length - met} breached` : `avg ${secondsText(average)}` };
  }).filter(Boolean);

  // Agent table.
  const byAgent = new Map();
  for (const r of scored) { const key = r.agentName || 'Agent'; const row = byAgent.get(key) || { name: key, list: [] }; row.list.push(r); byAgent.set(key, row); }
  const agentRows = [...byAgent.values()].map((row) => ({ name: row.name, n: row.list.length, avg: mean(row.list.map((r) => pct(r.scorecard.total))), pass: (row.list.filter((r) => r.scorecard.outcome === 'pass').length / row.list.length) * 100, crit: row.list.filter((r) => r.scorecard.outcome === 'critical_fail').length, frt: mean(row.list.map((r) => num(metricOf(r.scorecard, 'frt')?.value))), art: mean(row.list.map((r) => num(metricOf(r.scorecard, 'art')?.value))), aht: mean(row.list.map((r) => num(metricOf(r.scorecard, 'aht')?.value))) })).sort((a, b) => (a.avg ?? 101) - (b.avg ?? 101));

  // Insights.
  const insights = [];
  if (crit) insights.push({ tone: 'bad', title: `${crit} critical failure${crit === 1 ? '' : 's'}`, text: `${crit} of ${scored.length} conversations failed a critical check and scored 0%. Review these first.` });
  else if (scored.length) insights.push({ tone: 'good', title: 'No critical failures', text: 'Every critical check was clear in this batch.' });
  const weak = categoryRows.find((row) => row.value < 100);
  if (weak) insights.push({ tone: weak.value < 80 ? 'bad' : 'warn', title: `Weakest area: ${weak.label}`, text: `${weak.note} (${Math.round(weak.value)}% kept full marks).` });
  const breaches = ['frt', 'art', 'aht'].map((key) => ({ key, n: scored.filter((r) => metricOf(r.scorecard, key)?.status === 'breach').length })).filter((x) => x.n);
  if (breaches.length) insights.push({ tone: 'warn', title: 'Timing needs attention', text: breaches.map((x) => `${metricShort(x.key)} flagged in ${x.n} conversation${x.n === 1 ? '' : 's'}`).join(' · ') + '.' });
  else if (scored.length) insights.push({ tone: 'good', title: 'Timing on track', text: 'No response or handling time was flagged.' });
  if (manual || flagged) insights.push({ tone: 'warn', title: 'Needs a manager’s eye', text: `${manual} conversation${manual === 1 ? '' : 's'} flagged for manual review and ${flagged} with flags to check.` });
  if (agentRows.length > 1) insights.push({ tone: 'none', title: `Lowest average: ${agentRows[0].name}`, text: `${agentRows[0].avg === null ? 'n/a' : `${Math.round(agentRows[0].avg)}%`} across ${agentRows[0].n} conversation${agentRows[0].n === 1 ? '' : 's'}. Highest: ${agentRows[agentRows.length - 1].name}.` });

  const kpi = (label, value, tone = '') => `<div class="kpi ${tone}"><small>${esc(label)}</small><b>${esc(value)}</b></div>`;
  const fmtAvg = (v) => (v === null ? 'n/a' : secondsText(v));
  const filters = [['all', 'All'], ['critical_fail', 'Critical failures'], ['fail', 'Below pass mark'], ['pass', 'Passed'], ['manual', 'Manual review'], ['flags', 'Flags']].map(([f, label], i) => `<button type="button" class="fbtn" data-f="${f}" aria-pressed="${i === 0}">${label}</button>`).join('');
  const ordered = [...all].sort((a, b) => { const rank = (r) => (r.scorecard ? ({ critical_fail: 0, fail: 1, pass: 2 }[r.scorecard.outcome] ?? 3) : 4); return rank(a) - rank(b) || (pct(a.scorecard?.total) ?? 0) - (pct(b.scorecard?.total) ?? 0); });
  const cards = ordered.map((r, i) => conversationCard(r, i)).join('');
  const title = 'Conversation QA Audit';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FundedNext ${esc(title)} · Batch ${esc(job.id)}</title><style>:root{color-scheme:light dark;${THEME_LIGHT}}@media(prefers-color-scheme:dark){:root:not([data-theme=light]){${THEME_DARK}}}:root[data-theme=dark]{color-scheme:dark;${THEME_DARK}}:root[data-theme=light]{color-scheme:light}${CSS}</style></head><body>
<div class="bar"><span class="brand"><i></i>FundedNext QA</span><span class="sp"></span><button class="btn" id="expand" type="button">Expand all</button><button class="btn" id="theme" type="button">Light / dark</button><button class="btn" id="print" type="button">Print / PDF</button></div>
<main class="wrap">
<section class="hero">${ring(avg, { size: 132, stroke: 12, tone: heroTone, label: avg === null ? 'n/a' : `${Math.round(avg * 10) / 10}%` })}<div><span class="kicker">FundedNext Customer Experience</span><h1>${esc(title)}</h1><div class="meta"><span>Batch ${esc(job.id)}</span>${period ? `<span>Conversations ${esc(period)}</span>` : ''}<span>Run ${esc(dhaka(job.createdAt || Date.now(), { dateStyle: 'medium', timeStyle: 'short' }))} GMT+6</span>${trackLabels.map((l) => `<span>${esc(l)}</span>`).join('')}<span>Pass mark 90%</span></div></div></section>
<section class="kpis">${kpi('Conversations scored', scored.length)}${kpi('Pass rate', passRate === null ? 'n/a' : `${Math.round(passRate)}%`, passRate !== null && passRate >= 90 ? 'good' : 'warn')}${kpi('Critical failures', crit, crit ? 'bad' : 'good')}${kpi('Below pass mark', failed, failed ? 'warn' : '')}${kpi('Manual review', manual, manual ? 'warn' : '')}${kpi('Flags to check', flagged, flagged ? 'warn' : '')}${kpi('Avg FRT', fmtAvg(mean(scored.map((r) => num(metricOf(r.scorecard, 'frt')?.value)))))}${kpi('Avg ART', fmtAvg(mean(scored.map((r) => num(metricOf(r.scorecard, 'art')?.value)))))}${kpi('Avg AHT', fmtAvg(mean(scored.map((r) => num(metricOf(r.scorecard, 'aht')?.value)))))}</section>
${insights.length ? `<section class="insights">${insights.map((i) => `<div class="insight ${i.tone}"><div><b>${esc(i.title)}</b><span>${esc(i.text)}</span></div></div>`).join('')}</section>` : ''}
<section class="grid3"><div class="card"><h3>Outcome mix</h3>${donut([{ label: 'Passed', value: passed, tone: 'good' }, { label: 'Below pass mark', value: failed, tone: 'warn' }, { label: 'Critical failure', value: crit, tone: 'bad' }], scored.length, 'scored')}</div><div class="card"><h3>Scorecard categories <small>share that kept full marks</small></h3>${bars(categoryRows)}</div><div class="card"><h3>Efficiency <small>share measured within expectations</small></h3>${bars(effRows)}</div></section>
${agentRows.length ? `<section class="card"><h3>Agents</h3><div class="table-wrap"><table><thead><tr><th>Agent</th><th class="n">Conversations</th><th class="n">Avg score</th><th class="n">Pass rate</th><th class="n">Critical</th><th class="n">Avg FRT</th><th class="n">Avg ART</th><th class="n">Avg AHT</th></tr></thead><tbody>${agentRows.map((row) => `<tr><td><b>${esc(row.name)}</b></td><td class="n">${row.n}</td><td class="n"><span class="pill ${toneOfScore(row.avg, '')}">${row.avg === null ? 'n/a' : `${Math.round(row.avg * 10) / 10}%`}</span></td><td class="n">${Math.round(row.pass)}%</td><td class="n">${row.crit}</td><td class="n">${fmtAvg(row.frt)}</td><td class="n">${fmtAvg(row.art)}</td><td class="n">${fmtAvg(row.aht)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}
<section class="toolbar" aria-label="Filter conversations"><input id="q" type="search" placeholder="Search by agent or conversation ID" aria-label="Search conversations" autocomplete="off"><div class="filters">${filters}</div><span class="count" id="count"></span></section>
<section id="list" style="display:flex;flex-direction:column;gap:14px">${cards}<p class="empty hidden" id="none">No conversations match these filters.</p></section>
</main><script>${SCRIPT}</script></body></html>`;
}
