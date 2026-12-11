import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TRACKS, PROMPT_TEXT_DEFAULTS, buildScorecardPrompt, buildVerifyPrompt, effectivePrompt, SCORECARD_SYSTEM, VERIFY_SYSTEM } from '../lib/scorecards.mjs';
import { promptCatalog, sanitizeOverrides, previewPrompt, loadPromptConfig, savePromptConfig, promptTag, MAX_PROMPT_CHARS, PROMPT_SETTING_KEY } from '../lib/auditPromptConfig.mjs';

const empty = { system: {}, causes: {} };
const base = (overrides) => buildScorecardPrompt({ track: 'live_chat', targetToken: '[A]', transcriptText: '#1 CLIENT: hi', overrides });

// Defaults are untouched when nothing is saved.
assert.equal(base(null), base(empty), 'empty overrides change nothing');
assert.equal(SCORECARD_SYSTEM, PROMPT_TEXT_DEFAULTS.auditorSystem);
assert.equal(VERIFY_SYSTEM, PROMPT_TEXT_DEFAULTS.verifierSystem);
assert.ok(base(null).includes('RULES: Mark a root cause only when the transcript clearly shows it'));
assert.ok(PROMPT_TEXT_DEFAULTS.verifierRules.includes('"confirmed"') && PROMPT_TEXT_DEFAULTS.verifierRules.includes('"unsupported"'));

// The catalog lists every root cause the prompt contains, and nothing else.
const catalog = promptCatalog();
for (const track of catalog.tracks) {
  const prompt = buildScorecardPrompt({ track: track.key, targetToken: '[A]', transcriptText: '' });
  for (const group of track.groups) for (const cause of group.causes) assert.ok(prompt.includes(cause.key), `${track.key}:${cause.key} is in the prompt`);
}
assert.equal(catalog.system.length, 5);

// Edits reach the auditor and the second review; keys and scoring text are untouched.
const edit = sanitizeOverrides({ causes: { 'live_chat:lack_of_empathy': { identify: 'CUSTOM DEFINITION about empathy that is long enough.', boundary: 'CUSTOM EXCEPTION.' } }, system: { rules: 'CUSTOM RULES: mark only what is clearly shown in the transcript, never guess.' } });
assert.ok(edit.ok, JSON.stringify(edit.errors));
const edited = base(edit.overrides);
assert.ok(edited.includes('CUSTOM DEFINITION about empathy') && edited.includes('Boundary: CUSTOM EXCEPTION.') && edited.includes('RULES: CUSTOM RULES'));
assert.ok(edited.includes('lack_of_empathy') && edited.includes('OUTPUT: one JSON object only'), 'keys and output format stay in code');
assert.ok(!edited.includes('Only the TARGET agent\'s own words count: an apology'), 'the default definition is replaced');
const finding = [{ cluster: 'etiquette', rootCause: 'lack_of_empathy', clusterName: 'E', rootCauseLabel: 'L', evidence: [{ quote: 'hi' }], what: 'x', critical: false, sources: [] }];
const review = buildVerifyPrompt({ track: 'live_chat', findings: finding, transcriptText: '#1', overrides: edit.overrides });
assert.ok(review.includes('CRITERION: CUSTOM DEFINITION') && review.includes('BOUNDARY: CUSTOM EXCEPTION.'), 'second review judges against the edited criterion');
assert.ok(review.includes('OUTPUT: {"verdicts"'), 'second review answer format stays in code');
// Another track is not affected by a live_chat edit.
assert.ok(!buildScorecardPrompt({ track: 'email', targetToken: '[A]', transcriptText: '', overrides: edit.overrides }).includes('CUSTOM DEFINITION'));

// Unedited text is dropped, so later code improvements still flow.
const unchanged = sanitizeOverrides({ causes: { 'live_chat:lack_of_empathy': { identify: TRACKS.live_chat.clusters[0].rootCauses[0].identify } }, system: { rules: PROMPT_TEXT_DEFAULTS.rules } });
assert.ok(unchanged.ok && unchanged.changed === 0 && !Object.keys(unchanged.overrides.causes).length);

