// Gemini key lines are stored as "Name: AIza..." (one per line). Pure helpers, shared by the settings API and tests.
// Google issues keys in more than one format (AIza... and the newer AQ.... format), so only the shape is checked.
export const GEMINI_KEY_PATTERN = /^[A-Za-z0-9._~+-]{20,}$/;

export function parseGeminiLine(line, position = 0) {
  const text = String(line || '').trim();
  const index = text.indexOf(':');
  if (index > 0) return { name: text.slice(0, index).trim(), key: text.slice(index + 1).trim() };
  return { name: `Key ${position + 1}`, key: text };
}

export function geminiEntries(lines) {
  return (lines || []).filter((line) => String(line || '').trim()).map((line, position) => parseGeminiLine(line, position));
}

// A key may be saved only once. Pasting the same key twice, or a key that is already stored under any name, is refused.
// Re-using a name with a DIFFERENT key stays allowed because that is how a key is replaced.
export function checkNewGeminiKeys(existingLines, newLines) {
  const saved = new Map(geminiEntries(existingLines).map((entry) => [entry.key, entry.name]));
  const pasted = new Map();
  const problems = [];
  geminiEntries(newLines).forEach((entry, position) => {
    const label = entry.name || `line ${position + 1}`;
    if (!GEMINI_KEY_PATTERN.test(entry.key)) { problems.push(`"${label}" does not look like an API key (it has spaces or odd characters, or is too short).`); return; }
    if (pasted.has(entry.key)) { problems.push(`"${label}" repeats the key already entered as "${pasted.get(entry.key)}".`); return; }
    pasted.set(entry.key, label);
    if (saved.has(entry.key)) problems.push(`"${label}" is already saved${saved.get(entry.key) ? ` as "${saved.get(entry.key)}"` : ''}. Each key can be added only once.`);
  });
  return problems;
}

export function maskedKey(key) {
  const text = String(key || '');
  return text ? `${text.slice(0, 4)}${'•'.repeat(12)}` : '';
}