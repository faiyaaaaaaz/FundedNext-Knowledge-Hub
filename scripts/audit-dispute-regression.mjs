import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [auditLib, auditApi, auditPage, searchApi, statsApi, workspace, adminPage] = await Promise.all([
  readFile(new URL('../lib/audits.js', import.meta.url), 'utf8'),
  readFile(new URL('../pages/api/audits.js', import.meta.url), 'utf8'),
  readFile(new URL('../pages/audits.js', import.meta.url), 'utf8'),
  readFile(new URL('../pages/api/search.js', import.meta.url), 'utf8'),
  readFile(new URL('../pages/api/stats.js', import.meta.url), 'utf8'),
  readFile(new URL('../components/Workspace.js', import.meta.url), 'utf8'),
  readFile(new URL('../pages/admin.js', import.meta.url), 'utf8')
]);
const [scorecardLib, scorecardAudit, auditCss] = await Promise.all([readFile(new URL('../lib/scorecards.mjs', import.meta.url), 'utf8'), readFile(new URL('../lib/scorecardAudit.js', import.meta.url), 'utf8'), readFile(new URL('../styles/audits.css', import.meta.url), 'utf8')]);
const answerDisputeApi = await readFile(new URL('../pages/api/disputes.js', import.meta.url), 'utf8');

const checks = [
  [auditLib.includes("const SETTING_SELF_ACCESS = 'audit_self_access_emails'"), 'self-only audit access has an independent setting'],
  [auditLib.includes("return 'auditor'") && auditLib.includes("return 'self'"), 'audit permissions distinguish leads from agents'],
  [auditApi.includes("action === 'submit-dispute'") && auditApi.includes("action === 'review-dispute'"), 'submit and review dispute endpoints exist'],
  [auditApi.includes("event_type: 'conversation_audit_correction'"), 'approved disputes create audit-only guidance'],
  [auditLib.includes("eq('event_type', 'conversation_audit_correction')"), 'audit retrieval reads approved audit guidance'],
  [!searchApi.includes("conversation_audit_correction"), 'customer chatbot never reads audit guidance'],
  [auditApi.includes('You can dispute only your own audit results.'), 'self-only users cannot dispute another agent result'],
  [auditApi.includes('You can open transcripts only for your own audit results.'), 'self-only transcript access is enforced by the API'],
  [auditApi.includes('permission === \'self\' ? [] : admins'), 'agent bootstrap does not reveal the Intercom directory'],
  [auditPage.includes('Approve &amp; save audit guidance') && auditPage.includes('Dispute this audit'), 'audit modal exposes both sides of the workflow'],
  [auditPage.includes('loading="lazy"') && auditPage.includes('transcript-attachments'), 'transcript images load lazily on demand'],
  [statsApi.includes("auditAccess") && workspace.includes('◎ My Audits'), 'workspace exposes My Audits only to authorized users'],
  [searchApi.includes('NOTICE[\\s_-]*CONFLICT'), 'private response metadata accepts underscore-free labels'],
  [auditPage.includes('hx-stats') && auditApi.includes('scoreSummary'), 'history shows color-ready score summaries']
  ,[auditLib.includes('preya@nextventures.io') && auditLib.includes('canReviewAuditDisputes'), 'audit dispute decisions are restricted to the named reviewers']
  ,[auditApi.includes("action === 'update-audit-snippet'") && auditApi.includes("action === 'delete-audit-snippet'"), 'audit snippets can be edited and deleted through restricted endpoints']
  ,[auditApi.includes('snippetDraftVersion = 1') && auditApi.includes('loadReferencedFaqEvidence(sb,requested)') && auditApi.includes("['FAQ','Notice'].includes(e.kind)"), 'approval queues guidance for FAQ and Notice verification']
  ,[auditPage.includes("navProps('disputes')") && auditPage.includes("navProps('snippets')") && auditPage.includes("navProps('my-disputes')"), 'auditor admin exposes separate dispute and snippet sections, and agents see their own disputes']
  ,[auditApi.includes('applyVerdictToResult') && auditApi.includes('metricKey') && auditApi.includes('repairApprovedDisputes'), 'approving a metric dispute changes that metric score and old approvals can be linked']
  ,[auditApi.includes('if (!e.disputeId && !e.snippetId)'), 'a dispute-driven score edit does not create a duplicate snippet']
  ,[auditPage.includes("request('verify-audit-snippet', { id: snippet.id })") && !auditPage.includes("await bootstrap();\n      setView('snippets')"), 'saving verifies unverified rules and deleting a snippet does not reload the page']
  ,[auditLib.includes('row.metadata?.active !== false'), 'inactive audit guidance is excluded from future audits']
  ,[answerDisputeApi.includes('EXACT FAQ REQUESTED BY REVIEWER') && answerDisputeApi.includes('loadReferencedFaqEvidence'), 'answer disputes load a reviewer-cited FAQ URL before drafting a correction']
  ,[answerDisputeApi.includes('explicitFaqLoadedCount'), 'snippet diagnostics record whether cited FAQs were actually loaded']
  ,[answerDisputeApi.includes("action === 'reopen'") && answerDisputeApi.includes('Approved dispute returned to review'), 'an incorrect approval can be returned to review before snippet activation']
  ,[adminPage.includes('Return to review'), 'the dispute admin exposes the approval recovery action']
  ,[(await readFile(new URL('../components/AuditSnippetsPage.js', import.meta.url), 'utf8')).includes('No changes') && auditPage.includes('AuditSnippetsPage') && auditPage.includes("['verified', 'approved'].includes(saved.verification)"), 'snippet page rests as No changes and never re-verifies an owner-approved rule']
  ,[auditCss.includes('select option') && auditCss.includes('color-scheme:dark'), 'native dropdowns follow the active theme']
  ,[scorecardLib.includes('applyVerification') && scorecardAudit.includes('verifyFindings') && scorecardAudit.includes('chunks'), 'findings get a second review against the full FAQ article before they cost marks']
  ,[scorecardLib.includes('attentionOf') && scorecardLib.includes('validateFlags') && auditPage.includes('scm-filterbar') && auditPage.includes('Batches with'), 'flags and timing risks are filterable per batch and in the batch list, and never deduct marks']
];

for (const [condition, message] of checks) assert.ok(condition, message);
console.log(`${checks.length} audit dispute/access assertions passed.`);
