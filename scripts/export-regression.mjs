// Scorecard batches must export scorecard data (not the old Quality / Efficiency / Process columns),
// and no export may reveal the AHT allowance.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { auditCsv, auditHtml } from '../lib/audits.js';
import { TRACKS } from '../lib/scorecards.mjs';

const track = TRACKS.live_chat;
const finding = { cluster: 'etiquette', clusterName: 'Conversation Etiquette', critical: false, rootCause: 'rude', rootCauseLabel: 'Dismissive tone', what: 'The agent brushed the client off, with a comma, and "quotes".', why: 'It leaves the client feeling ignored.', recommendation: 'Acknowledge the concern first.', sourceQuote: 'Just wait for it', evidence: [{ verified: true, speaker: 'agent', quote: 'Just wait for it' }], sources: [] };
const clusters = (failKey) => track.clusters.map((c) => ({ key: c.key, name: c.name, max: c.max, earned: c.key === failKey ? 0 : c.max, failed: c.key === failKey, deterministic: !!c.deterministic, rootCauses: c.deterministic ? [] : [{ key: 'rude', label: 'Dismissive tone', marked: c.key === failKey, findings: c.key === failKey ? [finding] : [] }] }));
const eff = (ahtStatus, reasons = []) => ({ status: ahtStatus === 'breach' ? 'breach' : 'hit', metrics: [
  { key: 'frt', label: 'First Response Time', status: 'hit', value: 14, target: 30 },
  { key: 'art', label: 'Average Response Time', status: 'hit', value: 52, target: 90 },
  { key: 'aht', label: 'Average Handling Time', status: ahtStatus, value: 510, target: 720, targetWrap: 360, reasons }] });
const make = (id, outcome, total, extra = {}) => ({ id, status: 'completed', jobId: '77', conversationId: `2154770${id}`, conversationDate: '2026-12-02T05:00:00Z', createdAt: '2026-12-03T08:00:00Z', agentName: id % 2 ? 'Samy Zayn' : 'Ava Lin', model: 'gemini', rubricVersion: 'r9',
  reportTurns: [{ kind: 'client', authorName: 'Client', at: 1764650000, body: 'Is my KYC done?' }, { kind: 'agent', authorName: 'Samy Zayn', at: 1764650060, body: 'Just wait for it, please.' }],
  scorecard: { version: 2, track: 'live_chat', trackLabel: 'L1 · Live Chat', passMark: 0.9, total, totalPoints: Math.round(total * 100), maxPoints: 100, outcome, passed: outcome === 'pass', critical: { failed: outcome === 'critical_fail', items: track.critical.map((c, i) => ({ key: c.key, name: c.name, failed: outcome === 'critical_fail' && i === 0, rootCauses: [] })) }, clusters: clusters(outcome === 'pass' ? '' : 'etiquette'), efficiency: eff('hit'), summary: { headline: 'A short headline.', strengths: ['Polite'], coaching: ['Acknowledge first'] }, flags: [], manualReview: false, manualReviewReasons: [], confidence: 88, ...extra } });
const results = [make(1, 'pass', 1), make(2, 'fail', 0.75),
  make(3, 'critical_fail', 0, { efficiency: eff('breach', ['Investigation status was enabled late by 4m 2s', 'The client waited 14m 3s for a real answer (limit 12m).']), flags: [{ key: 'f1', label: 'Chargeback threat', reason: 'Client threatened a dispute.' }], manualReview: true, manualReviewReasons: ['Low confidence'] }),
  { id: 4, status: 'failed', conversationId: '999', agentName: 'Ava Lin', error: 'Model timed out' }];

const summary = auditCsv(results, false); const detailed = auditCsv(results, true);
const rows = (csv) => csv.replace(/^﻿/, '').split('\r\n');
const cols = (line) => { const out = []; let cur = ''; let q = false; for (let i = 0; i < line.length; i += 1) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
for (const [label, csv] of [['summary', summary], ['detailed', detailed]]) {
  const lines = rows(csv); const width = cols(lines[0]).length;
  assert.equal(lines.length, 5, `${label}: header plus one row per result`);
  lines.forEach((line, i) => assert.equal(cols(line).length, width, `${label}: row ${i} has ${cols(line).length} columns, expected ${width}`));
}
const head = cols(rows(summary)[0]);
for (const name of ['Score %', 'Result', 'Critical Failures', 'Conversation Etiquette (out of 15)', 'FRT (seconds)', 'AHT Status', 'Flags', 'Manual Review Reasons']) assert.ok(head.includes(name), `summary has ${name}`);
for (const old of ['Quality', 'Efficiency', 'Complexity', 'Final Score', 'Main Issue']) assert.ok(!head.includes(old), `summary no longer has the old ${old} column`);
const dHead = cols(rows(detailed)[0]);
assert.ok(dHead.some((h) => h.startsWith('Critical: ')) && dHead.includes('Conversation Etiquette Findings') && dHead.includes('Efficiency Notes'), 'detailed has per-check columns');
const crit = cols(rows(summary)[3]);
assert.equal(crit[head.indexOf('Result')], 'Critical failure'); assert.equal(crit[head.indexOf('Score %')], '0');
assert.equal(crit[head.indexOf('AHT Status')], 'Breached');
const failedRow = cols(rows(detailed)[2]);
assert.match(failedRow[dHead.indexOf('Conversation Etiquette Findings')], /Dismissive tone: The agent brushed/);
assert.match(rows(summary)[4], /Model timed out/);

const html = auditHtml({ id: '77', createdAt: '2026-12-03T08:00:00Z' }, results);
for (const needle of ['Conversation QA Audit', 'Outcome mix', 'Scorecard categories', 'Critical failure', 'Chargeback threat', '<mark', 'id="q"']) assert.ok(html.includes(needle), `html has ${needle}`);
assert.ok(!/Final score|Process &amp; Judgment|AHT verification ledger/.test(html), 'html no longer uses the old layout');
const leaky = /limit 12m|12[ -]minute|\b6[ -]minute|\(limit|Target 12m|Target 6m|\b720\b|\b360\b/i;
assert.doesNotMatch(html, leaky, 'html must not reveal the AHT allowance');
assert.doesNotMatch(detailed + summary, leaky, 'csv must not reveal the AHT allowance');
assert.match(html, /received the automatic &quot;still with us\?&quot; reminder/);
if (process.env.EXPORT_SAMPLE) writeFileSync(process.env.EXPORT_SAMPLE, html);

// Old-format batches keep the old exports.
const legacy = [{ status: 'completed', conversationId: '1', agentName: 'A', audit: { quality: 8, efficiency: 9, complexity: 7, finalScore: 8, primaryIssue: 'x', resolutionStatus: 'Pass', coachingActions: [] }, metrics: {} }];
assert.match(auditCsv(legacy, false), /Quality,Efficiency,Complexity,Final Score/);
console.log('export regression: scorecard CSV and HTML passed');
