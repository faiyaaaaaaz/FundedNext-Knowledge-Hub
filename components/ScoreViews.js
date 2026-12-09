import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChartCard, Donut, TONE_COLOR } from './ScoreCharts';
import { ActiveFilters, AgentFilter } from './ScoreFilters';
import { AgentBoard, AgentInsights, CriticalTiles, EfficiencyGauges, InsightBand, MetricRows } from './ScoreDash';
import {
  breachTone, buildInsights, clusterRows, dhakaDate, dhakaToday, efficiencyName, formatDuration, formatNumber, formatPercent,
  healthTone, intercomHref, kpiTiles, metricLabel, nextSort, outcomeInfo, sortAgents, targetText, toneWord, topCauses, trendGeometry, trendSummary,
} from './scoreHelpers.mjs';

const GLYPH = { good: '✓', warn: '!', bad: '✕', none: '' };
const L2_TABS = [{ track: 'email', label: 'Email' }, { track: 'pstf', label: 'PSTF' }];

// ---------------------------------------------------------------------------
// Data + filters
// ---------------------------------------------------------------------------
function useScoreQuery(request, action, body) {
  const [state, setState] = useState({ loading: true, data: null, error: '' });
  const [nonce, setNonce] = useState(0);
  const requestRef = useRef(request);
  requestRef.current = request;
  const key = JSON.stringify(body);
  // Any score change (an edit, a re-audit, a whole-batch rerun) refreshes every dashboard that is on screen.
  useEffect(() => {
    const refresh = () => setNonce((value) => value + 1);
    window.addEventListener('audit-scores-changed', refresh);
    return () => window.removeEventListener('audit-scores-changed', refresh);
  }, []);
  useEffect(() => {
    let live = true;
    setState({ loading: true, data: null, error: '' });
    Promise.resolve()
      .then(() => requestRef.current(action, JSON.parse(key)))
      .then((data) => { if (live) setState({ loading: false, data, error: '' }); })
      .catch((err) => { if (live) setState({ loading: false, data: null, error: (err && err.message) || 'Could not load scores.' }); });
    return () => { live = false; };
  }, [action, key, nonce]);
  return { ...state, retry: () => setNonce((value) => value + 1) };
}

export function ConversationSearch({ request, onOpen }) {
  const [value, setValue] = useState('');
  const id = value.trim();
  return <section className="scv-lookup" aria-label="Conversation search">
    <label htmlFor="audit-conversation-search">Find a saved result</label>
    <input id="audit-conversation-search" type="search" autoComplete="off"
      placeholder="Search by conversation ID or agent name" value={value} onChange={event => setValue(event.target.value)} />
    {id && (/^\d{1,40}$/.test(id) || id.replace(/[^a-z0-9]/gi, '').length >= 2
      ? <ConversationMatches key={id} id={id} request={request} onOpen={onOpen} />
      : <p role="status">Type a conversation ID or at least two letters of an agent name.</p>)}
  </section>;
}

function ConversationMatches({ id, request, onOpen }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const live = useRef(false);
  const latest = useRef(request);
  latest.current = request;
  useEffect(() => {
    live.current = true;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const response = await latest.current('search-results', { query: id });
        if (active) setItems(response.items);
      } catch (err) { if (active) setError(err.message || 'Search failed.'); }
    }, 300);
    return () => { active = false; live.current = false; clearTimeout(timer); };
  }, [id, attempt]);
  async function open(resultId) {
    setOpening(true);
    try {
      const response = await latest.current('score-result', { resultId });
      if (live.current) onOpen(response.result);
    } catch (err) { if (live.current) setError(err.message || 'Could not open result.'); }
    finally { if (live.current) setOpening(false); }
  }
  if (error) return <InlineError message={error} onRetry={() => { setError(''); setItems(null); setAttempt(n => n + 1); }} />;
  if (!items?.length) return <p role="status">{items ? 'No saved result found.' : 'Searching…'}</p>;
  return <ul>{items.map(item => <li key={item.id}><button type="button" disabled={opening} onClick={() => open(item.id)}>
    <strong>{item.conversationId || id}</strong><span>{item.agentName}{Number.isFinite(item.total) ? ` · ${Math.round(item.total * 1000) / 10}%` : ''} · {new Date(item.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })} Dhaka</span><b aria-hidden="true">→</b>
  </button></li>)}</ul>;
}

function useScoreFilters(level) {
  const [range, setRange] = useState(() => ({ from: dhakaToday(-29), to: dhakaToday() }));
  const [source, setSource] = useState('scorecard');
  const [track, setTrack] = useState(level === 'L2' ? 'email' : 'live_chat');
  const [agentIds, setAgentIds] = useState([]);
  const [agentOptions, setAgentOptions] = useState([]);
  // Keep the last known list so the picker stays usable while new numbers load.
  const remember = (list) => { if (Array.isArray(list) && list.length) setAgentOptions((current) => (JSON.stringify(current) === JSON.stringify(list) ? current : list)); };
  return { ...range, setRange: (from, to) => setRange({ from, to }), source, setSource, track, setTrack, agentIds, setAgentIds, agentOptions, remember };
}

