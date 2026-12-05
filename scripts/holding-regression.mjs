import assert from 'node:assert/strict';
import { conversationTurns, deriveMetrics, isHoldingReply } from '../lib/audits.js';
import { liveChatEfficiency } from '../lib/scorecards.mjs';

const admins = [{ id: '7', name: 'Eva Wilson', email: 'eva@nextventures.io' }];
const client = { type: 'user', id: 'c1', name: 'Client' };
const agent = { type: 'admin', id: '7', name: 'Eva Wilson' };
const T = 1_700_000_000;
function chat(parts) {
  const conversation = { id: '1', created_at: T, source: { id: 's', body: '<p>My trade did not close, please help</p>', author: client, created_at: T },
    conversation_parts: { conversation_parts: parts.map((p, i) => ({ id: `p${i}`, created_at: T + p.at, part_type: p.type || 'comment', body: p.body ? `<p>${p.body}</p>` : '', author: p.author || agent, assigned_to: p.type === 'assignment' ? { id: '7' } : undefined })) } };
  const turns = conversationTurns(conversation, admins);
  return deriveMetrics(conversation, turns, '7', { supportLevel: 'standard', thresholds: { frtSeconds: 30, artSeconds: 90, ahtSeconds: 720 } });
}
const aht = (m) => liveChatEfficiency(m).find((row) => row.key === 'aht');

for (const text of ['Hello, welcome! Thank you so much for your patience, and we sincerely apologize for the delay. This is Eva. Let me take a look at your issue and get back to you.', 'I acknowledge your query.', 'I apologize for the delay.']) assert.ok(isHoldingReply(text), text);
for (const text of ['Could you please specify which trade ID you are referring to?', 'Your trade closed because the stop loss was hit at 14:02, so no action is needed.']) assert.ok(!isHoldingReply(text), text);

// A holding reply, then 19 minutes of silence, then the real question: the client waited too long.
const slow = chat([
  { at: 10, type: 'assignment', body: '', author: { type: 'admin', id: '7' } },
  { at: 20, body: 'Hello! Let me take a look at your issue and get back to you.' },
  { at: 1160, body: 'I apologize for the delay.' },
  { at: 1200, body: 'Could you please specify which trade ID you are referring to?' },
  { at: 1230, type: 'snoozed', body: '' }
]);
const slowAht = aht(slow);
assert.equal(slowAht.status, 'breach', 'a 19 minute wait behind a holding reply must breach AHT');
assert.ok(slowAht.reasons.some((reason) => /waited/.test(reason)), slowAht.reasons.join(' | '));

// Quick answer after a holding reply stays within limits.
const fast = chat([
  { at: 10, type: 'assignment', body: '', author: { type: 'admin', id: '7' } },
  { at: 20, body: 'Let me take a look and get back to you.' },
  { at: 200, body: 'Your trade was closed by the stop loss at 14:02, so nothing further is needed.' },
  { at: 230, type: 'snoozed', body: '' }
]);
assert.notEqual(aht(fast).status, 'breach', JSON.stringify(aht(fast).reasons));
// Agents read these pages: the wording must flag the wait without revealing how long is allowed.
const leaky = /\blimit\b|\btarget\b|\b12[ -]?min|\b6[ -]?min|\b12m\b|\b6m\b|\b720\b|\b360\b/i;
for (const text of [...slowAht.reasons, slowAht.detail]) assert.doesNotMatch(text, leaky, `AHT wording leaks an allowance: ${text}`);
assert.equal(slowAht.checks.some((c) => c.limit != null && c.seconds > c.limit), true, 'the flag itself is still tracked');
console.log('holding replies: delays now breach AHT');
