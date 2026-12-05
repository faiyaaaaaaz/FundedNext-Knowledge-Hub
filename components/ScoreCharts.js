import { useMemo } from 'react';

// Dependency-free SVG/CSS charts shared by the score screens. Colors come from the
// app theme tokens so every chart follows light and dark mode.
export const TONE_COLOR = { good: 'var(--success)', warn: 'var(--warn)', bad: 'var(--danger)', none: 'var(--line-strong)', accent: 'var(--accent)' };

const num = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));
const fmt = (value, suffix = '') => (Number.isFinite(value) ? `${Math.round(value * 10) / 10}${suffix}` : 'n/a');

export function ChartCard({ title, subtitle, children, wide = false }) {
  return (
    <section className={`scv-chart-card ${wide ? 'wide' : ''}`}>
      <header>
        <h4>{title}</h4>
        {subtitle && <p>{subtitle}</p>}
      </header>
      {children}
    </section>
  );
}

// Pie/donut. segments: [{ key, label, value, color }]
export function Donut({ segments, centerValue, centerLabel, ariaLabel, size = 176, thickness = 24 }) {
  const items = (segments || []).filter((item) => Number.isFinite(num(item.value)) && num(item.value) > 0);
  const total = items.reduce((sum, item) => sum + num(item.value), 0);
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  if (!total) return <p className="scv-muted">No data in this period.</p>;
  return (
    <div className="scv-donut">
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={ariaLabel || 'Share by category'}>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--sunken)" strokeWidth={thickness} />
        {items.map((item) => {
          const length = (num(item.value) / total) * circumference;
          const gap = items.length > 1 ? Math.min(3, length * 0.2) : 0;
          const node = (
            <circle
              key={item.key}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={item.color}
              strokeWidth={thickness}
              strokeDasharray={`${Math.max(0, length - gap)} ${circumference - Math.max(0, length - gap)}`}
              strokeDashoffset={-offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              className={item.onClick ? 'sx-hit' : undefined}
              onClick={item.onClick}
            >
              <title>{`${item.label}: ${num(item.value)} (${fmt((num(item.value) / total) * 100, '%')})`}</title>
            </circle>
          );
          offset += length;
          return node;
        })}
        <text x="50%" y="47%" textAnchor="middle" className="scv-donut-value">{centerValue ?? total}</text>
        <text x="50%" y="62%" textAnchor="middle" className="scv-donut-label">{centerLabel || 'total'}</text>
      </svg>
      <ul className="scv-donut-legend">
        {items.map((item) => (
          <li key={item.key}>
            {item.onClick ? (
              <button type="button" className="sx-legend-btn" onClick={item.onClick} aria-label={`${item.label}: ${num(item.value)}. Show conversations`}>
                <i style={{ background: item.color }} aria-hidden="true" />
                <span>{item.label}</span>
                <b>{num(item.value)}</b>
                <small>{fmt((num(item.value) / total) * 100, '%')}</small>
              </button>
            ) : (
              <>
                <i style={{ background: item.color }} aria-hidden="true" />
                <span>{item.label}</span>
                <b>{num(item.value)}</b>
                <small>{fmt((num(item.value) / total) * 100, '%')}</small>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Horizontal bars. rows: [{ key, label, value, tone|color, detail, onClick }]
// guides: values (same unit as max) drawn as faint vertical reference lines.
export function BarList({ rows, max = 100, suffix = '%', guides = [], emptyText = 'No data in this period.' }) {
  const list = (rows || []).filter((row) => Number.isFinite(num(row.value)));
  const top = useMemo(() => (max === 'auto' ? Math.max(1, ...list.map((row) => num(row.value))) : max), [list, max]);
  if (!list.length) return <p className="scv-muted">{emptyText}</p>;
  return (
    <ul className="scv-bars">
      {list.map((row) => {
        const width = Math.max(1.5, Math.min(100, (num(row.value) / top) * 100));
        const color = row.color || TONE_COLOR[row.tone || 'accent'];
        const body = (
          <>
            <span className="scv-bars-label">{row.label}</span>
            <span className="scv-bars-track">
              {guides.map((guide) => <b key={guide} className="scv-bars-guide" style={{ left: `${(guide / top) * 100}%` }} aria-hidden="true" />)}
              <span className="scv-bars-fill" style={{ width: `${width}%`, background: color }} />
            </span>
            <span className="scv-bars-value">{fmt(num(row.value), suffix)}{row.detail ? <small>{row.detail}</small> : null}</span>
          </>
        );
        return (
          <li key={row.key}>
            {row.onClick
              ? <button type="button" className="scv-bars-row" onClick={row.onClick} aria-label={`${row.label}: ${fmt(num(row.value), suffix)}${row.detail ? `, ${row.detail}` : ''}. Show conversations`}>{body}</button>
              : <div className="scv-bars-row">{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}

// Vertical columns for short categorical series. rows: [{ key, label, value, tone|color }]
export function ColumnChart({ rows, max = 'auto', suffix = '', height = 170, ariaLabel }) {
  const list = (rows || []).filter((row) => Number.isFinite(num(row.value)));
  if (!list.length) return <p className="scv-muted">No data in this period.</p>;
  const top = max === 'auto' ? Math.max(1, ...list.map((row) => num(row.value))) : max;
  const width = Math.max(260, list.length * 64);
  const pad = { top: 22, bottom: 34, left: 8, right: 8 };
  const slot = (width - pad.left - pad.right) / list.length;
  const barWidth = Math.min(40, slot * 0.62);
  const plot = height - pad.top - pad.bottom;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="scv-columns" role="img" aria-label={ariaLabel || 'Column chart'}>
      <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="scv-axis-line" />
      {list.map((row, index) => {
        const value = num(row.value);
        const h = Math.max(value > 0 ? 3 : 0, (value / top) * plot);
        const x = pad.left + slot * index + (slot - barWidth) / 2;
        const y = height - pad.bottom - h;
        return (
          <g key={row.key}>
            <rect x={x} y={y} width={barWidth} height={h} rx="5" fill={row.color || TONE_COLOR[row.tone || 'accent']}>
              <title>{`${row.label}: ${fmt(value, suffix)}`}</title>
            </rect>
            <text x={x + barWidth / 2} y={y - 6} textAnchor="middle" className="scv-col-value">{fmt(value, suffix)}</text>
            <text x={x + barWidth / 2} y={height - 12} textAnchor="middle" className="scv-col-label">{row.label}</text>
          </g>
        );
      })}
    </svg>
  );
}
