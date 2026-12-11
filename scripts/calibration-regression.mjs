import assert from 'node:assert/strict';
import { empathyPrecheck, liveChatEfficiency, applyScorecardEdit } from '../lib/scorecards.mjs';
import { criterionOf, snippetContext, assembleSnippet, finalInstruction, pendingVerdicts, generalise } from '../lib/auditSnippetDraft.mjs';

const msg = (speaker, text, extra = {}) => ({ at: 1, speaker, text, internalNote: false, staffEvent: false, ...extra });

// Empathy pre-check: the Leah Parker pattern (patience and cooperation are not empathy).
const noEmpathy = new Map([
  [1, msg('client', 'I tried to make a payment twice but it shows the wallet is suspended so how can I buy the challenge through usdt')],
  [2, msg('automation', 'I understand how frustrating it is to encounter a suspended wallet')],
  [3, msg('agent', 'Hello, welcome! This is Leah. Let me take a look at your query.')],
  [4, msg('agent', 'Thank you for your patience while I look into this for you.')],
  [5, msg('agent', 'Please clear your cache and cookies, reload the browser, and try to make the payment again.')],
  [6, msg('agent', 'Thank you for your cooperation. Please let me know if you need assistance with anything else.')]
]);
assert.match(empathyPrecheck(noEmpathy), /EMPATHY PRE-CHECK/, 'missing empathy must be flagged to the auditor');
const withApology = new Map(noEmpathy); withApology.set(4, msg('agent', 'I am sorry for the inconvenience this caused.'));
assert.equal(empathyPrecheck(withApology), '', 'an apology clears the pre-check');
const botOnly = new Map([[1, msg('client', 'My payment failed')], [2, msg('automation', 'Sorry about that')], [3, msg('agent', 'Please retry.')]]);
assert.match(empathyPrecheck(botOnly), /EMPATHY PRE-CHECK/, 'bot empathy does not count for the agent');
const plain = new Map([[1, msg('client', 'What are the trading hours for gold?')], [2, msg('agent', 'Gold trades Monday to Friday.')]]);
assert.equal(empathyPrecheck(plain), '', 'a plain question needs no empathy');
const noteOnly = new Map([[1, msg('client', 'My withdrawal was rejected')], [2, msg('agent', 'sorry, escalating', { internalNote: true })], [3, msg('agent', 'Please wait.')]]);
assert.match(empathyPrecheck(noteOnly), /EMPATHY PRE-CHECK/, 'private notes are not customer-facing empathy');

// One incident is counted once.
const wait = (extra) => liveChatEfficiency({ frtSeconds: 4, queryWindows: [{ startAt: 100, startId: 'a', endAt: 100 + 772, endId: 'e', holdAt: 104, holdId: 'h', investigation: false, outcome: 'agent replied', ...extra }], ahtCycles: [] }).find((metric) => metric.key === 'aht');
for (const extra of [{ fromAssignment: true }, {}]) {
  const aht = wait(extra);
  const flagged = aht.checks.filter((check) => check.limit !== null && check.seconds > check.limit);
  assert.equal(flagged.length, 1, 'a prompt holding reply and the final answer is one incident');
  assert.equal(flagged[0].outcome, 'follow-up after a holding reply');
  assert.equal(flagged[0].startAt, 104, 'the wait is counted from the first agent message');
}
const lateHold = wait({ holdAt: 100 + 400 });
assert.equal(lateHold.checks.filter((check) => check.limit !== null && check.seconds > check.limit).length, 2, 'a late holding reply is a separate issue from the late answer');
const assignedNoHold = liveChatEfficiency({ queryWindows: [{ startAt: 100, startId: 'a', endAt: 1500, endId: 'e', fromAssignment: true, outcome: 'agent replied' }], ahtCycles: [] }).find((metric) => metric.key === 'aht');
assert.equal(assignedNoHold.checks.filter((check) => check.limit !== null && check.seconds > check.limit).length, 0, 'the assignment wait belongs to First Response Time');

