// An agent who sends the same substantive reply more than once is marked by the system, every time.
import assert from 'node:assert/strict';
import { addRepeatedReplyFinding, repeatedReplyFindings, assembleScorecard, efficiencySection } from '../lib/scorecards.mjs';

const msg = (speaker, text, at, extra = {}) => ({ speaker, text, at, internalNote: false, staffEvent: false, ...extra });
const refsOf = (list) => new Map(list.map((m, i) => [i + 1, m]));
const empty = () => ({ findings: [], rejected: [], manual: [], flags: [], manualReviewReasons: [], confidence: 80, summary: { headline: '', strengths: [], coaching: [] } });

// Case 1: the same holding reply twice, with other messages between.
const holding = 'Thank you for your patience while I look into this for you.';
const a = refsOf([msg('client', 'Hello, thanks', 1), msg('agent', holding, 2), msg('agent', 'Please provide a screenshot of your payout section.', 3), msg('client', 'here', 4), msg('agent', holding, 5), msg('agent', 'You will have to maintain the 20% rule.', 6)]);
const found = repeatedReplyFindings(a, 'live_chat');
assert.ok(found, 'repeated holding reply is found');
assert.equal(found.cluster, 'generic'); assert.equal(found.rootCause, 'unpersonalized_template');
assert.deepEqual(found.evidence.map((e) => e.ref), [2, 5]);
assert.ok(found.evidence.every((e) => e.verified && e.speaker === 'agent'));

// Case 2: a long pasted reply, second copy slightly different (links reformatted).
const long = 'For further clarification regarding your case, please contact the Trading Ethics & Standards Team at tradingethics@fundednext.com, as they handle these matters exclusively.';
const b = refsOf([msg('agent', long, 1), msg('client', 'which team', 2), msg('agent', long.replace('Team at', 'Team at (mailto:x)'), 3)]);
assert.ok(repeatedReplyFindings(b, 'live_chat'), 'near-identical repeat is found');

// Not a repeat: greetings and help offers, short replies, other speakers, internal notes, different content.
const c = refsOf([msg('agent', 'Is there anything else I can help you with today?', 1), msg('agent', 'Is there anything else I can help you with today?', 2), msg('agent', 'Sure, one moment', 3), msg('agent', 'Sure, one moment', 4),
  msg('client', long, 5), msg('client', long, 6), msg('other-agent', long, 7), msg('other-agent', long, 8),
  msg('agent', long, 9, { internalNote: true }), msg('agent', long, 10, { internalNote: true }),
  msg('agent', 'Your payout request was approved and should reach your wallet within one day.', 11), msg('agent', 'Your KYC document was rejected because the photo was blurry, please upload again.', 12)]);
assert.equal(repeatedReplyFindings(c, 'live_chat'), null, 'greetings, short, non-agent and distinct replies are ignored');

// It joins the scorecard: the Generic cluster fails, others are untouched, and a model finding is not duplicated.
const validated = addRepeatedReplyFinding(empty(), a, 'live_chat');
assert.equal(validated.findings.length, 1);
const card = assembleScorecard({ track: 'live_chat', validated, efficiency: efficiencySection('live_chat', []) });
const generic = card.clusters.find((cluster) => cluster.key === 'generic');
assert.ok(generic.failed && generic.earned === 0, 'generic cluster fails');
assert.ok(card.clusters.filter((cluster) => cluster.key !== 'generic' && cluster.key !== 'efficiency').every((cluster) => !cluster.failed), 'no other cluster changes');
assert.equal(card.critical.failed, false);
const already = { ...empty(), findings: [{ cluster: 'generic', rootCause: 'unpersonalized_template', critical: false, evidence: [] }] };
assert.equal(addRepeatedReplyFinding(already, a, 'live_chat').findings.length, 1, 'no double marking');
assert.equal(addRepeatedReplyFinding(empty(), c, 'live_chat').findings.length, 0, 'clean conversation unchanged');
for (const track of ['email', 'pstf']) assert.doesNotThrow(() => repeatedReplyFindings(a, track));
console.log('repeat regression: passed');
