export function editDraft(row, edit, index) {
  const meta = row.metadata || row;
  const id = -Number(row.id) * 100000 - index - 1;
  if (!Number.isSafeInteger(id) || index >= 99998) throw Error('Correction identifier out of range.');
  return { id, draftKey: id, sourceType: 'Score edit', resultId: String(row.id), conversationId: meta.conversationId,
    agentName: meta.agentName, metric: edit.key, title: [edit.name, meta.agentName].filter(Boolean).join(' · '),
    oldScore: edit.from, score: edit.to, justification: edit.reason, instruction: edit.reason,
    triggerTerms: '', active: false, verification: 'pending', createdAt: edit.at, approvedAt: edit.at, createdBy: edit.by, evidence: [] };
}
export function disputeDraft(row) {
  const m = row.metadata;
  const id = -Number(row.id)*100000 - 99999;
  return { id, draftKey:id, sourceType:'Approved dispute', disputeId:String(row.id), resultId:m.resultId,
    conversationId:m.conversationId, metric:m.metricKey, oldScore:m.metricKey ? m.currentVerdict : undefined, score:m.metricKey ? m.proposedVerdict : undefined,
    title:'Approved dispute · '+[m.metricName, m.agentName || m.resultId].filter(Boolean).join(' · '),
    justification:[m.reason,m.reviewerNote,m.correction].filter(Boolean).join('\n'), instruction:m.correction,
    active:false, verification:'pending', triggerTerms:'', evidence:[], createdAt:m.reviewedAt, approvedAt:m.reviewedAt, createdBy:m.reviewedBy };
}
export function combineSnippets(stored, drafts) {
  const byId = new Map(drafts.map(d => [String(d.id),d]));
  for (const row of stored) byId.set(String(row.id),row);
  return [...byId.values()].filter(s => !s.archived).sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt));
}
export async function persistSnippetDraft(sb, draft, access) {
  const key = 'audit_snippet_row_' + draft.draftKey;
  const read = async query => {
    const {data, error} = await query;
    if (error) throw Error('Could not prepare correction: ' + error.message);
    return data;
  };
  const pointer = () => read(sb.from('settings').select('value').eq('key',key).maybeSingle());
  let winner = await pointer();
  // A pointer can outlive its row (for example when the row was deleted with a batch); it is then rebuilt, not trusted.
  if (winner) {
    const existing = await read(sb.from('activity_logs').select('id').eq('id',winner.value).in('event_type',['conversation_audit_correction','audit_snippet_staging']).maybeSingle());
    if (!existing) { await read(sb.from('settings').delete().eq('key',key)); winner = null; }
  }
  if (!winner) {
    // Staging rows cannot enter audit guidance if a request stops before claiming its key.
    const candidate = await read(sb.from('activity_logs').insert({
      event_type:'audit_snippet_staging', success:true, actor_role:access.role,
      user_name:access.name, user_email:access.email, metadata:draft
    }).select('id').single());
    await read(sb.from('settings').upsert({key,value:String(candidate.id)}, {onConflict:'key',ignoreDuplicates:true}));
    winner = await pointer();
    if (!winner) throw Error('Could not locate the saved correction.');
    if (String(candidate.id) !== winner.value) {
      await read(sb.from('activity_logs').delete().eq('id',candidate.id).eq('event_type','audit_snippet_staging'));
    }
  }
  await read(sb.from('activity_logs').update({event_type:'conversation_audit_correction'})
    .eq('id',winner.value).eq('event_type','audit_snippet_staging'));
  return winner.value;
}