// Snippets.
const result = { track: 'live_chat', agentName: 'Leah Parker', scorecard: { track: 'live_chat', findings: [], unverifiedFindings: [], summary: { headline: 'ok' }, clusters: [{ key: 'etiquette', name: 'Conversation Etiquette', max: 15, earned: 15, failed: false, rootCauses: [] }, { key: 'efficiency', name: 'Efficiency Metrics', max: 25, earned: 0, failed: true, rootCauses: [] }], critical: { items: [], failed: false }, passMark: 0.9 } };
const criterion = criterionOf(result, 'etiquette');
assert.equal(criterion.name, 'Conversation Etiquette');
assert.ok(criterion.causes.some((cause) => cause.key === 'lack_of_empathy'));
const context = snippetContext(result, 'etiquette');
const draft = assembleSnippet(context, { toVerdict: 'failed', reason: 'Leah Parker 215476794487838 never apologised for the failed payment', parsed: { title: 'Leah Parker patience is not empathy', rule: 'Thanking for patience is not an apology when a payment failed.', appliesWhen: 'Client reports a failed payment and the agent only gives steps', doesNotApplyWhen: 'The agent already apologised', triggerTerms: ['failed payment', 'suspended wallet'] }, names: ['Leah Parker', 'Leah', 'Parker'] });
assert.ok(!/Leah|Parker|215476794487838/.test(`${draft.title} ${draft.body}`), 'snippets never carry names or ids');
assert.ok(draft.triggerTerms.includes('failed payment'));
const fallback = assembleSnippet(context, { toVerdict: 'met', reason: 'The agent did acknowledge the delay in the first reply', parsed: null });
assert.ok(fallback.body.startsWith('Rule:') && fallback.title.length > 0, 'a failed AI draft still yields a usable snippet');
const finalText = finalInstruction(context, 'failed', 'Rule: x'.repeat(10));
assert.match(finalText, /^AUDIT CORRECTION · Conversation Etiquette[^\n]*FAILED/, 'the saved text always carries the criterion and verdict');
assert.equal(finalInstruction(context, 'failed', finalText).split('AUDIT CORRECTION').length, 2, 'the header is never duplicated');
assert.equal(generalise('mail a@b.com about 12345678901'), 'mail about');

// Re-audit enforcement: the latest snippet decision wins, and only disagreements are re-applied.
const snippets = [{ metricKey: 'etiquette', verdict: 'failed', createdAt: '2026-12-09T01:00:00Z', id: 1 }, { metricKey: 'etiquette', verdict: 'met', createdAt: '2026-12-09T02:00:00Z', id: 2 }];
assert.equal(pendingVerdicts(result.scorecard, snippets).length, 0, 'the later "met" decision already matches');
const later = pendingVerdicts(result.scorecard, [snippets[0]]);
assert.equal(later.length, 1);
const edited = applyScorecardEdit(result.scorecard, { key: later[0].key, failed: later[0].failed, reason: 'Saved audit snippet applied', by: 'test' });
assert.equal(edited.clusters.find((cluster) => cluster.key === 'etiquette').failed, true);
assert.equal(pendingVerdicts(edited, [snippets[0]]).length, 0);

console.log('calibration regression passed');

// Late empathy is hinted; early empathy is not.
const late = new Map([[1, msg('client', 'My payout failed and I am still waiting')], [2, msg('agent', 'Hello, welcome!')], [3, msg('agent', 'Please send a screenshot.')], [4, msg('agent', 'Thank you for your patience.')], [5, msg('agent', 'I am sorry for the delay.')]]);
assert.match(empathyPrecheck(late), /only as reply 4/, 'empathy after the second reply is hinted');
const early = new Map([[1, msg('client', 'My payout failed')], [2, msg('agent', 'Hello!')], [3, msg('agent', 'I am sorry about that, let me check.')]]);
assert.equal(empathyPrecheck(early), '', 'empathy by the second reply is fine');
console.log('late-empathy checks passed');

// A rule the owner taught ("approved") stays live: editing it never switches it off and saving never re-verifies it.
import { readFileSync } from 'node:fs';
const apiSrc = readFileSync(new URL('../pages/api/audits.js', import.meta.url), 'utf8');
assert.ok(apiSrc.includes("!['verified','approved'].includes(metadata.verification)"), 'approved snippets are not deactivated on save');
assert.ok(apiSrc.includes("current.metadata.verification !== 'approved' && metadata.instruction !== current.metadata.instruction"), 'editing an approved rule keeps it approved');
assert.ok(apiSrc.includes("keepTaught"), 'the optional FAQ check never pauses a taught rule');
assert.ok(/conversation: String\(transcript\)/.test(readFileSync(new URL('../lib/auditSnippetDraft.mjs', import.meta.url), 'utf8')), 'the draft prompt carries the conversation');
const verdictSrc = readFileSync(new URL('../components/ScorecardVerdict.js', import.meta.url), 'utf8');
assert.ok(verdictSrc.includes('disabled={!valid || busy}') && verdictSrc.includes('Reading the conversation'), 'Teach the AI needs the note first and shows progress while drafting');
console.log('taught-rule checks passed');
