// Translate text only: attachment URLs, timestamps and message identity stay local.
export function translationBatches(items, maxCharacters = 6000, maxItems = 14) {
  const batches = []; let batch = []; let size = 0;
  for (const item of items) {
    if (batch.length && (batch.length >= maxItems || size + item.text.length > maxCharacters)) {
      batches.push(batch); batch = []; size = 0;
    }
    batch.push(item); size += item.text.length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

export function parseTranslations(raw, items) {
  const value = String(raw || '').replace(/```(?:json)?/gi, '').trim();
  let parsed;
  try { parsed = JSON.parse(value); } catch { throw new Error('Translation response was not valid JSON.'); }
  if (!Array.isArray(parsed) || parsed.length !== items.length) throw new Error('Translation response was incomplete.');
  const allowed = new Set(items.map((item) => item.id)); const results = new Map();
  for (const row of parsed) {
    if (!row || typeof row.id !== 'string' || !allowed.has(row.id) || results.has(row.id) ||
        typeof row.english !== 'string' || typeof row.language !== 'string') throw new Error('Translation response did not match the transcript.');
    results.set(row.id, { english: row.english.trim(), language: row.language.trim() });
  }
  return results;
}

// Messages that are plainly English need no model call. Anything uncertain is still sent,
// so a foreign message is never skipped by mistake: only a clear English majority skips.
const ENGLISH_WORDS = new Set(['the', 'and', 'is', 'are', 'was', 'were', 'you', 'your', 'this', 'that', 'with', 'have', 'has', 'will', 'not', 'please', 'thank', 'thanks', 'hello', 'can', 'for', 'from', 'our', 'would', 'could', 'should', 'there', 'which', 'been', 'they', 'their', 'what', 'when', 'how', 'any', 'about', 'also', 'but', 'let', 'know', 'help', 'account', 'payout', 'support', 'team', 'sorry', 'issue', 'request', 'email', 'again', 'here', 'just', 'need', 'want', 'get', 'got', 'sure', 'yes', 'okay']);
export function looksEnglish(text) {
  const plain = String(text || '').replace(/https?:\/\/\S+/g, ' ').replace(/\[[A-Z_]+_\d+\]/g, ' ').replace(/[^\p{L}\s']/gu, ' ');
  if (/[^\x00-\x7f]/.test(plain)) return false;
  const words = plain.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hits = words.filter((word) => ENGLISH_WORDS.has(word)).length;
  if (words.length <= 3) return hits >= 1 && hits >= words.length - 1;
  return hits / words.length >= 0.3;
}

// Split the translatable turns into contiguous groups of similar size so each can be
// translated by its own request. All parts of one message stay together.
export function chunkItems(items, chunk, chunks) {
  if (!(chunks > 1)) return items;
  const turns = []; const byTurn = new Map();
  for (const item of items) { if (!byTurn.has(item.turnId)) { byTurn.set(item.turnId, []); turns.push(byTurn.get(item.turnId)); } byTurn.get(item.turnId).push(item); }
  const total = items.reduce((sum, item) => sum + item.text.length, 0) || 1;
  let seen = 0; const selected = [];
  for (const group of turns) {
    const size = group.reduce((sum, item) => sum + item.text.length, 0);
    const middle = (seen + size / 2) / total; seen += size;
    if (Math.min(chunks - 1, Math.floor(middle * chunks)) === chunk) selected.push(...group);
  }
  return selected;
}