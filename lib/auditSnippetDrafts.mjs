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
    conversationId:m.conversationId, title:'Approved dispute · '+(m.agentName || m.resultId),
    justification:[m.reason,m.reviewerNote,m.correction].filter(Boolean).join('\n'), instruction:m.correction,
    active:false, verification:'pending', triggerTerms:'', evidence:[], createdAt:m.reviewedAt, approvedAt:m.reviewedAt, createdBy:m.reviewedBy };
}
export function combineSnippets(stored, drafts) {
  const byId = new Map(drafts.map(d => [String(d.id),d]));
  for (const row of stored) byId.set(String(row.id),row);
  return [...byId.values()].filter(s => !s.archived).sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt));
}