// Guard rails: nothing that could break the logic is accepted.
const bad = (raw, pattern) => { const r = sanitizeOverrides(raw); assert.ok(!r.ok && pattern.test(r.errors[0].message), `${JSON.stringify(raw).slice(0, 60)} -> ${r.errors[0]?.message}`); };
bad({ causes: { 'live_chat:lack_of_empathy': { identify: 'too short' } } }, /too short/);
bad({ causes: { 'live_chat:lack_of_empathy': { identify: '' } } }, /too short/);
bad({ causes: { 'live_chat:nonsense': { identify: 'x'.repeat(50) } } }, /Unknown root cause/);
bad({ causes: { 'live_chat:escalation_failure': { identify: 'x'.repeat(50) } } }, /checked by people/);
bad({ system: { verifierRules: 'Decide for each finding whether it stands, and answer with the verdict. ' + 'x'.repeat(60) } }, /five verdict words/);
bad({ system: { auditorSystem: 'You are an auditor. Answer in plain sentences about the conversation and nothing else.' } }, /JSON/);
bad({ system: { rules: 'short' } }, /too short/);
bad({ system: { rules: 'x'.repeat(3100) } }, /too long/);
const huge = {}; for (const group of catalog.tracks[0].groups) for (const cause of group.causes) if (!cause.manual) huge[cause.id] = { identify: 'y'.repeat(2000) };
const oversize = sanitizeOverrides({ causes: huge }); assert.ok(!oversize.ok && oversize.errors.some((e) => e.field === 'size'), 'an oversized prompt is refused');
assert.ok(buildScorecardPrompt({ track: 'live_chat', targetToken: '[A]', transcriptText: '' }).length < MAX_PROMPT_CHARS);

// Preview returns both prompts.
const preview = previewPrompt('live_chat', edit.overrides);
assert.ok(preview.scorecard.includes('CUSTOM DEFINITION') && preview.review.includes('For each finding decide'));

// Saving, versions, conflicts, history and tolerant loading.
const store = new Map();
const sb = { from: () => ({
  select: () => ({ eq: (_c, key) => ({ maybeSingle: async () => ({ data: store.has(key) ? { value: store.get(key) } : null, error: null }) }) }),
  upsert: async (row) => { store.set(row.key, row.value); return { error: null }; }
}) };
const first = await loadPromptConfig(sb, { fresh: true });
assert.equal(first.version, 0); assert.equal(promptTag(first), 'default');
const v1 = await savePromptConfig(sb, { overrides: edit.overrides, note: 'tighten empathy', by: 'owner', baseVersion: 0 });
assert.equal(v1.version, 1); assert.equal(promptTag(v1), 'p1'); assert.equal(v1.history.length, 1); assert.equal(v1.history[0].version, 0);
const loaded = await loadPromptConfig(sb, { fresh: true });
assert.equal(loaded.version, 1); assert.equal(loaded.overrides.causes['live_chat:lack_of_empathy'].boundary, 'CUSTOM EXCEPTION.');
await assert.rejects(() => savePromptConfig(sb, { overrides: edit.overrides, baseVersion: 0 }), (e) => e.status === 409, 'a stale editor cannot overwrite a newer save');
await assert.rejects(() => savePromptConfig(sb, { overrides: { causes: { 'live_chat:lack_of_empathy': { identify: 'no' } } }, baseVersion: 1 }), (e) => e.status === 400 && e.errors?.length > 0, 'invalid text is never stored');
assert.equal((await loadPromptConfig(sb, { fresh: true })).version, 1, 'a rejected save changes nothing');
const v2 = await savePromptConfig(sb, { overrides: empty, baseVersion: 1 });
assert.equal(v2.version, 2); assert.equal(v2.history[0].version, 1); assert.equal(Object.keys(v2.overrides.causes).length, 0);
store.set(PROMPT_SETTING_KEY, '{not json');
const damaged = await loadPromptConfig(sb, { fresh: true });
assert.equal(damaged.version, 0, 'a damaged setting falls back to the built-in prompt instead of failing audits');

// Wiring: audits read the saved prompt, the cache key changes with it, and only owners can reach the endpoints.
const audit = fs.readFileSync(new URL('../lib/scorecardAudit.js', import.meta.url), 'utf8');
assert.ok(/loadPromptConfig\(sb\)/.test(audit) && /overrides/.test(audit) && /prompt: promptVersion/.test(audit) && /promptVersion: outcome\.promptVersion/.test(audit));
assert.ok(/effectivePrompt\(overrides\)\.auditorSystem/.test(audit) && /effectivePrompt\(overrides\)\.verifierSystem/.test(audit));
const api = fs.readFileSync(new URL('../pages/api/audits.js', import.meta.url), 'utf8');
assert.ok(/action === 'get-prompt-config' \|\| action === 'save-prompt-config' \|\| action === 'preview-prompt'/.test(api));
assert.ok(/access\.external \|\| !canManageAudits\(access\)\) return res\.status\(403\)\.json\(\{ error: 'Only Faiyaz or the master admin can view or edit the audit prompt/.test(api));
const page = fs.readFileSync(new URL('../pages/audits.js', import.meta.url), 'utf8');
assert.ok(/settings-prompt/.test(page) && /AuditPromptEditor/.test(page));
console.log('prompt config regression passed');
