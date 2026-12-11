// Editable audit prompt. The audit owner can reword what the AI auditor reads; the structure the code depends on
// (root-cause keys, scoring, JSON output, evidence rules) is never stored here, so an edit cannot break scoring.
import { TRACKS, PROMPT_TEXT_DEFAULTS, buildScorecardPrompt, buildVerifyPrompt } from './scorecards.mjs';

export const PROMPT_SETTING_KEY = 'audit_prompt_config_v1';
const HISTORY_LIMIT = 20;
const CACHE_MS = 15000;
export const MAX_PROMPT_CHARS = 18000;

export const SYSTEM_FIELDS = [
  { key: 'auditorSystem', label: 'Auditor role', hint: 'The standing instruction the first AI auditor receives.', min: 40, max: 1500, must: [/json/i], mustText: 'must still say the answer is one JSON object' },
  { key: 'rules', label: 'General marking rules', hint: 'How strict to be, how findings are counted and what to ignore.', min: 40, max: 3000, must: [], mustText: '' },
  { key: 'flags', label: 'Manager flags', hint: 'What deserves a manager flag (never a deduction).', min: 40, max: 3000, must: [], mustText: '' },
  { key: 'verifierSystem', label: 'Second review role', hint: 'The standing instruction for the AI that double-checks every finding.', min: 40, max: 1500, must: [/json/i], mustText: 'must still say the answer is one JSON object' },
  { key: 'verifierRules', label: 'Second review decision rules', hint: 'How the second review chooses confirmed, consistent, corrected, incomplete or unsupported.', min: 80, max: 4500, must: [/confirmed/, /consistent/, /corrected/, /incomplete/, /unsupported/], mustText: 'must keep the five verdict words: confirmed, consistent, corrected, incomplete, unsupported' }
];

const norm = (value) => String(value ?? '').replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
const same = (a, b) => norm(a).replace(/\s+/g, ' ') === norm(b).replace(/\s+/g, ' ');

// Everything the editor shows, straight from the code defaults.
export function promptCatalog() {
  const tracks = Object.values(TRACKS).map((track) => {
    const groups = [];
    for (const item of track.critical || []) groups.push({ key: item.key, name: item.name, critical: true, causes: item.rootCauses.map((cause) => ({ id: `${track.key}:${cause.key}`, key: cause.key, label: cause.label, identify: cause.identify, boundary: cause.boundary || '', manual: cause.verify === 'manual', needsSource: cause.verify === 'kb' })) });
    for (const cluster of track.clusters || []) {
      if (cluster.deterministic) continue;
      groups.push({ key: cluster.key, name: cluster.name, max: cluster.max, critical: false, causes: cluster.rootCauses.map((cause) => ({ id: `${track.key}:${cause.key}`, key: cause.key, label: cause.label, identify: cause.identify, boundary: cause.boundary || '', manual: cause.verify === 'manual', needsSource: cause.verify === 'kb' })) });
    }
    return { key: track.key, label: track.label, groups };
  });
  return { tracks, system: SYSTEM_FIELDS.map((field) => ({ key: field.key, label: field.label, hint: field.hint, min: field.min, max: field.max, text: PROMPT_TEXT_DEFAULTS[field.key] })) };
}

function causeIndex() {
  const index = new Map();
  for (const track of promptCatalog().tracks) for (const group of track.groups) for (const cause of group.causes) index.set(cause.id, cause);
  return index;
}

// Returns { ok, overrides, errors }. Only text that differs from the code default is kept, so later improvements to
// fields that were never edited still flow through.
export function sanitizeOverrides(raw) {
  const errors = []; const out = { system: {}, causes: {} };
  const input = raw && typeof raw === 'object' ? raw : {};
  for (const field of SYSTEM_FIELDS) {
    const value = input.system?.[field.key];
    if (value === undefined || value === null) continue;
    const text = norm(value);
    if (same(text, PROMPT_TEXT_DEFAULTS[field.key])) continue;
    if (text.length < field.min) { errors.push({ field: `system.${field.key}`, message: `${field.label} is too short (at least ${field.min} characters). Use Reset to go back to the default.` }); continue; }
    if (text.length > field.max) { errors.push({ field: `system.${field.key}`, message: `${field.label} is too long (${text.length} of ${field.max} characters).` }); continue; }
    const missing = field.must.find((pattern) => !pattern.test(text));
    if (missing) { errors.push({ field: `system.${field.key}`, message: `${field.label} ${field.mustText}.` }); continue; }
    out.system[field.key] = text;
  }
  const index = causeIndex();
  for (const [id, edit] of Object.entries(input.causes && typeof input.causes === 'object' ? input.causes : {})) {
    const base = index.get(id);
    if (!base) { errors.push({ field: `causes.${id}`, message: `Unknown root cause ${id}.` }); continue; }
    if (base.manual) { errors.push({ field: `causes.${id}`, message: `${base.label} is checked by people and cannot be edited.` }); continue; }
    const entry = {};
    if (edit && edit.identify !== undefined && edit.identify !== null) {
      const text = norm(edit.identify);
      if (!same(text, base.identify)) {
        if (text.length < 15) errors.push({ field: `causes.${id}.identify`, message: `"${base.label}": the definition is too short (at least 15 characters). Use Reset to go back to the default.` });
        else if (text.length > 2200) errors.push({ field: `causes.${id}.identify`, message: `"${base.label}": the definition is too long (${text.length} of 2200 characters).` });
        else entry.identify = text;
      }
    }
    if (edit && edit.boundary !== undefined && edit.boundary !== null) {
      const text = norm(edit.boundary);
      if (!same(text, base.boundary)) {
        if (text.length > 1600) errors.push({ field: `causes.${id}.boundary`, message: `"${base.label}": the exceptions text is too long (${text.length} of 1600 characters).` });
        else entry.boundary = text;
      }
    }
    if (Object.keys(entry).length) out.causes[id] = entry;
  }
  if (!errors.length) {
    // The full prompt must stay a sensible size for every scorecard type.
    for (const track of Object.keys(TRACKS)) {
      const length = buildScorecardPrompt({ track, targetToken: '[AGENT]', transcriptText: '', overrides: out }).length;
      if (length > MAX_PROMPT_CHARS) errors.push({ field: 'size', message: `The ${TRACKS[track].label} prompt would be ${length.toLocaleString('en-US')} characters, over the ${MAX_PROMPT_CHARS.toLocaleString('en-US')} limit. Shorten some text.` });
    }
  }
  return { ok: !errors.length, overrides: out, errors, changed: Object.keys(out.system).length + Object.keys(out.causes).length };
}

