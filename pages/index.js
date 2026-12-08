import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { getSupabaseBrowser } from '../lib/supabaseBrowser';
import {WorkspaceSidebar, WorkspaceTour, stamp} from '../components/Workspace';
import ProviderLogo from '../components/ProviderLogo';

const THINKING_STEPS = [
  'Understanding the question',
  'Checking the selected scope',
  'Searching verified FAQs',
  'Applying brand knowledge',
  'Preparing the answer',
  'Verifying support'
];

async function fetchWithDeadline(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...options, signal: controller.signal }); }
  catch (error) {
    if (error?.name === 'AbortError') throw new Error('The acknowledgement service took too long. Please retry; if it finished in the background, reloading will confirm it.');
    throw error;
  } finally { clearTimeout(timer); }
}

/* Theme-aware FN mark — letters inherit the ink colour, triangle stays violet. */
function Logo({ className = '' }) {
  return (
    <svg className={`fn-logo ${className}`} viewBox="12 15 41 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path className="fn-letters" d="M15 19h13v5.4h-7.4v4.1H27v5.3h-6.4V45H15z" />
      <path className="fn-letters" d="M31 19h5.1l9 12.4V19h5.6v26h-5.1l-9-12.3V45H31z" />
      <path className="fn-tri" d="M41.4 19H50.7v9.3z" />
    </svg>
  );
}

function GoogleG() {
  return (
    <svg className="google-mark" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#4285F4" d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17z" />
      <path fill="#34A853" d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z" />
      <path fill="#FBBC05" d="M11.69 28.18C11.25 26.86 11 25.45 11 24s.25-2.86.69-4.18v-5.7H4.34C2.85 17.09 2 20.45 2 24s.85 6.91 2.34 9.88l7.35-5.7z" />
      <path fill="#EA4335" d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.35 5.7c1.73-5.2 6.58-9.07 12.31-9.07z" />
    </svg>
  );
}

function DataLoader({ title = 'Loading workspace', detail = 'Requesting live data…' }) {
  return <div className="real-loader" role="status" aria-live="polite"><span className="loader-mark" aria-hidden="true" /><div><b>{title}</b><small>{detail}</small></div></div>;
}

function formatStorage(bytes) {
  const mb = Number(bytes || 0) / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

function formatDuration(milliseconds) {
  const seconds = Math.max(0, Number(milliseconds || 0)) / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

function scopeText(scope) {
  if (!scope) return 'Scope not recorded';
  const product = scope.product ? String(scope.product).toUpperCase() : '';
  const label = scope.label || (scope.model && scope.model !== 'all' ? scope.model : product ? `All ${product} models` : '');
  return [product, label].filter((value, index, values) => value && values.indexOf(value) === index).join(' · ') || 'Scope not recorded';
}

function Brand() {
  return <div className="brand"><span className="brand-mark"><Logo /></span><div><b>FundedNext</b><span>Support Assistant</span></div></div>;
}

function SourcePreview({ source, number, open, onToggle }) {
  return <article className={`source-preview ${source.kind === 'calculator' ? 'src-calc' : ''} ${open ? 'open' : ''}`}>
    <button type="button" className="source-preview-head" onClick={onToggle}>
      <span className="src-num">{number}</span><span className="src-title"><b>{source.title}</b><small>{source.kind === 'calculator' ? 'Verified calculator evidence' : source.kind === 'correction' ? 'Admin-approved correction' : source.kind === 'notice' ? ('Notice' + (source.postedBy ? ' · ' + source.postedBy : '') + (source.postedAt ? ' · ' + String(source.postedAt).slice(0, 10) : '')) : 'Verified FAQ evidence'}</small></span><span className="source-preview-action">{open ? 'Hide excerpt −' : 'View exact excerpt +'}</span>
    </button>
    {open && <div className="source-excerpt"><span>Relevant passage</span><p>{source.excerpt || 'The exact saved passage is unavailable for this older answer.'}</p>{source.url && <a href={source.url} target="_blank" rel="noreferrer">{source.kind === 'notice' ? 'Open notice in ClickUp ↗' : 'Open full article ↗'}</a>}</div>}
  </article>;
}

/* Normalise exotic Unicode spaces to plain spaces so pasted text is clean. */
function normalizeSpaces(text) {
  return String(text || '').replace(/[\u00A0\u1680\u2000-\u200B\u202F\u205F\u2060\u3000\uFEFF]/g, ' ');
}

function plainText(text) {
  return normalizeSpaces(text)
    .replace(/(\d)\s*\*\s*(?=\d)/g, '$1 × ')
    .replace(/[ \t]\*[ \t]/g, ' × ')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/\s*\[\s*\d+(?:\s*[,–-]\s*\d+)*\s*\]/g, '')
    .replace(/[*_]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

// Markdown links in an answer, [Article title](https://...), are shown as real
// hyperlinks. Only http(s) addresses are linked; everything else stays plain
// text, and "Copy answer" still copies the original text with its links.
function renderInline(text) {
  const raw = String(text || '');
  const out = [];
  const pattern = /\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]+)\)/g;
  const keepSpaces = (piece) => {
    const clean = plainText(piece);
    if (!clean) return /\s/.test(piece) ? ' ' : '';
    return (/^\s/.test(piece) ? ' ' : '') + clean + (/\s$/.test(piece) ? ' ' : '');
  };
  let last = 0, match, key = 0;
  while ((match = pattern.exec(raw))) {
    if (match.index > last) out.push(keepSpaces(raw.slice(last, match.index)));
    out.push(<a key={`link-${key++}`} className="answer-link" href={match[2]} target="_blank" rel="noopener noreferrer">{plainText(match[1])}</a>);
    last = match.index + match[0].length;
  }
  if (last < raw.length) out.push(keepSpaces(raw.slice(last)));
  return out.length ? out : plainText(raw);
}

function renderBlocks(text) {
  const blocks = [];
  let list = [];
  let listType = '';
  const flush = () => {
    if (!list.length) return;
    const Tag = listType === 'number' ? 'ol' : 'ul';
    blocks.push(<Tag key={`list-${blocks.length}`}>{list.map((item, index) => <li key={index}>{renderInline(item)}</li>)}</Tag>);
    list = []; listType = '';
  };
  normalizeSpaces(text).split('\n').forEach((raw) => {
    const line = raw.trim();
    if (!line) return flush();
    const bullet = line.match(/^[-*•]\s+(.*)/);
    const numbered = line.match(/^\d+[.)]\s+(.*)/);
    if (bullet || numbered) {
      const type = numbered ? 'number' : 'bullet';
      if (listType && listType !== type) flush();
      listType = type; list.push((bullet || numbered)[1]); return;
    }
    flush();
    blocks.push(<p key={`p-${blocks.length}`}>{renderInline(line)}</p>);
  });
  flush();
  return blocks;
}

function Answer({ text }) {
  return <div className="answer">{renderBlocks(text)}</div>;
}

