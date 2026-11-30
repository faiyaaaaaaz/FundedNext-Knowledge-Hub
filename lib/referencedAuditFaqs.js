export function referencedFaqs(...values) {
  const references = [];
  const seen = new Set();
  for (const value of values) {
    const text = String(value || '');
    for (const match of text.matchAll(/https?:\/\/[^\s<>"']+\/articles\/(\d+)(?:-[^\s<>"']*)?/gi)) {
      const url = match[0].replace(/[),.;!?]+$/, '');
      const id = match[1];
      if (seen.has(id)) continue;
      seen.add(id); references.push({ id, url });
    }
  }
  return references.slice(0, 8);
}

export async function loadReferencedFaqEvidence(sb, references) {
  const rows = [];
  for (const reference of references) {
    const response = await sb.from('chunks')
      .select('id,article_id,article_title,article_url,content,chunk_index')
      .ilike('article_url', `%/articles/${reference.id}%`)
      .order('chunk_index', { ascending: true })
      .limit(24);
    if (response.error) throw response.error;
    for (const row of response.data || []) rows.push({ ...row, similarity: 1, _explicitReference: true, _requestedUrl: reference.url });
  }
  return rows;
}