// The assembled text for one scorecard type with a draft applied, for the live preview.
export function previewPrompt(track, overrides) {
  const trackKey = TRACKS[track] ? track : 'live_chat';
  const scorecard = buildScorecardPrompt({ track: trackKey, targetToken: '[TARGET_AGENT]', conversationAt: '(conversation time)', evidenceText: '(live knowledge evidence is added here for each audit)', transcriptText: '(the redacted conversation transcript is added here)', efficiencySummary: '(measured FRT, ART and AHT are added here)', brandRules: [], overrides });
  const sample = [{ cluster: TRACKS[trackKey].clusters.find((c) => !c.deterministic)?.key, rootCause: TRACKS[trackKey].clusters.find((c) => !c.deterministic)?.rootCauses?.[0]?.key, clusterName: '(group)', rootCauseLabel: '(root cause)', evidence: [{ quote: '(agent words)' }], what: '(what the auditor claims)', critical: false, sources: [] }];
  const review = buildVerifyPrompt({ track: trackKey, findings: sample, transcriptText: '(the redacted conversation transcript is added here)', overrides });
  return { scorecard, review };
}

// ---------------------------------------------------------------------------
// Storage (settings table). Reads never throw: an audit must keep working on the code defaults.
// ---------------------------------------------------------------------------
let cache = null;
const empty = () => ({ version: 0, overrides: { system: {}, causes: {} }, updatedAt: null, updatedBy: '', note: '', history: [] });

function parse(value) {
  try {
    const stored = JSON.parse(value || '{}');
    const checked = sanitizeOverrides(stored.overrides);
    return { version: Number(stored.version) || 0, overrides: checked.overrides, updatedAt: stored.updatedAt || null, updatedBy: stored.updatedBy || '', note: stored.note || '', history: Array.isArray(stored.history) ? stored.history.slice(0, HISTORY_LIMIT) : [] };
  } catch { return empty(); }
}

export async function loadPromptConfig(sb, { fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  let value = empty();
  try {
    const { data, error } = await sb.from('settings').select('value').eq('key', PROMPT_SETTING_KEY).maybeSingle();
    if (!error && data?.value) value = parse(data.value);
  } catch { /* defaults */ }
  cache = { at: Date.now(), value };
  return value;
}

// Short tag stored on each audit result so a score can always be traced to the prompt that produced it.
export const promptTag = (config) => (config?.version ? `p${config.version}` : 'default');

export async function savePromptConfig(sb, { overrides, note = '', by = '', baseVersion = null }) {
  const current = await loadPromptConfig(sb, { fresh: true });
  if (baseVersion !== null && baseVersion !== undefined && Number(baseVersion) !== current.version) {
    const error = new Error('The prompt was saved by someone else while you were editing. Reload to see their version, then re-apply your change.'); error.status = 409; throw error;
  }
  const checked = sanitizeOverrides(overrides);
  if (!checked.ok) { const error = new Error(checked.errors[0].message); error.status = 400; error.errors = checked.errors; throw error; }
  const next = {
    version: current.version + 1, overrides: checked.overrides, updatedAt: new Date().toISOString(), updatedBy: String(by).slice(0, 120), note: norm(note).slice(0, 300),
    // The version being replaced is kept so a bad edit can always be undone.
    history: [{ version: current.version, at: current.updatedAt, by: current.updatedBy, note: current.note, overrides: current.overrides }, ...current.history].slice(0, HISTORY_LIMIT)
  };
  const { error } = await sb.from('settings').upsert({ key: PROMPT_SETTING_KEY, value: JSON.stringify(next) }, { onConflict: 'key' });
  if (error) throw new Error(`Could not save the prompt: ${error.message}`);
  cache = { at: Date.now(), value: next };
  return { ...next, changed: checked.changed };
}