// Small numbered citation chips shown at the end of a paragraph. The visible
// number is drawn with CSS (content: attr(data-n)) and everything here is
// user-select:none, so citations are NEVER included when text is copied or
// manually selected. Hover or tap reveals the source; click opens the article.
function SourceCites({ refs, sources }) {
  return (
    <span className="seg-cites" aria-hidden={false}>
      {refs.map((n) => {
        const source = sources?.[n - 1];
        if (!source) return null;
        const typeLabel = source.kind === 'calculator' ? 'Calculator' : source.kind === 'correction' ? 'Approved correction' : source.kind === 'notice' ? 'CEx Notice' : source.kind === 'internal' ? 'Internal knowledge' : 'FAQ';
        return (
          <a key={n} className={`seg-cite${source.kind === 'calculator' ? ' calc' : ''}`} data-n={n} href={source.url || undefined} target="_blank" rel="noreferrer"
            aria-label={`${typeLabel} ${n}: ${source.title}`}>
            <span className="seg-cite-pop" aria-hidden="true">
              <b>{source.kind === 'calculator' ? '⚙ Calculator' : `${typeLabel} ${n}`}</b><span>{source.title}</span><em>{source.kind === 'calculator' ? 'Reference' : source.kind === 'notice' ? 'Open CEx Notice ↗' : source.kind === 'internal' ? 'Internal reference' : 'Open FAQ ↗'}</em>
            </span>
          </a>
        );
      })}
    </span>
  );
}

function AttributedAnswer({ segments, sources }) {
  return (
    <div className="answer">
      {segments.map((seg, i) => {
        const blocks = renderBlocks(seg.text);
        if (seg.refs?.length && blocks.length) {
          const last = blocks[blocks.length - 1];
          const cites = <SourceCites key="cites" refs={seg.refs} sources={sources} />;
          if (last.type === 'p') {
            blocks[blocks.length - 1] = <p key={last.key}>{last.props.children}{cites}</p>;
          } else {
            blocks.push(<p key={`cites-${i}`} className="cites-row">{cites}</p>);
          }
        }
        return <div className="answer-seg" key={i}>{blocks}</div>;
      })}
    </div>
  );
}

function formatDhaka(value) {
  if (!value) return 'Not available';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true
  }).format(new Date(value)) + ' GMT+6';
}