function FilterBar({ level, filters, DateFilter }) {
  const { from, to, setRange, source, setSource, track, setTrack, agentIds, setAgentIds, agentOptions } = filters;
  const defaultFrom = dhakaToday(-29); const defaultTo = dhakaToday();
  const chips = [
    ...(agentIds.length ? [{ key: 'agents', label: `${agentIds.length} agent${agentIds.length === 1 ? '' : 's'}: ${agentIds.map((id) => agentOptions.find((item) => String(item.agentId) === String(id))?.agentName).filter(Boolean).slice(0, 3).join(', ')}${agentIds.length > 3 ? '…' : ''}`, onRemove: () => setAgentIds([]) }] : []),
    ...(from !== defaultFrom || to !== defaultTo ? [{ key: 'dates', label: `Conversations from ${from} to ${to}`, onRemove: () => setRange(defaultFrom, defaultTo) }] : []),
  ];
  const tabs = level === 'L2' && source === 'scorecard' ? L2_TABS : null;
  function onTabKey(event, index) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    setTrack(next.track);
    const node = event.currentTarget.parentElement.querySelector(`[data-track="${next.track}"]`);
    if (node) node.focus();
  }
  return (
    <>
    <div className="scv-filters">
      <div className="scv-filter-field">
        {DateFilter ? (
          <DateFilter from={from} to={to} onApply={(nextFrom, nextTo) => setRange(nextFrom, nextTo)} />
        ) : (
          <div className="scv-dates">
            <label><span>From</span><input type="date" value={from} max={to} onChange={(event) => event.target.value && setRange(event.target.value, to)} /></label>
            <label><span>To</span><input type="date" value={to} min={from} onChange={(event) => event.target.value && setRange(from, event.target.value)} /></label>
          </div>
        )}
      </div>
      <div className="scv-filter-field">
        <AgentFilter options={agentOptions.map((item) => ({ id: item.agentId, name: item.agentName, count: item.count }))} value={agentIds} onChange={setAgentIds} />
      </div>
      <div className="scv-segment" role="group" aria-label="Evaluation source">
        <button type="button" aria-pressed={source === 'scorecard'} className={source === 'scorecard' ? 'active' : ''} onClick={() => setSource('scorecard')}>Scorecard</button>
        <button type="button" aria-pressed={source === 'legacy'} className={source === 'legacy' ? 'active' : ''} onClick={() => setSource('legacy')}>Old Metrics Evaluations</button>
      </div>
      {tabs && (
        <div className="scv-tabs" role="tablist" aria-label="Channel">
          {tabs.map((tab, index) => (
            <button key={tab.track} type="button" role="tab" data-track={tab.track} aria-selected={track === tab.track} tabIndex={track === tab.track ? 0 : -1} className={track === tab.track ? 'active' : ''} onClick={() => setTrack(tab.track)} onKeyDown={(event) => onTabKey(event, index)}>{tab.label}</button>
          ))}
        </div>
      )}
    </div>
    <ActiveFilters chips={chips} onClearAll={() => { setAgentIds([]); setRange(defaultFrom, defaultTo); }} />
    </>
  );
}

function pickTrack(data, wanted, source) {
  const list = data?.tracks || [];
  if (source === 'legacy') return list[0] || null;
  return list.find((item) => item.track === wanted) || list[0] || null;
}

function Skeleton({ rows = 4, tiles = false }) {
  return (
    <div className="scv-skeleton" role="status" aria-label="Loading scores">
      {tiles && <div className="scv-skel-tiles">{[0, 1, 2, 3, 4].map((i) => <span key={i} className="scv-skel scv-skel-tile" />)}</div>}
      {Array.from({ length: rows }).map((_, i) => <span key={i} className="scv-skel scv-skel-row" style={{ width: `${100 - (i % 3) * 9}%` }} />)}
    </div>
  );
}

function InlineError({ message, onRetry }) {
  return (
    <div className="scv-error" role="alert">
      <span>{message}</span>
      <button type="button" onClick={onRetry}>Try again</button>
    </div>
  );
}

function Chip({ tone = 'none', children, title }) {
  return <span className={`scv-pill ${tone}`} title={title}>{GLYPH[tone] ? <i aria-hidden="true">{GLYPH[tone]}</i> : null}{children}</span>;
}

