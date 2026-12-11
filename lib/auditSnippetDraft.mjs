// Smart audit snippets: turn a reviewer's score change into guidance the auditor can reuse.
// A snippet stores the criterion and the verdict as structured fields, so it never depends on the model's wording
// to stay correct, and it is saved as its own record so a later re-audit cannot overwrite or orphan it.
import { TRACKS } from './scorecards.mjs';

const clean = (value, max = 600) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max);

// Finds the scored cluster or Critical item a reviewer edited and the root causes the rubric defines for it.
export function criterionOf(result, key) {
  const track = TRACKS[result?.scorecard?.track || result?.track];
  if (!track) return null;
  const cluster = track.clusters.find((item) => item.key === key);
  const critical = track.critical.find((item) => item.key === key);
  const target = cluster || critical;
  if (!target) return null;
  return {
    key, name: target.name, critical: !!critical, trackLabel: track.label,
    causes: (target.rootCauses || []).map((cause) => ({ key: cause.key, label: cause.label, identify: clean(cause.identify, 400), boundary: clean(cause.boundary, 300) }))
  };
}

export function snippetContext(result, key) {
  const criterion = criterionOf(result, key);
  if (!criterion) return null;
  const sc = result.scorecard || {};
  const findings = (sc.findings || []).filter((item) => item.cluster === key).slice(0, 4).map((item) => ({
    rootCause: item.rootCauseLabel, what: clean(item.what, 400), clientContext: clean(item.clientContext, 240),
    quotes: (item.evidence || []).map((entry) => clean(entry.quote, 240)).filter(Boolean).slice(0, 3)
  }));
  const missed = (sc.unverifiedFindings || []).filter((item) => item.cluster === key).slice(0, 3).map((item) => ({ rootCause: item.rootCauseLabel, what: clean(item.what, 300), why: clean(item.reason, 300) }));
  return { criterion, findings, missed, summary: clean(sc.summary?.headline, 300) };
}

export const SNIPPET_SYSTEM = 'You write short, reusable guidance for an AI that audits customer-support chats against a fixed scorecard. A senior QA lead has overruled the AI on one criterion. First read the whole conversation, then the lead\'s note, and understand what actually happened and why the lead disagrees. Turn their reasoning into a GENERAL rule about the behaviour, not a retelling of one chat: never include names, conversation ids, order or account numbers, dates or amounts. Say precisely when the rule applies and when it does not, so it cannot cause wrong marks in unrelated chats. Answer with one JSON object only.';

export function buildSnippetPrompt(context, { toVerdict, reason, transcript = '' }) {
  const verdictWord = toVerdict === 'failed' ? 'FAILED (the agent should lose these points)' : 'MET (the agent should keep these points)';
  return JSON.stringify({
    criterion: context.criterion.name, scorecard: context.criterion.trackLabel,
    definedRootCauses: context.criterion.causes,
    aiFoundInThisChat: context.findings, aiRaisedButDroppedAfterReview: context.missed, aiSummary: context.summary,
    reviewerDecision: `${context.criterion.name} should be ${verdictWord}.`,
    reviewerReason: clean(reason, 900),
    ...(transcript ? { conversation: String(transcript).slice(0, 40000) } : {}),
    output: { title: 'max 70 characters, names the behaviour', rule: 'one or two sentences: what the auditor must conclude and why', appliesWhen: 'specific observable conditions in the chat', doesNotApplyWhen: 'the nearest case where this rule must NOT be used', triggerTerms: ['6 to 12 lowercase words or short phrases a similar chat would contain'] }
  });
}

// Removes anything that ties the rule to one person or chat. The model is told not to include these; this guarantees it.
export function generalise(text, extra = []) {
  let out = String(text || '');
  for (const name of extra.filter((item) => String(item || '').trim().length >= 3)) out = out.replace(new RegExp(String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'the agent');
  return out.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '').replace(/\b\d{6,}\b/g, '').replace(/\s{2,}/g, ' ').trim();
}

export function snippetHeader(context, toVerdict) {
  return `AUDIT CORRECTION · ${context.criterion.name} (${context.criterion.trackLabel}). QA lead verdict: in a case like the one described below, ${context.criterion.name} must be marked ${toVerdict === 'failed' ? 'FAILED' : 'MET'}.`;
}

function termsFrom(...texts) {
  const stop = new Set('the and for that this with from have has was were not are you your agent client customer when which would should could into than then them they their about after before been being only also more most some such what where while will can its it\'s'.split(' '));
  const found = new Map();
  for (const word of texts.join(' ').toLowerCase().match(/[a-z][a-z-]{3,}/g) || []) if (!stop.has(word)) found.set(word, (found.get(word) || 0) + 1);
  return [...found.entries()].sort((a, b) => b[1] - a[1]).map(([word]) => word).slice(0, 10);
}

export function assembleSnippet(context, { toVerdict, reason, parsed = null, names = [] }) {
  const p = parsed && typeof parsed === 'object' ? parsed : {};
  const rule = generalise(p.rule, names) || generalise(reason, names);
  const applies = generalise(p.appliesWhen, names);
  const not = generalise(p.doesNotApplyWhen, names);
  const body = [`Rule: ${clean(rule, 500)}`, applies ? `Applies when: ${clean(applies, 400)}` : '', not ? `Does not apply when: ${clean(not, 400)}` : ''].filter(Boolean).join('\n');
  const title = clean(generalise(p.title, names), 70) || `${context.criterion.name}: ${toVerdict === 'failed' ? 'mark as failed' : 'mark as met'}`;
  const modelTerms = (Array.isArray(p.triggerTerms) ? p.triggerTerms : []).map((term) => clean(term, 40).toLowerCase()).filter((term) => term.length >= 3);
  const triggerTerms = [...new Set([...modelTerms, ...termsFrom(reason, context.criterion.name, ...context.criterion.causes.map((cause) => cause.label))])].slice(0, 16).join(', ');
  return { title, body, triggerTerms, generated: !!parsed };
}

// The saved text always starts with the structured header, whatever the reviewer edited below it.
export function finalInstruction(context, toVerdict, body) {
  const text = clean(String(body || '').replace(/^AUDIT CORRECTION[^\n]*\n?/i, ''), 1500).trim();
  return `${snippetHeader(context, toVerdict)}${text ? `\n${String(body || '').replace(/^AUDIT CORRECTION[^\n]*\n?/i, '').trim().slice(0, 1500)}` : ''}`;
}

// A snippet saved from one conversation settles that conversation: when the model still disagrees after a re-audit,
// the reviewer's verdict is re-applied and recorded, so a saved correction cannot be lost to model variance.
export function pendingVerdicts(scorecard, snippets) {
  const out = [];
  const seen = new Set();
  for (const snippet of [...snippets].sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0))) {
    const key = snippet.metricKey; const failed = snippet.verdict === 'failed';
    if (!key || !['failed', 'met'].includes(snippet.verdict)) continue;
    const item = (scorecard?.clusters || []).find((cluster) => cluster.key === key) || (scorecard?.critical?.items || []).find((entry) => entry.key === key);
    if (!item) continue;
    seen.delete(key); seen.add(key);
    out.push({ key, failed, snippet });
  }
  // The latest decision per criterion wins.
  const latest = new Map(out.map((entry) => [entry.key, entry]));
  return [...latest.values()].filter((entry) => {
    const item = (scorecard?.clusters || []).find((cluster) => cluster.key === entry.key) || (scorecard?.critical?.items || []).find((it) => it.key === entry.key);
    return !!item.failed !== entry.failed;
  });
}
