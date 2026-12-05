import { useMemo, useState } from 'react';
import {
  breachTone, efficiencyName, formatDuration, formatNumber, formatPercent, healthTone, targetText, toneWord, topCauses,
} from './scoreHelpers.mjs';

const GLYPH = { good: '✓', warn: '!', bad: '✕', none: '–' };
const num = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));

// A circular progress ring. value is 0-100.
export function Ring({ value, tone = 'none', size = 76, stroke = 8, children }) {
  const has = Number.isFinite(num(value));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const filled = has ? Math.max(0, Math.min(100, num(value))) / 100 * circumference : 0;
  return (
    <span className={`sx-ring sx-${tone}`} style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={radius} className="sx-ring-track" strokeWidth={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={radius} className="sx-ring-fill" strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference - filled}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <span className="sx-ring-center">{children}</span>
    </span>
  );
}

function SectionHead({ title, hint }) {
  return <header className="sx-head"><h3>{title}</h3>{hint ? <p>{hint}</p> : null}</header>;
}

// ---------------------------------------------------------------------------
// Insights
// ---------------------------------------------------------------------------
export function InsightBand({ insights, open }) {
  if (!insights.length) return null;
  return (
    <section className="sx-section sx-insights" aria-label="Insights">
      <SectionHead title="Insights" hint="What stands out in this period. Select a card to see the conversations behind it." />
      <div className="sx-insight-grid">
        {insights.map((item) => {
          const tone = item.tone || 'none';
          const body = (
            <>
              <span className="sx-insight-stat">
                <b>{item.stat ?? GLYPH[tone]}</b>
                {item.statLabel ? <small>{item.statLabel}</small> : null}
              </span>
              <span className="sx-insight-text">
                <strong>{item.title || 'Insight'}</strong>
                <span>{item.text}</span>
                {item.action ? <em>{item.action} <i aria-hidden="true">→</i></em> : null}
              </span>
            </>
          );
          const actionable = item.metric || item.subset || item.failedOnly;
          return actionable
            ? <button key={item.key} type="button" className={`sx-insight sx-${tone}`} onClick={() => open(item.label || item.title || item.text, item.metric || 'total', !!item.failedOnly, item.subset)}>{body}</button>
            : <div key={item.key} className={`sx-insight sx-${tone}`}>{body}</div>;
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Scorecard breakdown: critical checks, scored metrics, efficiency
// ---------------------------------------------------------------------------
export function CriticalTiles({ items, open }) {
  if (!items?.length) return null;
  const failedTotal = items.reduce((sum, item) => sum + (Number(item.failed) || 0), 0);
  return (
    <div className="sx-block">
      <div className="sx-block-head">
        <h4>Critical checks</h4>
        <span className={`sx-pill sx-${failedTotal ? 'bad' : 'good'}`}>{failedTotal ? `${failedTotal} failures` : 'All clear'}</span>
      </div>
      <p className="sx-block-note">Any failed critical check sets the conversation score to 0%.</p>
      <div className="sx-critical-grid">
        {items.map((item) => {
          const failed = Number(item.failed) || 0;
          const tone = failed ? 'bad' : 'good';
          return (
            <button key={item.key} type="button" className={`sx-critical sx-${tone}`} onClick={() => open(item.name, item.key, failed > 0)}>
              <span className="sx-critical-icon" aria-hidden="true">{GLYPH[tone]}</span>
              <span className="sx-critical-name">{item.name}</span>
              <span className="sx-critical-count">{failed ? `${failed} failed` : 'None failed'}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function MetricRows({ clusters, legacy, open }) {
  return (
    <div className="sx-block">
      <div className="sx-block-head">
        <h4>{legacy ? 'Scored metrics' : 'Scored metrics'}</h4>
        <span className="sx-key" aria-label="Health key">
          <span className="sx-pill sx-good">90%+</span><span className="sx-pill sx-warn">75–90%</span><span className="sx-pill sx-bad">Under 75%</span>
        </span>
      </div>
      <ul className="sx-metrics">
        {clusters.map((cluster) => {
          const tone = cluster.tone;
          const kept = num(cluster.keptPercent);
          const causes = legacy ? [] : topCauses(cluster, 4);
          return (
            <li key={cluster.key} className={`sx-metric sx-${tone}`}>
              <button type="button" className="sx-metric-main" onClick={() => open(cluster.displayName, cluster.key)}>
                <span className="sx-metric-name">
                  <strong>{cluster.displayName}</strong>
                  <small>{legacy ? 'Out of 10' : `${cluster.max} points`} · {formatNumber(cluster.evaluated)} evaluated · {formatPercent(cluster.failRate)} failed</small>
                </span>
                <span className="sx-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number.isFinite(kept) ? kept : undefined} aria-label={`${cluster.displayName}: ${formatPercent(kept)} of points kept`}>
                  <span className="sx-bar-fill" style={{ width: `${Number.isFinite(kept) ? Math.max(0, Math.min(100, kept)) : 0}%` }} />
                  <b className="sx-tick" style={{ left: '75%' }} aria-hidden="true" />
                  <b className="sx-tick" style={{ left: '90%' }} aria-hidden="true" />
                </span>
                <span className="sx-metric-score">
                  <b>{formatPercent(kept)}</b>
                  <span className={`sx-pill sx-${tone}`}><i aria-hidden="true">{GLYPH[tone]}</i>{toneWord(tone)}</span>
                </span>
              </button>
              {!legacy && (
                <div className="sx-causes">
                  {cluster.key === 'efficiency'
                    ? <span className="sx-causes-note">Measured by the system. See the timing breakdown below.</span>
                    : causes.length
                      ? <>
                        <span className="sx-causes-label">Top root causes</span>
                        {causes.map((cause) => (
                          <button key={cause.key} type="button" className="sx-cause" onClick={() => open(cluster.displayName, cluster.key, true)} title={`${cause.label}: ${cause.count}`}>
                            {cause.label}<b>{cause.count}</b>
                          </button>
                        ))}
                      </>
                      : <span className="sx-causes-note">No root causes marked.</span>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function EfficiencyGauges({ items, track, open }) {
  if (!items?.length) return null;
  return (
    <div className="sx-block">
      <div className="sx-block-head"><h4>Efficiency breakdown</h4><span className="sx-block-note">Share of measured conversations that met their target</span></div>
      <div className="sx-gauges">
        {items.map((item) => {
          const tone = breachTone(item.breachRate);
          const onTarget = Number.isFinite(num(item.breachRate)) ? 100 - num(item.breachRate) : null;
          return (
            <button key={item.key} type="button" className={`sx-gauge sx-${tone}`} onClick={() => open(item.label, `efficiency:${item.key}`, item.breachRate > 0)}>
              <Ring value={onTarget} tone={tone} size={84} stroke={9}><b>{Number.isFinite(onTarget) ? `${Math.round(onTarget)}%` : 'n/a'}</b></Ring>
              <span className="sx-gauge-body">
                <strong>{efficiencyName(item.key, track, item.label).long}</strong>
                <small>{formatNumber(item.measured)} measured · {formatPercent(item.breachRate)} breached</small>
                <span className="sx-gauge-stats">
                  <span><small>Average</small><b>{formatDuration(item.avgSeconds)}</b></span>
                  <span><small>Median</small><b>{formatDuration(item.medianSeconds)}</b></span>
                  {item.key === 'aht'
                    ? <span><small>Flagged</small><b>{formatPercent(item.breachRate)}</b></span>
                    : <span><small>Target</small><b>{targetText(item.targetSeconds)}</b></span>}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Agent board
// ---------------------------------------------------------------------------
function agentIssues(agent) {
  const critical = (agent.critical || []).reduce((sum, item) => sum + (Number(item.failed) || 0), 0);
  const slow = [...(agent.efficiency || [])].filter((item) => item.measured > 0 && Number(item.breachRate) > 0).sort((a, b) => b.breachRate - a.breachRate)[0] || null;
  return { critical, slow };
}

export function AgentInsights({ agents, track, openAgent }) {
  const scored = agents.filter((agent) => Number.isFinite(num(agent.avgScore)));
  if (!scored.length) return null;
  const sorted = [...scored].sort((a, b) => a.avgScore - b.avgScore);
  const weakest = sorted[0];
  const best = sorted[sorted.length - 1];
  const withCritical = agents.map((agent) => ({ agent, ...agentIssues(agent) })).filter((row) => row.critical > 0).sort((a, b) => b.critical - a.critical)[0];
  const slowest = agents.map((agent) => ({ agent, ...agentIssues(agent) })).filter((row) => row.slow).sort((a, b) => b.slow.breachRate - a.slow.breachRate)[0];
  const cards = [];
  if (weakest && sorted.length > 1) cards.push({ key: 'weak', tone: healthTone(weakest.avgScore), title: `Needs the most support: ${weakest.agentName}`, stat: formatPercent(weakest.avgScore), statLabel: 'average score', text: `${weakest.agentName} has the lowest average across ${formatNumber(weakest.evaluated)} evaluated conversations.`, action: 'Review their conversations', go: () => openAgent(weakest, 'total', false, 'Total score') });
  if (best && sorted.length > 1) cards.push({ key: 'best', tone: healthTone(best.avgScore), title: `Strongest performer: ${best.agentName}`, stat: formatPercent(best.avgScore), statLabel: 'average score', text: `${best.agentName} leads the group across ${formatNumber(best.evaluated)} evaluated conversations.`, action: 'See what they do well', go: () => openAgent(best, 'total', false, 'Total score') });
  if (withCritical) cards.push({ key: 'critical', tone: 'bad', title: `Most critical failures: ${withCritical.agent.agentName}`, stat: String(withCritical.critical), statLabel: withCritical.critical === 1 ? 'conversation scored 0%' : 'conversations scored 0%', text: 'A critical check failed, which sets the whole conversation score to zero.', action: 'Review critical failures', go: () => openAgent(withCritical.agent, 'total', true, 'Critical failures') });
  if (slowest) cards.push({ key: 'slow', tone: breachTone(slowest.slow.breachRate), title: `Slowest to respond: ${slowest.agent.agentName}`, stat: formatPercent(slowest.slow.breachRate, 0), statLabel: `${efficiencyName(slowest.slow.key, track, slowest.slow.label).short} breached`, text: `${efficiencyName(slowest.slow.key, track, slowest.slow.label).long} missed its target in ${slowest.slow.breaches ?? 0} of ${formatNumber(slowest.slow.measured)} measured conversations.`, action: 'Review the slow conversations', go: () => openAgent(slowest.agent, `efficiency:${slowest.slow.key}`, true, efficiencyName(slowest.slow.key, track, slowest.slow.label).long) });
  if (!cards.length) return null;
  return (
    <section className="sx-section sx-insights" aria-label="Insights">
      <SectionHead title="Insights" hint="Where to look first. Select a card to open the conversations." />
      <div className="sx-insight-grid">
        {cards.map((card) => (
          <button key={card.key} type="button" className={`sx-insight sx-${card.tone}`} onClick={card.go}>
            <span className="sx-insight-stat"><b>{card.stat}</b><small>{card.statLabel}</small></span>
            <span className="sx-insight-text"><strong>{card.title}</strong><span>{card.text}</span><em>{card.action} <i aria-hidden="true">→</i></em></span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function AgentBoard({ group, legacy, openAgent }) {
  const [query, setQuery] = useState('');
  const [health, setHealth] = useState('all');
  const [sortKey, setSortKey] = useState('weak');
  const agents = group.agents || [];
  const counts = useMemo(() => {
    const out = { all: agents.length, bad: 0, warn: 0, good: 0 };
    for (const agent of agents) { const tone = healthTone(agent.avgScore); if (out[tone] !== undefined) out[tone] += 1; }
    return out;
  }, [agents]);
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const list = agents.filter((agent) => (health === 'all' || healthTone(agent.avgScore) === health) && (!needle || String(agent.agentName || '').toLowerCase().includes(needle)));
    const score = (agent) => (Number.isFinite(num(agent.avgScore)) ? num(agent.avgScore) : Infinity);
    const sorters = {
      weak: (a, b) => score(a) - score(b),
      strong: (a, b) => (Number.isFinite(score(b)) ? score(b) : -1) - (Number.isFinite(score(a)) ? score(a) : -1),
      volume: (a, b) => (b.evaluated || 0) - (a.evaluated || 0),
      name: (a, b) => String(a.agentName).localeCompare(String(b.agentName)),
    };
    return list.sort(sorters[sortKey]);
  }, [agents, query, health, sortKey]);
  const total = agents.reduce((sum, agent) => sum + (Number(agent.evaluated) || 0), 0);
  const weighted = total ? agents.reduce((sum, agent) => sum + (Number.isFinite(num(agent.avgScore)) ? num(agent.avgScore) * (Number(agent.evaluated) || 0) : 0), 0) / total : null;
  const criticalTotal = agents.reduce((sum, agent) => sum + agentIssues(agent).critical, 0);
  return (
    <section className="sx-section" aria-label="Agents">
      <div className="sx-tiles">
        <div className="sx-tile"><span>Agents scored</span><b>{formatNumber(agents.length)}</b></div>
        <div className="sx-tile"><span>Conversations evaluated</span><b>{formatNumber(total)}</b></div>
        <div className={`sx-tile sx-${healthTone(weighted)}`}><span>Team average</span><b>{formatPercent(weighted)}</b></div>
        {!legacy && <div className={`sx-tile sx-${criticalTotal ? 'bad' : 'good'}`}><span>Critical failures</span><b>{formatNumber(criticalTotal)}</b></div>}
      </div>
      <div className="sx-toolbar">
        <input type="search" className="sx-search" placeholder="Search agents by name" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search agents by name" />
        <div className="sx-chips" role="group" aria-label="Filter by health">
          {[['all', 'All'], ['bad', 'At risk'], ['warn', 'Watch'], ['good', 'Healthy']].map(([key, label]) => (
            <button key={key} type="button" className={`sx-chip sx-${key === 'all' ? 'none' : key}`} aria-pressed={health === key} onClick={() => setHealth(key)}>{label}<b>{counts[key]}</b></button>
          ))}
        </div>
        <label className="sx-sort">Sort
          <select value={sortKey} onChange={(event) => setSortKey(event.target.value)}>
            <option value="weak">Weakest first</option>
            <option value="strong">Strongest first</option>
            <option value="volume">Most evaluated</option>
            <option value="name">Name A to Z</option>
          </select>
        </label>
      </div>
      {rows.length ? (
        <div className="sx-agents">
          {rows.map((agent) => <AgentCard key={agent.agentId} agent={agent} group={group} legacy={legacy} openAgent={openAgent} />)}
        </div>
      ) : <p className="scv-empty">No agents match these filters.</p>}
    </section>
  );
}

function AgentCard({ agent, group, legacy, openAgent }) {
  const tone = healthTone(agent.avgScore);
  const clusters = (agent.clusters || []).filter((cluster) => cluster.evaluated > 0);
  const failedCritical = (agent.critical || []).filter((item) => item.failed > 0);
  const efficiency = (agent.efficiency || []).filter((item) => item.measured > 0);
  const label = (metric) => ({ total: 'Total score' }[metric] || metric);
  return (
    <article className={`sx-agent sx-${tone}`}>
      <button type="button" className="sx-agent-head" onClick={() => openAgent(agent, 'total', false, label('total'))}>
        <Ring value={agent.avgScore} tone={tone} size={68} stroke={8}><b>{Number.isFinite(num(agent.avgScore)) ? Math.round(num(agent.avgScore)) : 'n/a'}</b></Ring>
        <span className="sx-agent-id">
          <strong>{agent.agentName}</strong>
          <small>{formatNumber(agent.evaluated)} evaluated · average {formatPercent(agent.avgScore)}</small>
          <span className={`sx-pill sx-${tone}`}><i aria-hidden="true">{GLYPH[tone]}</i>{toneWord(tone)}</span>
        </span>
        <span className="sx-agent-go" aria-hidden="true">→</span>
      </button>
      {clusters.length > 0 && (
        <ul className="sx-agent-metrics" aria-label="Scorecard metrics">
          {clusters.map((cluster) => {
            const clusterTone = healthTone(cluster.keptPercent);
            const name = cluster.key === 'efficiency' && !legacy ? 'Efficiency Metrics' : cluster.name;
            return (
              <li key={cluster.key}>
                <button type="button" className={`sx-mini sx-${clusterTone}`} onClick={() => openAgent(agent, cluster.key, false, name)} title={`${name}: ${formatPercent(cluster.keptPercent)}`}>
                  <span className="sx-mini-name">{name}</span>
                  <span className="sx-mini-bar"><span style={{ width: `${Math.max(0, Math.min(100, num(cluster.keptPercent) || 0))}%` }} /></span>
                  <b>{formatPercent(cluster.keptPercent, 0)}</b>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!legacy && (
        <div className="sx-agent-foot">
          <div className="sx-agent-group">
            <span className="sx-causes-label">Critical</span>
            {failedCritical.length
              ? failedCritical.map((item) => <button key={item.key} type="button" className="sx-tag sx-bad" onClick={() => openAgent(agent, item.key, true, item.name)} title={item.name}><i aria-hidden="true">✕</i>{item.name}<b>{item.failed}</b></button>)
              : <span className="sx-tag sx-good static"><i aria-hidden="true">✓</i>None failed</span>}
          </div>
          {efficiency.length > 0 && (
            <div className="sx-agent-group">
              <span className="sx-causes-label">Timing</span>
              {efficiency.map((item) => {
                const timeTone = breachTone(item.breachRate);
                const name = efficiencyName(item.key, group.track, item.label).short;
                return <button key={item.key} type="button" className={`sx-tag sx-${timeTone}`} onClick={() => openAgent(agent, `efficiency:${item.key}`, item.breaches > 0, efficiencyName(item.key, group.track, item.label).long)} title={`${name}: ${formatPercent(item.breachRate)} breached over ${item.measured} measured`}><i aria-hidden="true">{GLYPH[timeTone]}</i>{name}<b>{formatPercent(item.breachRate, 0)}</b></button>;
              })}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