// ---------------------------------------------------------------------------
// Metric Scores
// ---------------------------------------------------------------------------
function Kpis({ overview, previous, open }) {
  return (
    <div className="scv-kpis">
      {kpiTiles(overview, previous).map((tile) => (
        <div key={tile.key} className="scv-kpi">
          {tile.value === 'n/a' ? <span className="scv-kpi-label">{tile.label}</span> : <button type="button" className="scv-card-action scv-kpi-label" onClick={() => open(tile.label, 'total', false, tile.key)}>{tile.label}<small className="scv-open-hint">View conversations ↗</small></button>}
          <strong>{tile.value}</strong>
          <span className={`scv-delta ${tile.change.tone}`} aria-label={tile.change.label}>
            {tile.change.arrow && <i aria-hidden="true">{tile.change.arrow}</i>}
            {tile.change.text}
            {tile.change.delta !== null && <small> vs previous</small>}
          </span>
        </div>
      ))}
    </div>
  );
}

function TrendChart({ trend, open }) {
  const geo = useMemo(() => trendGeometry(trend), [trend]);
  const hasPass = geo.pass.points.length > 0;
  if (!geo.avg.points.length) return <p className="scv-muted">No weekly data in this period.</p>;
  const step = Math.ceil(geo.labels.length / 8);
  return (
    <div className="scv-trend">
      <div className="scv-legend" aria-hidden="true">
        <span><i className="line avg" />Average score</span>
        {hasPass && <span><i className="line pass" />Pass rate</span>}
      </div>
      <svg viewBox={`0 0 ${geo.width} ${geo.height}`} role="img" aria-label={trendSummary(trend)} className="scv-trend-svg">
        {geo.ticks.map((tick) => (
          <g key={tick.value}>
            <line x1={geo.pad.left} x2={geo.width - geo.pad.right} y1={tick.y} y2={tick.y} className="grid" />
            <text x={geo.pad.left - 8} y={tick.y + 4} textAnchor="end" className="axis">{tick.value}%</text>
          </g>
        ))}
        {geo.labels.map((label, index) => (index % step === 0 ? <text key={label.week} x={label.x} y={geo.height - 10} textAnchor="middle" className="axis">{label.week.slice(5)}</text> : null))}
        <path d={geo.avg.path} className="series avg" fill="none" />
        {hasPass && <path d={geo.pass.path} className="series pass" fill="none" />}
        {geo.avg.points.map((point) => <circle key={`a${point.week}`} cx={point.x} cy={point.y} r="5" className="dot avg sx-hit" role="button" tabIndex={0} onClick={() => open(`Week starting ${point.week}`, 'total', false, undefined, point.week)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(`Week starting ${point.week}`, 'total', false, undefined, point.week); } }}><title>{`Week of ${point.week}: average score ${formatPercent(point.value)}, ${point.evaluated} evaluated`}</title></circle>)}
        {hasPass && geo.pass.points.map((point) => <rect key={`p${point.week}`} x={point.x - 3.5} y={point.y - 3.5} width="7" height="7" className="dot pass"><title>{`Week of ${point.week}: pass rate ${formatPercent(point.value)}`}</title></rect>)}
      </svg>
      <details className="scv-data-table">
        <summary>View trend as a table</summary>
        <table className="scv-table">
          <thead><tr><th scope="col">Week starting</th><th scope="col" className="num">Evaluated</th><th scope="col" className="num">Average score</th>{hasPass && <th scope="col" className="num">Pass rate</th>}</tr></thead>
          <tbody>{trend.map((row) => <tr key={row.week}><th scope="row"><button type="button" className="scv-detail-action" onClick={() => open(`Week starting ${row.week}`, 'total', false, undefined, row.week)}>{row.week}</button></th><td className="num">{row.evaluated}</td><td className="num">{formatPercent(row.avgScore)}</td>{hasPass && <td className="num">{formatPercent(row.passRate)}</td>}</tr>)}</tbody>
        </table>
      </details>
    </div>
  );
}

function OutcomeCard({ overview, open }) {
  const evaluated = Number(overview.evaluated) || 0;
  const critical = Math.round((Number(overview.criticalRate) || 0) / 100 * evaluated);
  const passed = Math.round((Number(overview.passRate) || 0) / 100 * evaluated);
  const belowMark = Math.max(0, evaluated - passed - critical);
  return (
    <ChartCard title="Outcome mix" subtitle="Every evaluated conversation, by result. Select a result to see them.">
      <Donut ariaLabel="Outcome mix" centerValue={evaluated} centerLabel="evaluated" segments={[
        { key: 'pass', label: 'Passed', value: passed, color: TONE_COLOR.good, onClick: () => open('Passed conversations', 'total', false, 'pass') },
        { key: 'fail', label: 'Below pass mark', value: belowMark, color: TONE_COLOR.warn, onClick: () => open('Below the pass mark', 'total', false, 'fail') },
        { key: 'critical', label: 'Critical failure', value: critical, color: TONE_COLOR.bad, onClick: () => open('Critical failures', 'total', false, 'critical') },
      ]} />
    </ChartCard>
  );
}