function timeAgo(value) {
  if (!value) return '';
  const diff = Date.now() - new Date(value).getTime();
  if (diff < 0) return 'just now';
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function confidenceTone(score) {
  if (score >= 85) return 'high';
  if (score >= 65) return 'medium';
  return 'low';
}

function ConfidenceHealth({ score, label, reasons = [] }) {
  const tone = confidenceTone(score);
  const items = reasons.length ? reasons : [{ label: 'Based on applicable FAQ evidence and grounding checks', impact: 'neutral' }];
  return <span className={`confidence-health ${tone}`} tabIndex="0" aria-label={`${score}% ${label}`}><span className="confidence-copy"><b>{score}%</b><small>{label}</small></span><span className="confidence-track"><i style={{ width: `${Math.max(3, score)}%` }} /></span><span className="confidence-info">i</span><span className="confidence-tooltip" role="tooltip"><b>Why this confidence?</b>{items.map((reason, index) => <span key={`${reason.code || 'reason'}-${index}`}><i className={reason.impact || 'neutral'} />{reason.label}</span>)}</span></span>;
}

function ScopeSelect({ label, value, groups, onChange, className = '' }) {
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const options = groups.flatMap((group) => group.options);
  const selected = options.find((option) => option.value === value) || options[0];

  useEffect(() => {
    if (!open) return;
    const update = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const margin = 10;
      const below = window.innerHeight - rect.bottom - margin;
      const above = rect.top - margin;
      const placeAbove = below < 240 && above > below;
      const maxHeight = Math.max(160, Math.min(420, (placeAbove ? above : below) - 8));
      setPlacement({
        position: 'fixed', left: Math.max(margin, Math.min(rect.left, window.innerWidth - rect.width - margin)),
        width: rect.width, maxHeight,
        ...(placeAbove ? { bottom: window.innerHeight - rect.top + 7 } : { top: Math.min(window.innerHeight - margin, rect.bottom + 7) }),
        zIndex: 10000
      });
    };
    const outside = (event) => {
      if (!triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open]);

  return <div className={`app-select ${className}`}><span className="app-select-label">{label}</span><button ref={triggerRef} type="button" className={open ? 'open' : ''} onClick={() => setOpen((current) => !current)} aria-haspopup="listbox" aria-expanded={open}><span><b>{selected?.label}</b>{selected?.description && <small>{selected.description}</small>}</span><i>⌄</i></button>{open && placement && createPortal(<div ref={menuRef} className="app-select-menu" style={placement} role="listbox">{groups.map((group) => <div className="app-select-group" key={group.label || 'options'}>{group.label && <div className="app-select-group-label">{group.label}</div>}{group.options.map((option) => <button type="button" role="option" aria-selected={option.value === value} className={option.value === value ? 'selected' : ''} key={option.value} onClick={() => { onChange(option.value); setOpen(false); }}><span><b>{option.label}</b>{option.description && <small>{option.description}</small>}</span>{option.badge && <em className={option.badgeTone || ''}>{option.badge}</em>}{option.value === value && <i>✓</i>}</button>)}</div>)}</div>, document.body)}</div>;
}

export default function Home() {
  const [session, setSession] = useState('');
  const [role, setRole] = useState('');
  const [identity, setIdentity] = useState({ name: '', email: '' });
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [masterPassword, setMasterPasswordInput] = useState('');
  const [theme, setTheme] = useState('dark');
  const [scopeCatalog, setScopeCatalog] = useState({ products: [], models: [] });
  const [scopeProduct, setScopeProduct] = useState('cfd');
  const [scopeModel, setScopeModel] = useState('all');
  const [savedScope, setSavedScope] = useState({ product: 'cfd', model: 'all' });
  const [scopeNotice, setScopeNotice] = useState(null);
  const [clarification, setClarification] = useState(null);
  const [clarificationOther, setClarificationOther] = useState('');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [thinkingStep, setThinkingStep] = useState(0);
  const [openSources, setOpenSources] = useState({});
  const [openExcerpts, setOpenExcerpts] = useState({});
  const [feedbackSaving, setFeedbackSaving] = useState({});
  const [copied, setCopied] = useState(null);
  const [stats, setStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncState, setSyncState] = useState({ headline: 'Knowledge base', details: [] });
  const [syncProgress, setSyncProgress] = useState({ phase: 'idle', processed: 0, remaining: null, scanned: 0, target: null, newFound: 0, updatedFound: 0, deleted: 0, titles: [] });
  const [elapsed, setElapsed] = useState(0);
  const [disputeIndex, setDisputeIndex] = useState(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeError, setDisputeError] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);
  const [workspaceEntry, setWorkspaceEntry] = useState(null);
  const [entryChecking, setEntryChecking] = useState(false);
  const [acknowledging, setAcknowledging] = useState(false);
  const [acknowledgementError, setAcknowledgementError] = useState('');
  const threadRef = useRef(null);
  const timerRef = useRef(null);
  const cancelRef = useRef(false);
  const abortRef = useRef(null);
  const thinkingRef = useRef(null);

  useEffect(() => {
    const savedSession = localStorage.getItem('appSession') || '';
    const savedRole = localStorage.getItem('appRole') || '';
    if (savedSession) {
      setSession(savedSession); setRole(savedRole);
      setIdentity({ name: localStorage.getItem('appName') || '', email: localStorage.getItem('appEmail') || '' });
      try {
        const cachedStats = JSON.parse(sessionStorage.getItem('workspaceHealthStats') || 'null');
        if (cachedStats) { setStats(cachedStats); setStatsLoading(false); }
        loadStats(savedSession, !!cachedStats);
      } catch { loadStats(savedSession); }
      loadScopes(savedSession);
    } else completeGoogleLogin();
    const savedTheme = localStorage.getItem('theme') || 'light';
    setTheme(savedTheme); document.documentElement.setAttribute('data-theme', savedTheme);
    return () => { timerRef.current && clearInterval(timerRef.current); thinkingRef.current && clearInterval(thinkingRef.current); };
  }, []);

  useEffect(() => {
    if (!session) { setWorkspaceEntry(null); return; }
    loadWorkspaceEntry(session);
  }, [session]);

  async function loadWorkspaceEntry(token = session) {
    setEntryChecking(true); setAcknowledgementError('');
    try {
      const response = await fetchWithDeadline('/api/workspace-entry', { headers: { 'x-app-session': token } });
      const data = await response.json();
      if (response.status === 401) { logout(); return; }
      if (!response.ok) throw new Error(data.error || 'The daily acknowledgement could not be loaded.');
      setWorkspaceEntry(data.required ? data : null);
    } catch (error) { setAcknowledgementError(error.message); } finally { setEntryChecking(false); }
  }

  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [messages, loading]);

  function headers(token = session, json = false) {
    return { ...(json ? { 'Content-Type': 'application/json' } : {}), 'x-app-session': token };
  }

  useEffect(() => {
    if (!session) return;
    const refresh = () => { if (!document.hidden) { loadStats(session, true); refreshScopeCatalog(session); } };
    const interval = setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, [session]);

  async function loadStats(token = session, background = false) {
    if (!token) return setStatsLoading(false);
    if (!background) setStatsLoading(true);
    try {
      const response = await fetch('/api/stats', { headers: { 'x-app-session': token } });
      if (response.status === 401) return logout();
      if (response.ok) {
        const nextStats = await response.json();
        setStats(nextStats);
        try { sessionStorage.setItem('workspaceHealthStats', JSON.stringify(nextStats)); } catch {}
      }
    } catch {} finally { setStatsLoading(false); }
  }

  async function loadScopes(token = session) {
    if (!token) return;
    try {
      const response = await fetch('/api/scopes', { headers: { 'x-app-session': token } });
      if (!response.ok) return;
      const data = await response.json();
      setScopeCatalog(data.catalog || { products: [], models: [] });
      setScopeProduct(data.preference?.product || 'cfd');
      setScopeModel(data.selectedExists === false ? 'all' : (data.preference?.model || 'all'));
      setSavedScope({ product: data.preference?.product || 'cfd', model: data.selectedExists === false ? 'all' : (data.preference?.model || 'all') });
      if (data.selectedExists === false) setScopeNotice({ title: 'Your previous Account model is no longer verified', text: 'The selection was reset to all models. Choose a verified model before asking a model-specific question.' });
    } catch {}
  }

  async function refreshScopeCatalog(token) {
    try {
      const response=await fetch('/api/scopes',{headers:{'x-app-session':token}});
      if(response.ok){const data=await response.json();setScopeCatalog(data.catalog||{products:[],models:[]});}
    } catch { /* Keep the last verified catalogue during a transient outage. */ }
  }

  async function saveScope(product, model = 'all') {
    setScopeProduct(product); setScopeModel(model); setScopeNotice(null);
  }

  async function saveDefaultScope() {
    try {
      const response = await fetch('/api/scopes', { method: 'POST', headers: headers(session, true), body: JSON.stringify({ product: scopeProduct, model: scopeModel }) });
      if (!response.ok) throw new Error('Could not save this default.');
      setSavedScope({ product: scopeProduct, model: scopeModel });
    } catch {}
  }

  function storeLogin(data) {
    localStorage.setItem('appSession', data.token); localStorage.setItem('appRole', data.role);
    localStorage.setItem('appName', data.name || ''); localStorage.setItem('appEmail', data.email || '');
    setSession(data.token); setRole(data.role); setIdentity({ name: data.name || '', email: data.email || '' });
    loadStats(data.token); loadScopes(data.token);
  }

  async function completeGoogleLogin() {
    const client = getSupabaseBrowser();
    if (!client) return;
    setLoggingIn(true);
    try {
      // Only exchange a Google callback here; never silently recreate an
      // expired/revoked app session from an older Supabase browser session.
      if (!sessionStorage.getItem('workspaceGooglePending')) return;
      const { data } = await client.auth.getSession();
      if (!data.session?.access_token) return;
      const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ googleAccessToken: data.session.access_token }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Google sign-in was not accepted.');
      storeLogin(result);
      sessionStorage.removeItem('workspaceGooglePending');
    } catch (error) { setLoginError(error.message); } finally { setLoggingIn(false); }
  }

  async function googleLogin() {
    const client = getSupabaseBrowser();
    if (!client) return setLoginError('Google sign-in is not configured yet. Ask an Admin to finish setup.');
    setLoginError('');
    sessionStorage.setItem('workspaceGooglePending','1');
    const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin, queryParams: {prompt:'select_account'} } });
    if (error) setLoginError(error.message);
  }

  async function masterLogin() {
    if (!masterPassword || loggingIn) return;
    setLoggingIn(true); setLoginError('');
    try {
      const response = await fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ masterPassword }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Master access was not accepted.');
      setMasterPasswordInput('');
      storeLogin(result);
    } catch (error) { setLoginError(error.message); } finally { setLoggingIn(false); }
  }

  function logout() {
    localStorage.removeItem('appSession'); localStorage.removeItem('appRole'); localStorage.removeItem('appPw');
    localStorage.removeItem('appName'); localStorage.removeItem('appEmail');
    sessionStorage.removeItem('workspaceHealthStats');
    getSupabaseBrowser()?.auth.signOut().catch(() => {});
    fetch('/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ logout: true }) }).catch(() => {});
    setSession(''); setRole(''); setIdentity({ name: '', email: '' }); setMessages([]); setStats(null);
  }

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next); localStorage.setItem('theme', next); document.documentElement.setAttribute('data-theme', next);
  }

  async function acknowledgeWorkspace() {
    if (!workspaceEntry || acknowledging) return;
    setAcknowledging(true); setAcknowledgementError('');
    try {
      const response = await fetchWithDeadline('/api/workspace-entry', { method: 'POST', headers: headers(session, true), body: JSON.stringify({ releaseVersion: workspaceEntry.release.version }) });
      const data = await response.json();
      if (response.status === 401) { logout(); return; }
      if (!response.ok) throw new Error(data.error || 'The acknowledgement could not be recorded.');
      setWorkspaceEntry(null);
    } catch (error) { setAcknowledgementError(error.message); } finally { setAcknowledging(false); }
  }

  async function send(question = input.trim(), clarificationAnswer = '', showUser = true) {
    const value = String(question).trim();
    if (!value || loading) return;
    const questionId = `${Date.now()}-${Math.random()}`;
    const askedAt = new Date().toISOString();
    const selectedScope = { product: scopeProduct, model: scopeModel, label: selectedModelName };
    if (showUser) setMessages((current) => [...current, { role: 'user', content: value, questionId, askedAt, selectedScope }]);
    setScopeNotice(null);
    setInput(''); setLoading(true); setThinkingStep(0);
    thinkingRef.current = setInterval(() => setThinkingStep((current) => (current + 1) % THINKING_STEPS.length), 1250);
    let keepTemporaryScope = false;
    try {
      const response = await fetch('/api/search', { method: 'POST', headers: headers(session, true), body: JSON.stringify({ question: value, clarification: clarificationAnswer || undefined, scope: { product: scopeProduct, model: scopeModel } }) });
      const responseText = await response.text();
      let data;
      try { data = JSON.parse(responseText); }
      catch { throw new Error(`The server did not finish this request (HTTP ${response.status}). Please try again. The recorded request can be reviewed in Admin query logs.`); }
      if (response.status === 401) { logout(); throw new Error('Your session ended. Please sign in again.'); }
      if (!response.ok) throw new Error(data.error || 'The assistant could not answer.');
      if (data.needsClarification) {
        keepTemporaryScope = true;
        setClarification({ originalQuestion: data.originalQuestion || value, question: data.clarifyingQuestion, reason: data.clarificationReason, choices: data.choices || [] });
        setClarificationOther('');
        return;
      }
      if (data.scopeNotice) {
        setScopeNotice({ title: data.noticeTitle, text: data.notice });
        return;
      }
      setMessages((current) => [...current, {
        role: 'assistant', question: value, questionId, content: data.answer,
        sources: data.sources || [], segments: data.segments || null,
        usedCalculator: !!data.usedCalculator,
        provider: data.answerProvider, fallback: data.usedFallback,
        confidence: data.confidence, confidenceLabel: data.confidenceLabel, confidenceReasons: data.confidenceReasons || [],
        questionCoverage: data.questionCoverage || [], coverageSummary: data.coverageSummary || null, noticeConflict: !!data.noticeConflict,
        selectedScope: data.selectedScope || selectedScope,
        askedAt: data.responseMeta?.askedAt || askedAt,
        answeredAt: data.responseMeta?.answeredAt || new Date().toISOString(),
        durationMs: Number(data.responseMeta?.durationMs || 0),
        queryLogId: data.queryLogId || null, feedback: null, disputed: false
      }]);
      // A one-off Account selection applies to this completed answer only.
      // Return to the saved default afterward, but never reset while a scope
      // warning or clarification is still waiting for the user.
      setScopeProduct(savedScope.product);
      setScopeModel(savedScope.model);
    } catch (error) {
      setMessages((current) => [...current, { role: 'assistant', question: value, questionId, content: error.message, sources: [], error: true, selectedScope, askedAt, answeredAt: new Date().toISOString() }]);
    } finally { clearInterval(thinkingRef.current); setLoading(false); }
  }

  async function rateAnswer(index, rating) {
    const message = messages[index];
    if (!message?.queryLogId || message.feedback || feedbackSaving[index]) return;
    setFeedbackSaving((current) => ({ ...current, [index]: true }));
    try {
      const response = await fetch('/api/feedback', { method: 'POST', headers: headers(session, true), body: JSON.stringify({ queryLogId: message.queryLogId, rating }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Feedback could not be saved.');
      setMessages((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, feedback: rating } : item));
    } catch (error) {
      setScopeNotice({ title: 'Feedback was not saved', text: error.message });
    } finally {
      setFeedbackSaving((current) => ({ ...current, [index]: false }));
    }
  }

  function answerClarification(answer) {
    const choice = String(answer?.value || answer || '').trim();
    if (!clarification || !choice || loading) return;
    const original = clarification.originalQuestion;
    setMessages((current) => [...current, { role: 'user', content: `Clarification: ${choice}`, clarification: true }]);
    setClarification(null); setClarificationOther('');
    send(`${original}\n\nUser clarification: ${choice}`, choice, false);
  }

  async function copyAnswer(index, text) {
    await navigator.clipboard.writeText(plainText(text));
    setCopied(index); setTimeout(() => setCopied(null), 1800);
  }

  async function submitDispute() {
    const message = messages[disputeIndex];
    if (!message) return;
    if (disputeReason.trim().length < 10) return setDisputeError('Please explain what is wrong in at least 10 characters.');
    setSubmittingDispute(true); setDisputeError('');
    try {
      const response = await fetch('/api/disputes', {
        method: 'POST', headers: headers(session, true),
        body: JSON.stringify({
          question: message.question, answer: message.content, reason: disputeReason.trim(),
          confidence: message.confidence, provider: message.provider, sources: message.sources, scope: message.selectedScope
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not submit the dispute.');
      setMessages((current) => current.map((item, index) =>
        index === disputeIndex ? { ...item, disputed: true, disputeId: data.dispute.id } : item
      ));
      setDisputeIndex(null); setDisputeReason('');
    } catch (error) { setDisputeError(error.message); } finally { setSubmittingDispute(false); }
  }

  async function syncRequestError(response) {
    const body = await response.json().catch(() => null);
    return Object.assign(new Error(body?.error || 'Sync request returned HTTP ' + response.status), {status: response.status});
  }

  async function checkUpdates() {
    setSyncing(true); cancelRef.current = false; setElapsed(0);
    const started = Date.now();
    let processed = 0, chunks = 0, batches = 0, failures = 0, changedDetectionPasses = 0;
    let scanned = 0, newFound = 0, updatedFound = 0, deleted = 0, steps = 0, titles = [];
    let lastQueue = null, lockSince = null;
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const runStartedAt = new Date().toISOString();
    setSyncProgress({ phase: 'checking', processed: 0, remaining: null, scanned: 0, target: null, newFound: 0, updatedFound: 0, deleted: 0, titles: [] });
    const clock = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setSyncState({ headline: 'Inspecting the saved sync queue', details: [`Started at ${clock()}`, 'No article comparison has run yet'] });
    timerRef.current = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    try {
      for (;;) {
        if (cancelRef.current) {
          setSyncState((current) => ({ headline: 'Sync paused — progress saved', details: [...current.details, 'You can resume any time with Check for updates'] }));
          break;
        }
        let activePhase = 'checking';
        const controller = new AbortController();
        abortRef.current = controller;
        let timeout = setTimeout(() => controller.abort(), 20000);
        let progressNotice;
        try {
          const statusResponse = await fetch('/api/sync', {method:'POST', headers:headers(session,true), signal:controller.signal, body:JSON.stringify({action:'status'})});
          if (statusResponse.status === 401) { logout(); break; }
          if (!statusResponse.ok) throw await syncRequestError(statusResponse);
          const status = await statusResponse.json();
          if (lastQueue !== null && status.queued < lastQueue) failures = 0;
          lastQueue = status.queued;
          activePhase = status.phase;
          clearTimeout(timeout);
          timeout = setTimeout(() => controller.abort(), 75000);
          setSyncProgress((current) => ({ ...current, phase: activePhase, remaining: status.queued, target: status.stored || current.target, scanned: current.scanned ?? 0, newFound: current.newFound ?? 0, updatedFound: current.updatedFound ?? 0, deleted: current.deleted ?? 0 }));
          setSyncState(activePhase === 'detecting' ? {
            headline: 'Comparing Intercom with the saved knowledge base',
            details: [
              `Comparison started at ${clock()}`,
              'Saved queue confirmed empty',
              `Fetching every published article and comparing it with ${status.stored || 0} saved records`
            ]
          } : {
            headline: `Making saved updates searchable · ${status.queued} articles remaining`,
            details: [
              `Batch started at ${clock()}`,
              `${status.queued} pending articles from an earlier comparison (new and edited articles combined)`,
              'This step processes saved updates; it does not discover new changes'
            ]
          });

          progressNotice = setTimeout(() => setSyncState((current) => ({
            headline: activePhase === 'detecting' ? 'Comparison is still scanning all article pages' : 'This indexing batch is still being processed',
            details: [...current.details.slice(0, 3), `No result has returned yet · ${clock()}`]
          })), 15000);
          const response = await fetch('/api/sync', {
            method: 'POST', headers: headers(session, true), signal: controller.signal,
            body: JSON.stringify({
              comparisonCompleted: changedDetectionPasses > 0,
              run: { startedAt: runStartedAt, processed, chunks, scanned, newFound, updatedFound, deleted, steps, titles }
            })
          });
          if (response.status === 401) { logout(); break; }
          if (!response.ok) throw await syncRequestError(response);
          const data = await response.json();
          if (data.locked) {
            lockSince ??= Date.now();
            if (Date.now() - lockSince > 300000) {
              setSyncState({headline:'Another worker still holds the queue', details:['This tab stopped waiting after five minutes. Completed articles are saved.']});
              break;
            }
            clearTimeout(progressNotice);
            { const waited = Math.round((Date.now() - lockSince) / 1000);
              setSyncState({headline:'Waiting for an earlier sync request to finish', details:[`Waiting ${waited}s · another request is still using the sync queue`, 'It is released automatically, at most about a minute after it started. Nothing is lost.', 'Checking again in eight seconds.']}); }
            await wait(8000);
            continue;
          }
          lockSince = null;
          failures = 0; processed += data.processed || 0; chunks += data.chunkCount || 0; batches += data.embeddingBatches || 0; steps++;
          if (data.scanned != null) {
            scanned = Math.max(scanned, Number(data.scanned || 0));
            newFound += Number(data.newFound || 0); updatedFound += Number(data.updatedFound || 0); deleted += Number(data.deleted || 0);
          }
          if (data.sampleTitles?.length) titles = [...new Set([...titles, ...data.sampleTitles])].slice(0, 8);
          setSyncProgress((current) => ({ ...current, phase: data.done ? 'complete' : data.phase, processed, remaining: data.remaining ?? current.remaining, scanned: data.scanned ?? current.scanned, newFound: data.scanned != null ? (current.newFound || 0) + (data.newFound || 0) : current.newFound, updatedFound: data.scanned != null ? (current.updatedFound || 0) + (data.updatedFound || 0) : current.updatedFound, deleted: data.scanned != null ? (current.deleted || 0) + (data.deleted || 0) : current.deleted, titles: data.sampleTitles?.length ? data.sampleTitles : current.titles }));
          loadStats();
          const detail = data.phase === 'detecting' || data.comparisonConfirmed
            ? [
                `Comparison completed at ${clock()}`,
                `${data.scanned || 0} published Intercom articles compared`,
                `New articles: ${data.newFound || 0} · Changed existing articles: ${data.updatedFound || 0} · Removed articles: ${data.deleted || 0}`,
                data.comparisonConfirmed ? 'Final verification confirmed zero differences' : `${data.changedFound || 0} total difference${data.changedFound === 1 ? '' : 's'} added to the saved queue`
              ]
            : [
                `Batch completed at ${clock()}`,
                `${processed} queued article${processed === 1 ? '' : 's'} indexed during this run`,
                `${chunks} searchable section${chunks === 1 ? '' : 's'} saved · ${batches} embedding batch${batches === 1 ? '' : 'es'} completed`,
                `${data.remaining || 0} article${data.remaining === 1 ? '' : 's'} remain in the saved queue`,
                ...(data.sampleTitles?.length ? [`Last completed batch: ${data.sampleTitles.join(' · ')}`] : [])
              ];
          if (data.done && data.imageFailureCount > 0) detail.push(`${data.imageFailureCount} FAQ image${data.imageFailureCount === 1 ? '' : 's'} could not be verified and will need retry or review.`);
          if (data.phase === 'detecting' && data.changedFound > 0) {
            changedDetectionPasses++;
            if (changedDetectionPasses > 1) {
              setSyncState({ headline: 'Verification stopped: the same run detected another difference set', details: [...detail, 'Nothing is being labelled fully up to date. Review the sync history before retrying.'] });
              break;
            }
          }
          setSyncState({
            headline: data.done
              ? data.imageFailureCount > 0 ? 'Text updated — some FAQ images need attention' : 'Verified up to date — zero differences found'
              : data.phase === 'detecting'
                ? `${data.changedFound || 0} difference${data.changedFound === 1 ? '' : 's'} detected and queued`
                : data.verificationRequired
                  ? 'Indexing finished — starting final verification'
                  : `Indexing saved changes — ${data.remaining} article${data.remaining === 1 ? '' : 's'} remaining`,
            details: detail
          });
          if (data.imageProgress) setSyncState({headline:`Checking FAQ images · ${data.imageProgress.completed} of ${data.imageProgress.total} processed`,details:data.sampleTitles || []});
          if (data.imageFailures) setSyncState({headline:'Article text indexed with image warnings',details:data.sampleTitles || []});
          if (data.done) break;
        } catch (error) {
          clearTimeout(timeout); clearTimeout(progressNotice); if (cancelRef.current) continue;
          const reason = error.name === 'AbortError' ? 'The server did not return a checkpoint in time.' : error.message;
          const quota = /quota|rate.?limit|resource.exhausted/i.test(reason) || error.status === 429;
          const permanent = error.status >= 400 && error.status < 500 && error.status !== 408;
          failures++;
          if (quota || permanent || failures >= 4) {
            setSyncState({headline:quota ? 'Paused at the provider quota limit' : 'Update interrupted', details:[reason, 'Completed articles remain searchable. Pending articles stay queued.']});
            break;
          }
          const delay = 5 * 2 ** (failures - 1);
          setSyncState({headline:'Rechecking the saved queue', details:[reason, 'Retrying in ' + delay + ' seconds. The server checks for an active worker before starting another batch.']});
          await wait(delay * 1000);
        } finally {
          clearTimeout(timeout);
          clearTimeout(progressNotice);
          abortRef.current = null;
        }
      }
    } catch (error) {
      setSyncState({ headline: 'Sync stopped before article processing', details: ['No completion claim was recorded', error?.message || 'The saved queue could not be inspected', `Stopped at ${clock()}`] });
    } finally {
      clearInterval(timerRef.current); setSyncing(false); loadStats(); loadScopes();
    }
  }

  if (!session) return (
    <main className="login-page"><section className="login-panel"><div className="login-glow" /><Brand />
      <div className="login-copy"><span className="status-chip">Internal knowledge workspace</span><h1>Answers your team can trust.</h1><p>Clear, source-backed support answers for every FundedNext client conversation.</p></div>
      <div className="login-form"><button className="google-button" onClick={googleLogin} disabled={loggingIn}><GoogleG />{loggingIn ? 'Finishing sign-in…' : 'Continue with Google'}</button><div className="login-divider">Master access</div><label htmlFor="master-password">Master password</label><input id="master-password" type="password" value={masterPassword} maxLength={256} autoComplete="current-password" placeholder="Enter Master password" onChange={(event) => setMasterPasswordInput(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && masterLogin()} /><button className="btn btn-primary" onClick={masterLogin} disabled={loggingIn || !masterPassword}>{loggingIn ? 'Signing in…' : 'Continue with Master access'}</button>{loginError && <div className="inline-error">{loginError}</div>}<p className="field-help" style={{ textAlign: 'center' }}>Team members use Google. Master password access is restricted to the workspace owner.</p></div>
      <div className="login-foot">For authorized FundedNext team members only</div>
    </section></main>
  );

  const availableModels = (scopeCatalog.models || []).filter((model) =>
    model.status !== 'review' && (scopeProduct === 'both' || model.product === scopeProduct)
  );
  const currentModels = availableModels.filter((model) => model.status === 'current');
  const previousModels = availableModels.filter((model) => model.status === 'previous');
  const discoveredModels = availableModels.filter((model) => model.status === 'discovered');
  const selectedModelName = availableModels.find((model) => model.slug === scopeModel)?.name ||
    (scopeProduct === 'both' ? 'All products' : scopeProduct === 'fnmarkets' ? 'All FNmarkets knowledge' : `All ${scopeProduct.toUpperCase()} models`);
  const syncPhaseIndex = syncProgress.phase === 'complete' ? 3 : syncProgress.phase === 'indexing' ? 2 : 1;
  const syncQueueTotal = Number(syncProgress.processed || 0) + Number(syncProgress.remaining || 0);
  const syncPercent = syncProgress.phase === 'complete' ? 100
    : syncProgress.phase === 'indexing' && syncQueueTotal > 0 ? Math.max(6, Math.round(Number(syncProgress.processed || 0) / syncQueueTotal * 100))
      : 0;
  const syncPhaseLabel = syncProgress.phase === 'complete' ? 'Update complete'
    : syncProgress.phase === 'indexing' ? 'Indexing changed articles'
      : syncProgress.phase === 'waiting' ? 'Waiting for the current batch'
        : 'Fetching and comparing Intercom';
  const productGroups = [{ label: 'Knowledge family', options: [
    { value: 'cfd', label: 'CFD', description: 'CFD Accounts and policies' },
    { value: 'futures', label: 'Futures', description: 'Futures models and policies' },
    { value: 'fnmarkets', label: 'FNmarkets', description: 'Brokerage products and policies' },
    { value: 'both', label: 'All products', description: 'Search CFD, Futures, and FNmarkets' }
  ] }];
  const modelGroups = [
    { label: 'Scope', options: [{ value: 'all', label: scopeProduct === 'both' ? 'All products and models' : `All ${scopeProduct.toUpperCase()} models`, description: 'Use every verified model in this family' }] },
    ...(currentModels.length ? [{ label: 'Current models', options: currentModels.map((model) => ({ value: model.slug, label: model.name, description: `${model.articleCount || 0} matching FAQ article${model.articleCount === 1 ? '' : 's'}`, badge: 'Current', badgeTone: 'current' })) }] : []),
    ...(previousModels.length ? [{ label: 'Previous models', options: previousModels.map((model) => ({ value: model.slug, label: model.name, description: `${model.articleCount || 0} saved FAQ article${model.articleCount === 1 ? '' : 's'}`, badge: 'Not currently live', badgeTone: 'previous' })) }] : []),
    ...(discoveredModels.length ? [{ label: 'Discovered models', options: discoveredModels.map((model) => ({ value: model.slug, label: model.name, description: 'Found in active knowledge; availability not confirmed', badge: 'Availability unknown', badgeTone: 'previous' })) }] : [])
  ];
  const scopeIsDefault = savedScope.product === scopeProduct && savedScope.model === scopeModel;

  return (
    <main className="app-shell workspace-v2">
      <WorkspaceSidebar session={session} role={role} busy={loading} refreshKey={messages.length} auditAccess={stats?.auditAccess} auditResultCount={stats?.auditResultCount} onNew={()=>{setMessages([]);setClarification(null);setInput('');}} onOpen={item=>{setMessages([{role:'user',content:item.question,askedAt:item.askedAt||item.created_at,selectedScope:item.scope},{role:'assistant',question:item.question,content:item.answer,sources:item.sources,confidence:item.confidence,provider:item.provider,queryLogId:item.id,feedback:item.feedback,error:item.incomplete,selectedScope:item.scope,askedAt:item.askedAt||item.created_at,answeredAt:item.answeredAt||item.created_at,durationMs:item.durationMs}]);setOpenSources({});setOpenExcerpts({});}} />
      <WorkspaceTour session={session} blocked={entryChecking||!!workspaceEntry||!!acknowledgementError||!!clarification||loading} hasAnswer={messages.some(m=>m.role==='assistant'&&!m.error&&!!m.queryLogId)} />
      <header className="app-header"><Brand /><div className="header-actions">{identity.name && <div className="user-identity"><b>{identity.name}</b><small>{identity.email}</small></div>}{!identity.name && <span className="role-badge">{role}</span>}<button className="header-action" onClick={toggleTheme} aria-label="Change theme"><span>{theme === 'dark' ? '☀' : '☾'}</span><b>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</b></button>{stats?.canAuditConversations && <Link className="btn btn-secondary btn-small" href={stats?.auditAccess === 'self' ? '/audits?view=history' : '/audits'}>{stats?.auditAccess === 'self' ? 'My Audits' : 'Conversation audit'}</Link>}{role === 'admin' && <Link className="btn btn-secondary btn-small" href="/admin">Admin console</Link>}<button className="header-action" onClick={logout} aria-label="Sign out"><span>⏻</span><b>Sign out</b></button></div></header>

      <div className="workspace-grid">
        <section className="assistant-card">
          <div className="chat-thread" ref={threadRef}>
            {!messages.length && <div className="welcome-state"><div className="assistant-orb"><Logo /></div><h1>Search the knowledge hub</h1><p>Find an answer in the Help Center and CEx notices for your selected product.</p><div className="suggestion-grid">{['How does trailing drawdown work?', 'Explain Performance Reward eligibility', 'What causes an Account breach?'].map((question) => <button key={question} onClick={() => send(question)}>{question}<span>↗</span></button>)}</div></div>}
            {messages.map((message, index) => message.role === 'user'
              ? <div className="message user-message" key={index}><div className="message-label">You</div><div className="user-bubble">{message.content}</div><div className="message-meta user-meta"><span>{scopeText(message.selectedScope)}</span>{message.askedAt&&<span>Asked {stamp(message.askedAt)}</span>}</div></div>
              : <div className="message assistant-message" key={index}><div className="bot-avatar"><Logo /></div><div className={`assistant-bubble${message.error ? ' error-bubble' : ''}`}><div className="answer-head"><span>FundedNext Assistant</span><div>{Number.isFinite(message.confidence) && <ConfidenceHealth score={message.confidence} label={message.confidenceLabel} reasons={message.confidenceReasons} />}{message.error ? <small>Request error</small> : <ProviderLogo compact provider={message.fallback ? 'openai' : message.provider} />}{message.fallback && <span className="fallback-flash" title="Every Groq attempt failed before this answer switched to GPT">⚡ Last-resort GPT</span>}{message.usedCalculator && <span className="calc-tag" title="This answer used trade-calculator logic">⚙ Calculator logic</span>}</div></div><div className="message-meta answer-meta"><span>{scopeText(message.selectedScope)}</span>{message.answeredAt&&<span>Answered {stamp(message.answeredAt)}</span>}{message.durationMs>0&&<span>{formatDuration(message.durationMs)} response time</span>}</div>{message.coverageSummary?.total > 1 && <div className="coverage-summary"><b>{message.coverageSummary.answered} of {message.coverageSummary.total} questions fully answered</b>{message.coverageSummary.partial > 0 && <span>{message.coverageSummary.partial} partially answered</span>}{message.coverageSummary.notConfirmed > 0 && <span className="needs-check">{message.coverageSummary.notConfirmed} requires manual confirmation</span>}</div>}{message.noticeConflict && <div className="notice-override"><b>CEx Notice applied</b><span>A relevant Notice was treated as higher authority than older FAQ information.</span></div>}{message.segments?.length ? <AttributedAnswer segments={message.segments} sources={message.sources} /> : <Answer text={message.content} />}<div className="answer-actions"><button onClick={() => copyAnswer(index, message.content)}>{copied === index ? '✓ Copied' : '⧉ Copy answer'}</button>{!message.error && message.queryLogId && <button className={message.feedback === 'helpful' ? 'feedback-selected' : ''} disabled={!!message.feedback || feedbackSaving[index]} onClick={() => rateAnswer(index, 'helpful')}>{message.feedback === 'helpful' ? '✓ Helpful' : '♡ Helpful'}</button>}{!message.error && message.queryLogId && <button className={message.feedback === 'great' ? 'feedback-selected great' : ''} disabled={!!message.feedback || feedbackSaving[index]} onClick={() => rateAnswer(index, 'great')}>{message.feedback === 'great' ? '✓ Great answer' : '☆ Great answer'}</button>}<button className={message.disputed ? 'disputed' : ''} disabled={message.disputed || message.error} onClick={() => { setDisputeIndex(index); setDisputeReason(''); setDisputeError(''); }}>{message.disputed ? '✓ Answer disputed' : '⚑ Dispute answer'}</button></div>{message.feedback && <div className="feedback-thanks">Thanks — this optional rating was saved to the answer log.</div>}{message.sources?.length > 0 && <div className="sources"><button className="sources-toggle" onClick={() => setOpenSources((current) => ({ ...current, [index]: !current[index] }))}><span>◆</span>{message.sources.length} verified source{message.sources.length > 1 ? 's' : ''}<b>{openSources[index] ? '−' : '+'}</b></button>{openSources[index] && <div className="sources-list">{message.sources.map((source, sourceIndex) => <SourcePreview key={sourceIndex} source={source} number={sourceIndex + 1} open={!!openExcerpts[`${index}-${sourceIndex}`]} onToggle={() => setOpenExcerpts((current) => ({ ...current, [`${index}-${sourceIndex}`]: !current[`${index}-${sourceIndex}`] }))} />)}</div>}</div>}</div></div>
            )}
            {loading && <div className="message assistant-message"><div className="bot-avatar thinking-avatar"><Logo /></div><div className="assistant-bubble thinking-card"><div className="thinking-head"><span className="knowledge-scan" aria-hidden="true"><i /><i /><i /><b /></span><div><b>Building a verified answer</b><small>Working only within {scopeProduct.toUpperCase()} · {selectedModelName}</small></div><span className="thinking-live"><i /> Live</span></div><div className="thinking-current" aria-live="polite"><i /><span key={thinkingStep}>{THINKING_STEPS[thinkingStep]}</span></div><div className="thinking-skeleton"><i /><i /><i /></div></div></div>}
          </div>
          <div className="composer-wrap">
            <div className="scope-bar" aria-label="Knowledge scope"><div className="scope-heading"><span>Answer scope</span><small>Choose the product and account model for this answer</small><button type="button" className={`scope-default${scopeIsDefault ? ' saved' : ''}`} disabled={scopeIsDefault} onClick={saveDefaultScope}>{scopeIsDefault ? '✓ My default' : '☆ Set as my default'}</button></div><ScopeSelect label="Product" value={scopeProduct} groups={productGroups} onChange={(next) => saveScope(next, 'all')} /><ScopeSelect label="Account model" value={scopeModel} groups={modelGroups} onChange={(next) => saveScope(scopeProduct, next)} className="scope-model" /></div>
            {scopeNotice && <div className="scope-notice" role="status"><div><b>{scopeNotice.title}</b><span>{scopeNotice.text}</span></div>{scopeModel !== 'all' && <button onClick={() => saveScope(scopeProduct, 'all')}>Search all {scopeProduct.toUpperCase()} models</button>}</div>}
            <div className="composer"><textarea value={input} placeholder={`Ask about ${selectedModelName}…`} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); send(); } }} /><button onClick={() => send()} disabled={!input.trim() || loading} aria-label="Send">↑</button></div><div className="composer-foot"><div className="composer-note">Review the confidence and verified source before sending the answer.</div></div></div>
        </section>

        <aside className="insights-rail">
          <div className="rail-head"><span className="live-dot" /><div><b>Knowledge health</b><small>{statsLoading ? 'Connecting to live knowledge…' : stats?.healthy ? 'All systems operational' : 'Status unavailable'}</small></div></div>
          {role === 'admin' && syncing ? <section className={`rail-sync-console ${/^Retrying/i.test(syncState.headline) ? 'is-retrying' : ''}`} aria-live="polite">
            <div className="rail-sync-top"><div className="rail-sync-orbit" aria-hidden="true"><i /><i /><b>↻</b></div><div className="rail-sync-heading"><span>Live knowledge update</span><strong>{syncState.headline}</strong><small><b>{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</b> elapsed · {syncPhaseLabel}</small></div></div>
            <div className="rail-sync-steps" aria-label="Update phases">{[['1', 'Compare'], ['2', 'Index'], ['3', 'Finish']].map(([number, label], index) => <div key={label} className={syncPhaseIndex > index + 1 ? 'done' : syncPhaseIndex === index + 1 ? 'active' : ''}><i>{syncPhaseIndex > index + 1 ? '✓' : number}</i><span>{label}</span></div>)}</div>
            <div className={`rail-sync-track ${syncPercent === 0 ? 'indeterminate' : ''}`} role="progressbar" aria-label={syncPhaseLabel} aria-valuemin="0" aria-valuemax="100" aria-valuenow={syncPercent || undefined}><i style={syncPercent ? { width: `${syncPercent}%` } : undefined} /></div>
            <div className="rail-sync-progress-copy"><span>{syncProgress.phase === 'indexing' ? `${syncProgress.processed} of ${syncQueueTotal} changes indexed` : syncProgress.phase === 'complete' ? 'Knowledge is searchable and completion is saved' : `${syncProgress.scanned || 0} of ${syncProgress.target || stats?.totalArticles || 0} saved articles compared`}</span><b>{syncPercent ? `${syncPercent}%` : 'LIVE'}</b></div>
            <div className="rail-sync-counts">{[['Checked', syncProgress.scanned || 0], ['New', syncProgress.newFound || 0], ['Edited', syncProgress.updatedFound || 0], ['Indexed', syncProgress.processed || 0], ['Queued', syncProgress.remaining || 0], ['Removed', syncProgress.deleted || 0]].map(([label, value]) => <div key={label} className={Number(value) > 0 ? 'has-value' : ''}><strong>{Number(value).toLocaleString()}</strong><span>{label}</span></div>)}</div>
            <div className="rail-sync-feed">{syncState.details.slice(-4).map((detail, index) => <p key={`${detail}-${index}`}><i>{index === syncState.details.slice(-4).length - 1 ? '→' : '✓'}</i><span>{detail}</span></p>)}</div>
            {syncProgress.titles.length > 0 && <div className="rail-sync-latest"><span>Articles made searchable</span>{syncProgress.titles.slice(0, 3).map((title) => <small key={title}>{title}</small>)}</div>}
            <button className="rail-sync-cancel" onClick={() => { cancelRef.current = true; abortRef.current?.abort(); }}>Pause after this safe checkpoint</button>
          </section> : <>
            {role === 'admin' && syncState.details.length > 0 && <section className="metric-card update-time" role="status"><span>Last update in this tab</span><strong>{syncState.headline}</strong>{syncState.details.slice(-4).map((detail, index) => <small key={index}>{detail}</small>)}</section>}
            <div className="metric-card storage-health-card"><div className="storage-health-head"><span>Live database storage</span><strong>{statsLoading && !stats ? 'Checking…' : stats?.storageHealth ? (stats.storageHealth.percentUsed == null ? formatStorage(stats.storageHealth.databaseBytes) : `${stats.storageHealth.percentUsed.toFixed(1)}%`) : 'Reading unavailable'}</strong></div>{stats?.storageHealth ? <>{stats.storageHealth.percentUsed != null && <div className="storage-health-track"><i style={{ width: `${Math.min(100, Math.max(0, stats.storageHealth.percentUsed))}%` }} /></div>}<small>{formatStorage(stats.storageHealth.databaseBytes)}{stats.storageHealth.databaseLimitBytes ? ` of ${formatStorage(stats.storageHealth.databaseLimitBytes)}` : ''} · database size measured live</small>{stats.storageHealth.databaseLimitBytes == null && role === 'admin' && <small>Set your database allowance in Admin → Restore from report to show a percentage.</small>}</> : <small>{statsLoading && !stats ? 'Loading the latest health reading in the background…' : stats?.storageHealthStatus === 'setup_required' && role === 'admin' ? 'Run the SQL supplied with Admin → Restore from report once to enable the live reading.' : 'The live database reading is temporarily unavailable.'}</small>}</div>
            <div className="metric-card model-card"><span>Answering model</span><div className="model-provider-row"><ProviderLogo provider={stats?.answerProvider || 'openai'} showLabel={false}/><strong>{statsLoading && !stats ? 'Checking…' : stats?.answerProvider === 'groq' ? 'Groq' : stats?.answerProvider === 'gemini' ? 'Gemini' : 'OpenAI'}</strong></div><small>{statsLoading && !stats ? 'Loading saved configuration…' : stats?.answerModel || 'Unavailable'}</small><em>Fallback controlled in Admin</em></div>
            <div className="metric-card primary"><span>Published articles</span><strong>{stats?.totalArticles?.toLocaleString() ?? '—'}</strong><small>Total articles stored and available</small></div>
            <div className="metric-grid"><div className="metric-card"><span>Indexed</span><strong>{stats?.indexedArticles?.toLocaleString() ?? '—'}</strong></div><div className="metric-card"><span>Queued</span><strong>{stats?.queuedArticles?.toLocaleString() ?? '—'}</strong></div></div>
            <div className="metric-card sections-metric"><span>▦ Searchable passages</span><strong>{stats?.totalChunks?.toLocaleString() ?? '—'}</strong><small>Focused pieces used for retrieval</small></div>
            <div className="metric-card update-time knowledge-time"><span>↻ Knowledge update status</span>{stats?.latestFaq ? <><strong>{stats.latestFaq.title || 'Untitled FAQ'}</strong><small>Latest article indexed: {formatDhaka(stats.latestFaq.last_indexed_at)}</small><small>Article updated: {stats.latestFaq.updated_at ? formatDhaka(typeof stats.latestFaq.updated_at === 'number' ? stats.latestFaq.updated_at * 1000 : stats.latestFaq.updated_at) : 'Not recorded'}</small>{/^https?:\/\//i.test(stats.latestFaq.url || '') && <a href={stats.latestFaq.url} target="_blank" rel="noreferrer">Open FAQ ↗</a>}</> : <small>No completed FAQ sync recorded.</small>}<small>Last automatic update: {stats?.lastSyncAt ? formatDhaka(stats.lastSyncAt) : 'Not recorded'}</small><small>Last manual update: {stats?.lastManualSyncAt ? formatDhaka(stats.lastManualSyncAt) : 'Not recorded'}</small>{role === 'admin' && <button className="rail-sync-trigger" onClick={checkUpdates}>Check for updates</button>}</div>
            <div className="metric-card update-time notice-time"><span>▤ Latest CEx Notice covered</span>{stats?.latestNotice ? <><strong>{stats.latestNotice.title}</strong><small>{stats.latestNotice.posted_by || 'Author not recorded'}</small><small>Posted: {formatDhaka(stats.latestNotice.posted_at)}</small>{/^https?:\/\//i.test(stats.latestNotice.source_url || '') && <a href={stats.latestNotice.source_url} target="_blank" rel="noreferrer">Open Notice ↗</a>}</> : <small>No Notice available for this account</small>}<small>Search index refreshed: {stats?.noticesUpdatedAt ? formatDhaka(stats.noticesUpdatedAt) : 'Not recorded'}</small></div>
            {role === 'admin' && <div className="metric-card dispute-metric"><span>Pending disputes</span><strong>{stats?.pendingDisputes ?? '—'}</strong><Link href="/admin">Review in Admin →</Link></div>}
            <div className="rail-tip"><b>Confidence guide</b><p><span className="dot high" />85–100: strong direct support</p><p><span className="dot medium" />65–84: review suggested</p><p><span className="dot low" />Below 65: verify carefully</p></div>
          </>}
        </aside>
      </div>

      {disputeIndex !== null && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setDisputeIndex(null)}><div className="modal-card"><div className="modal-icon">⚑</div><h2>Dispute this answer?</h2><p>Explain exactly what appears incorrect or incomplete. Your reason is required and will be reviewed by an Admin.</p><label htmlFor="dispute-reason">Reason for dispute</label><textarea id="dispute-reason" value={disputeReason} onChange={(event) => setDisputeReason(event.target.value)} placeholder="Example: The Performance Reward cycle is outdated for the Stellar Instant Account…" autoFocus />{disputeError && <div className="inline-error">{disputeError}</div>}<div className="modal-actions"><button className="btn btn-secondary" onClick={() => setDisputeIndex(null)}>Cancel</button><button className="btn btn-danger" onClick={submitDispute} disabled={submittingDispute}>{submittingDispute ? 'Submitting…' : 'Submit dispute'}</button></div></div></div>}
      {session && (entryChecking || workspaceEntry || acknowledgementError) && <div className="entry-gate" role="presentation"><section className="entry-card" role="dialog" aria-modal="true" aria-labelledby="entry-title"><div className="entry-brand"><Logo /><span>Daily review acknowledgement</span></div>{entryChecking && !workspaceEntry ? <><h2 id="entry-title">Checking today’s acknowledgement…</h2><DataLoader title="Loading access notice" detail="Checking your acknowledgement record…" /></> : acknowledgementError && !workspaceEntry ? <><h2 id="entry-title">Acknowledgement unavailable</h2><div className="inline-error">{acknowledgementError}</div><button className="btn btn-primary entry-ack" onClick={() => loadWorkspaceEntry()} disabled={entryChecking}>{entryChecking ? 'Trying again…' : 'Try again'}</button></> : <>{workspaceEntry.showRelease && <><span className="eyebrow">New release</span><h2 id="entry-title">{workspaceEntry.release.title}</h2><ul className="release-list">{workspaceEntry.release.changes.map((change) => <li key={change}>{change}</li>)}</ul></>} {!workspaceEntry.showRelease && <h2 id="entry-title">Before you continue</h2>}<div className="qc-warning"><b>Review responsibility</b><p>{workspaceEntry.disclaimer}</p></div>{acknowledgementError && <div className="inline-error">{acknowledgementError}</div>}<button className="btn btn-primary entry-ack" onClick={acknowledgeWorkspace} disabled={acknowledging}>{acknowledging ? 'Recording acknowledgement…' : 'I understand — continue'}</button><small>Your name, email, date, time, and acknowledgement version will be recorded.</small></>}</section></div>}
      {clarification && <div className="clarify-backdrop" role="presentation"><section className="clarify-dialog" role="dialog" aria-modal="true" aria-labelledby="clarify-title"><div className="clarify-icon">?</div><span className="eyebrow">One detail needed</span><h2 id="clarify-title">{clarification.question}</h2><p>{clarification.reason || 'This detail determines which FAQ rule applies. Select the option that matches the customer’s situation.'}</p><div className="clarify-choices">{clarification.choices.map((choice) => <button key={choice.value || choice} onClick={() => answerClarification(choice)}><span className="clarify-choice-copy"><b>{choice.label || choice}</b>{choice.description && <small>{choice.description}</small>}</span><span className="clarify-arrow">→</span></button>)}</div><div className="clarify-other"><label htmlFor="clarify-other">None of these? Add the exact missing detail</label><div><input id="clarify-other" value={clarificationOther} onChange={(e) => setClarificationOther(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && answerClarification(clarificationOther)} placeholder="Type the customer’s Account model or intent…" autoFocus /><button className="btn btn-primary" disabled={!clarificationOther.trim()} onClick={() => answerClarification(clarificationOther)}>Use this detail</button></div></div><button className="clarify-cancel" onClick={() => { setClarification(null); setClarificationOther(''); }}>Cancel</button></section></div>}
    </main>
  );
}