function MetricTrack({ track, source, open }) {
  const overview = track.overview || {};
  const previous = track.previous || null;
  const legacy = source === 'legacy' || !!overview.legacy;
  const insights = useMemo(() => buildInsights(overview, previous, { track: track.track }), [overview, previous, track.track]);
  const clusters = useMemo(() => clusterRows(overview), [overview]);
  return (
    <section className="scv-track" aria-label={track.trackLabel}>
      <div className="scv-track-head">
        <h2>{legacy ? 'Old Metrics Evaluations' : track.trackLabel}</h2>
        {legacy && <p className="scv-muted">Quality, Efficiency and Complexity scored out of 10 on conversations audited before the scorecard.</p>}
      </div>
      {!overview.evaluated ? (
        <p className="scv-empty">No evaluated conversations in this period.</p>
      ) : (
        <>
          <InsightBand insights={insights} open={open} />
          <Kpis open={open} overview={overview} previous={previous} />
          <section className="sx-section" aria-label="Scorecard breakdown">
            <header className="sx-head"><h3>Scorecard breakdown</h3><p>Every part of the scorecard. Select any item to open its conversations.</p></header>
            {!legacy && <CriticalTiles open={open} items={overview.critical} />}
            <MetricRows clusters={clusters} legacy={legacy} open={open} />
            {!legacy && <EfficiencyGauges open={open} items={overview.efficiency} track={track.track} />}
          </section>
          <div className="sx-two">
            {!legacy && <OutcomeCard overview={overview} open={open} />}
            <ChartCard title="Weekly trend" subtitle="Average score and pass rate by week. Select a point to open that week.">
              <TrendChart open={open} trend={overview.trend || []} />
            </ChartCard>
          </div>
        </>
      )}
    </section>
  );
}
export function MetricScoresView({ level = 'L1', request, onOpenResult, DateFilter }) {
  const filters = useScoreFilters(level);
  const [drawer, setDrawer] = useState(null);
  const query = useScoreQuery(request, 'score-overview', { level, from: filters.from, to: filters.to, source: filters.source, agentIds: filters.agentIds });
  useEffect(() => { filters.remember(query.data?.agentOptions); }, [query.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const track = pickTrack(query.data, filters.track, filters.source);
  return (
    <div className="scv-view" data-level={level}>
      <FilterBar level={level} filters={filters} DateFilter={DateFilter} />
      <div className="scv-body" role={level === 'L2' && filters.source === 'scorecard' ? 'tabpanel' : undefined}>
        {query.loading ? <Skeleton tiles rows={5} />
          : query.error ? <InlineError message={query.error} onRetry={query.retry} />
            : track ? <MetricTrack track={track} source={filters.source} open={(label, metric = 'total', failedOnly = false, subset, week) => setDrawer({ label, metric, failedOnly, subset, week, allAgents: true, agentName: 'Conversations', track: track.track, trackLabel: track.trackLabel })} />
              : <p className="scv-empty">No scores in this period.</p>}
      </div>
      {drawer && <ScoreDrawer target={drawer} level={level} from={filters.from} to={filters.to} source={filters.source} agentIds={filters.agentIds} request={request} onOpenResult={onOpenResult} onClose={() => setDrawer(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Agent Scores
// ---------------------------------------------------------------------------
function ScoreChip({ value, tone, label, onClick, suffix = '%' }) {
  const has = value !== null && value !== undefined && Number.isFinite(Number(value));
  const text = has ? `${Math.round(Number(value) * 10) / 10}${suffix}` : 'n/a';
  return (
    <button type="button" className={`scv-chip ${tone}`} onClick={onClick} aria-label={`${label}: ${text}, ${toneWord(tone)}. Show conversations`} title={`${label}: ${toneWord(tone)}`}>
      {GLYPH[tone] ? <i aria-hidden="true">{GLYPH[tone]}</i> : null}{text}
    </button>
  );
}

function unionBy(list, pick) {
  const seen = new Map();
  for (const agent of list) for (const item of pick(agent) || []) if (!seen.has(item.key)) seen.set(item.key, item);
  return [...seen.values()];
}

function AgentsTable({ group, source, onOpen }) {
  const [detailed, setDetailed] = useState(false);
  const [section, setSection] = useState('scores');
  const showClusters = detailed && (source === 'legacy' || section === 'scores');
  const showEfficiency = detailed && source !== 'legacy' && section === 'timing';
  const [sort, setSort] = useState(null);
  const agents = useMemo(() => sortAgents(group.agents, sort), [group.agents, sort]);
  const legacy = source === 'legacy';
  const clusters = useMemo(() => unionBy(group.agents, (agent) => agent.clusters), [group.agents]);
  const criticalDefs = useMemo(() => unionBy(group.agents, (agent) => agent.critical), [group.agents]);
  const efficiency = useMemo(() => unionBy(group.agents, (agent) => agent.efficiency), [group.agents]);
  const clusterName = (cluster) => (cluster.key === 'efficiency' && !legacy ? 'Efficiency Metrics' : cluster.name);
  const open = (agent, metric, failedOnly = false) => onOpen({
    track: group.track, trackLabel: group.trackLabel, agentId: agent.agentId, agentName: agent.agentName, metric, failedOnly,
    label: metricLabel(metric, { clusters: agent.clusters, critical: agent.critical, efficiency: agent.efficiency, track: group.track, legacy }),
  });
  const sortable = (key, label, className = '') => (
    <th key={key} scope="col" className={className} aria-sort={sort?.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="scv-sort" onClick={() => setSort((current) => nextSort(current, key))}>
        {label}<i aria-hidden="true">{sort?.key === key ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}</i>
      </button>
    </th>
  );
  return (
    <>
    <div className="scv-segment" role="group" aria-label="Table detail"><button type="button" className={!detailed ? "active" : ""} aria-pressed={!detailed} onClick={() => setDetailed(false)}>Summary</button><button type="button" className={detailed ? "active" : ""} aria-pressed={detailed} onClick={() => setDetailed(true)}>Metric breakdown</button></div>
    {detailed && !legacy && <label className="scv-column-select">Breakdown <select value={section} onChange={event => setSection(event.target.value)}><option value="scores">Scorecard metrics</option><option value="timing">Response and handling times</option><option value="critical">Critical checks</option></select></label>}
    <div className="scv-table-wrap scv-agents-wrap">
      <table className="scv-table scv-agents">
        <thead>
          <tr>
            {sortable('agent', 'Agent', 'sticky')}
            {sortable('evaluated', 'Evaluated', 'num')}
            {sortable('total', 'Total score', 'num')}
            {showClusters && clusters.map((cluster) => sortable(`cluster:${cluster.key}`, clusterName(cluster), 'num'))}
            {!legacy && (!detailed || section === 'critical') && sortable('critical', 'Critical', 'num')}
            {showEfficiency && <th scope="col">Efficiency</th>}
          </tr>
        </thead>
        <tbody>
          {agents.map((agent) => (
            <tr key={agent.agentId}>
              <th scope="row" className="sticky"><button className="scv-agent-link" onClick={() => open(agent, 'total')}>{agent.agentName}<small>View reviews →</small></button></th>
              <td className="num">{formatNumber(agent.evaluated)}</td>
              <td className="num"><ScoreChip value={agent.avgScore} tone={healthTone(agent.avgScore)} label={`${agent.agentName} total score`} onClick={() => open(agent, 'total')} /></td>
              {showClusters && clusters.map((def) => {
                const cluster = (agent.clusters || []).find((item) => item.key === def.key);
                return (
                  <td key={def.key} className="num">
                    {cluster && cluster.evaluated > 0
                      ? <ScoreChip value={cluster.keptPercent} tone={healthTone(cluster.keptPercent)} label={`${agent.agentName}, ${clusterName(def)}`} onClick={() => open(agent, def.key)} />
                      : <span className="scv-muted">n/a</span>}
                  </td>
                );
              })}
              {!legacy && (!detailed || section === 'critical') && (
                <td className="num">
                  {(() => {
                    const failed = (agent.critical || []).filter((item) => item.failed > 0);
                    if (!failed.length) return <Chip tone="good">None</Chip>;
                    return (
                      <span className="scv-chip-row">
                        {failed.map((item) => (
                          <button key={item.key} type="button" className="scv-chip bad" title={item.name} aria-label={`${agent.agentName}, ${item.name}: ${item.failed} failed. Show conversations`} onClick={() => open(agent, item.key, true)}>
                            <i aria-hidden="true">✕</i>{item.name.length > 22 ? `${item.name.slice(0, 20)}...` : item.name} {item.failed}
                          </button>
                        ))}
                      </span>
                    );
                  })()}
                </td>
              )}
              {showEfficiency && (
                <td>
                  <span className="scv-chip-row">
                    {efficiency.map((def) => {
                      const item = (agent.efficiency || []).find((entry) => entry.key === def.key);
                      if (!item || !item.measured) return null;
                      const name = efficiencyName(def.key, group.track, def.label).short;
                      const tone = breachTone(item.breachRate);
                      return (
                        <button key={def.key} type="button" className={`scv-chip ${tone}`} aria-label={`${agent.agentName}, ${name}: ${formatPercent(item.breachRate)} breach rate. Show conversations`} title={`${name}: ${formatPercent(item.breachRate)} breach rate over ${item.measured} measured`} onClick={() => open(agent, `efficiency:${def.key}`, item.breaches > 0)}>
                          {GLYPH[tone] ? <i aria-hidden="true">{GLYPH[tone]}</i> : null}{name} {formatPercent(item.breachRate, 0)}
                        </button>
                      );
                    })}
                  </span>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

function efficiencyChip(item, track) {
  const tone = item.status === 'hit' ? 'good' : item.status === 'breach' ? 'bad' : 'none';
  const word = item.status === 'hit' ? 'met' : item.status === 'breach' ? 'breach' : 'not measured';
  return <Chip key={item.key} tone={tone} title={item.key === 'aht' ? 'Average Handling Time' : `Target ${targetText(item.target)}`}>{efficiencyName(item.key, track, item.label).short} {item.value === null || item.value === undefined ? '' : `${formatDuration(item.value)} `}{word}</Chip>;
}

function metricLine(item, metric, track) {
  if (item.track === 'legacy') return <span>{metric === 'total' ? 'Final score' : 'Score'} <b>{Number.isFinite(item.metricScore) ? `${item.metricScore} of ${item.metricMax}` : 'n/a'}</b></span>;
  if (metric === 'total') return <span>Total score <b>{formatPercent(item.total)}</b></span>;
  if (metric.startsWith('efficiency:')) {
    const target = (item.efficiency || []).find((entry) => entry.key === metric.slice(11))?.target;
    // AHT allowances are never shown to readers, so agents cannot time themselves against them.
    if (metric === 'efficiency:aht') return <span>Handling time <b>{item.metricScore === null || item.metricScore === undefined ? 'n/a' : formatDuration(item.metricScore)}</b></span>;
    return <span>Measured <b>{item.metricScore === null || item.metricScore === undefined ? 'n/a' : formatDuration(item.metricScore)}</b> against a target of <b>{targetText(target)}</b></span>;
  }
  if (item.metricMax !== null && item.metricMax !== undefined) return <span>Score <b>{item.metricScore} of {item.metricMax} points</b> <Chip tone={item.metricFailed ? 'bad' : 'good'}>{item.metricFailed ? 'Failed' : 'Met'}</Chip></span>;
  return <span>Critical check{item.criticalName ? <> · <b>{item.criticalName}</b></> : null} <Chip tone={item.metricFailed ? 'bad' : 'good'}>{item.metricFailed ? 'Failed' : 'Clear'}</Chip></span>;
}

function whyListed(item, metric) {
  if (item.track === 'legacy') return item.metricFailed ? 'Scored below full marks on this metric.' : '';
  if (metric.startsWith('efficiency:')) {
    const entry = (item.efficiency || []).find((e) => e.key === metric.slice(11));
    if (!entry) return '';
    const value = entry.value === null || entry.value === undefined ? 'not measured' : formatDuration(entry.value);
    if (entry.key === 'aht') return entry.status === 'breach' ? 'Flagged: the client waited longer than they should have for an answer or for the conversation to be wrapped up.' : entry.status === 'hit' ? `Handling time ${value} was acceptable.` : 'Handling time could not be measured.';
    return `${entry.status === 'breach' ? 'Missed' : entry.status === 'hit' ? 'Met' : 'Not measured against'} the ${targetText(entry.target)} target: ${value}.`;
  }
  if (!item.metricFailed) return '';
  const causes = (item.markedRootCauses || []).slice(0, 3);
  if (metric === 'total') return item.outcome === 'critical_fail' || item.criticalFailed ? 'A critical check failed, so the score is 0%.' : causes.length ? `Marks lost for: ${causes.join(', ')}.` : 'Below the pass mark.';
  if (item.criticalName) return 'A failed critical check sets the whole conversation score to 0%. Open the conversation to see the evidence.';
  return causes.length ? `Marks lost for: ${causes.join(', ')}.` : 'Marks were lost on this metric. Open the conversation to see why.';
}

export function ConversationRow({ item, metric, track, busy, onOpen }) {
  const outcome = outcomeInfo(item.outcome);
  const why = whyListed(item, metric);
  const scoreText = item.track === 'legacy' ? (Number.isFinite(item.metricScore) ? `${item.metricScore}/${item.metricMax}` : 'n/a') : formatPercent(item.total, 0);
  const timing = (item.efficiency || []).filter((entry) => ['frt', 'art', 'aht', 'sla'].includes(entry.key));
  return (
    <li className={`dr-row dr-${outcome.tone || 'none'}`}>
      <button type="button" className="dr-main" onClick={() => onOpen(item)} disabled={busy} aria-label={`Open conversation ${item.conversationId} review`}>
        <span className="dr-score"><b>{scoreText}</b><Chip tone={outcome.tone}>{outcome.label}</Chip></span>
        <span className="dr-body">
          <span className="dr-ids"><code>{item.conversationId}</code><strong>{item.agentName}</strong></span>
          <span className="dr-dates">Conversation {dhakaDate(item.conversationDate)}<i aria-hidden="true">·</i>Audited {dhakaDate(item.auditedAt)}{item.agentMessageCount != null ? <><i aria-hidden="true">·</i>{item.agentMessageCount} agent messages</> : null}</span>
          <span className="dr-metric">{metricLine(item, metric, track)}</span>
          {why ? <span className={`dr-why ${item.metricFailed || /Missed/.test(why) ? 'bad' : ''}`}>{why}</span> : null}
          {(timing.length > 0 || item.manualReview) && (
            <span className="dr-chips">
              {item.manualReview && <Chip tone="warn">Manual review</Chip>}
              {timing.map((entry) => efficiencyChip(entry, track))}
            </span>
          )}
        </span>
        <span className="dr-go" aria-hidden="true">{busy ? '…' : '→'}</span>
      </button>
      <a className="dr-link" href={intercomHref(item.conversationId)} target="_blank" rel="noopener noreferrer">Open in Intercom <span aria-hidden="true">↗</span></a>
    </li>
  );
}
function ScoreDrawer({ target, level, from, to, source, agentIds, request, onOpenResult, onClose }) {
  const [shown, setShown] = useState(false);
  const [failedOnly, setFailedOnly] = useState(!!target.failedOnly);
  const [opening, setOpening] = useState('');
  const [rowError, setRowError] = useState('');
  const closing = useRef(false);
  const panel = useRef(null);
  const closeButton = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const query = useScoreQuery(request, 'score-conversations', { level, track: target.track, agentId: target.agentId, allAgents: target.allAgents, subset: target.subset, week: target.week, metric: target.metric, from, to, source, agentIds, failedOnly });

  function dismiss() {
    if (closing.current) return;
    closing.current = true;
    setShown(false);
    const reduced = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => closeRef.current(), reduced ? 0 : 460);
  }
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  useEffect(() => {
    const previous = document.activeElement;
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => { setShown(true); if (closeButton.current) closeButton.current.focus(); }));
    function onKey(event) {
      // The review modal opens above this drawer; Escape belongs to it while it is open.
      if (document.querySelector('.audit-modal-backdrop')) return;
      if (event.key === 'Escape') { event.preventDefault(); dismissRef.current(); return; }
      if (event.key === 'Tab' && panel.current) {
        const nodes = [...panel.current.querySelectorAll('button:not([disabled]), a[href], input, [tabindex]:not([tabindex="-1"])')];
        if (!nodes.length) return;
        const first = nodes[0]; const last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }
    document.addEventListener('keydown', onKey);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('keydown', onKey); if (previous && previous.focus) previous.focus(); };
  }, []);

  async function openItem(item) {
    setRowError('');
    setOpening(String(item.resultId));
    try {
      const response = await request('score-result', { resultId: item.resultId });
      onOpenResult(response.result);
    } catch (err) {
      setRowError((err && err.message) || 'Could not open this result.');
    } finally {
      setOpening('');
    }
  }

  const data = query.data;
  const summary = useMemo(() => {
    const items = data?.items || [];
    if (!items.length) return null;
    const scored = items.map((item) => Number(item.total)).filter(Number.isFinite);
    return { shown: items.length, average: scored.length ? formatPercent(scored.reduce((sum, value) => sum + value, 0) / scored.length) : 'n/a', critical: items.filter((item) => item.criticalFailed || item.outcome === 'critical_fail').length, manual: items.filter((item) => item.manualReview).length };
  }, [data]);
  return createPortal(
    <div className={`scv-drawer-root ${shown ? 'open' : ''}`}>
      <div className="scv-backdrop" onMouseDown={dismiss} aria-hidden="true" />
      <aside className="scv-drawer" role="dialog" aria-modal="true" aria-labelledby="scv-drawer-title" ref={panel}>
        <header className="scv-drawer-head dr-head">
          <div className="dr-head-text">
            <span className="dr-kicker">{target.trackLabel}</span>
            <h2 id="scv-drawer-title">{target.allAgents ? 'All agents' : target.agentName}</h2>
            <div className="dr-context">
              <span className="dr-tag metric">{target.label}</span>
              <span className="dr-tag">{from} to {to}</span>
              {['pass', 'fail', 'critical', 'manual'].includes(target.subset) && <span className="dr-tag">{{ pass: 'Passed only', fail: 'Below pass mark only', critical: 'Critical failures only', manual: 'Manual review only' }[target.subset]}</span>}
              {target.week && <span className="dr-tag">Week of {target.week}</span>}
            </div>
          </div>
          <button type="button" className="scv-close" onClick={dismiss} aria-label="Close" ref={closeButton}>×</button>
        </header>
        <div className="dr-explain">
          <p>
            {failedOnly ? 'Conversations that failed ' : 'Every evaluated conversation for '}
            <b>{target.label}</b>
            {target.allAgents ? ' across all agents' : ` for ${target.agentName}`}.
            {data ? <> Showing <b>{data.count}</b> of {data.totalForAgent}.</> : null}
          </p>
          {summary && (
            <div className="dr-summary" aria-label="Summary of the list">
              <span><b>{summary.shown}</b><small>listed</small></span>
              <span><b>{summary.average}</b><small>average score</small></span>
              <span className={summary.critical ? 'bad' : ''}><b>{summary.critical}</b><small>critical</small></span>
              <span className={summary.manual ? 'warn' : ''}><b>{summary.manual}</b><small>manual review</small></span>
            </div>
          )}
        </div>
        {!['pass', 'fail', 'critical', 'manual'].includes(target.subset) && <div className="scv-drawer-tools">
          <button type="button" role="switch" aria-checked={failedOnly} className={`scv-switch ${failedOnly ? 'on' : ''}`} onClick={() => setFailedOnly((value) => !value)}>
            <span className="scv-switch-track" aria-hidden="true"><span /></span>Show only failed
          </button>
        </div>}        <div className="scv-drawer-body">
          {rowError && <InlineError message={rowError} onRetry={() => setRowError('')} />}
          {query.loading ? <Skeleton rows={6} />
            : query.error ? <InlineError message={query.error} onRetry={query.retry} />
              : data && data.items.length ? <ul className="dr-list">{data.items.map((item) => <ConversationRow key={item.resultId} item={item} metric={target.metric} track={target.track} busy={opening === String(item.resultId)} onOpen={openItem} />)}</ul>
                : <p className="scv-empty">{failedOnly ? 'No failed conversations for this metric.' : 'No conversations for this metric in this period.'}</p>}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

export function AgentScoresView({ level = 'L1', request, onOpenResult, DateFilter }) {
  const filters = useScoreFilters(level);
  const [drawer, setDrawer] = useState(null);
  const query = useScoreQuery(request, 'score-agents', { level, from: filters.from, to: filters.to, source: filters.source, agentIds: filters.agentIds });
  useEffect(() => { filters.remember(query.data?.agentOptions); }, [query.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const group = pickTrack(query.data, filters.track, filters.source);
  const idle = query.data?.noEvaluations || [];
  const openAgent = (agent, metric, failedOnly, label) => setDrawer({ track: group.track, trackLabel: group.trackLabel, agentId: agent.agentId, agentName: agent.agentName, metric, failedOnly, label: label || 'Total score' });
  return (
    <div className="scv-view" data-level={level}>
      <FilterBar level={level} filters={filters} DateFilter={DateFilter} />
      <div className="scv-body" role={level === 'L2' && filters.source === 'scorecard' ? 'tabpanel' : undefined}>
        {query.loading ? <Skeleton rows={7} />
          : query.error ? <InlineError message={query.error} onRetry={query.retry} />
            : (
              <section className="scv-track" aria-label={group?.trackLabel || 'Agent scores'}>
                <div className="scv-track-head">
                  <h2>{filters.source === 'legacy' ? 'Old Metrics Evaluations' : group?.trackLabel || 'Agent scores'}</h2>
                  <p className="scv-muted">Select a score to see the conversations behind it. Weakest agents are listed first.</p>
                </div>
                {group && group.agents.length > 0 && (
                  <>
                    <AgentInsights agents={group.agents} track={group.track} openAgent={openAgent} />
                    <AgentBoard group={group} legacy={filters.source === 'legacy'} openAgent={openAgent} />
                    <details className="sx-table-fold">
                      <summary>Compare agents in a table</summary>
                      <AgentsTable key={`${group.track}-${filters.source}`} group={group} source={filters.source} onOpen={setDrawer} />
                    </details>
                  </>
                )}
                {group && !group.agents.length && <p className="scv-empty">No agents were evaluated in this period.</p>}
                {idle.length > 0 && (
                  <details className="scv-idle">
                    <summary>No evaluations in this period ({idle.length})</summary>
                    <ul>{idle.map((agent) => <li key={agent.agentId}>{agent.agentName}</li>)}</ul>
                  </details>
                )}
              </section>
            )}
      </div>
      {drawer && <ScoreDrawer key={`${drawer.track}-${drawer.agentId}-${drawer.metric}`} target={drawer} level={level} from={filters.from} to={filters.to} source={filters.source} agentIds={filters.agentIds} request={request} onOpenResult={onOpenResult} onClose={() => setDrawer(null)} />}
    </div>
  );
}
