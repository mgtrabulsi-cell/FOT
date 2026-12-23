import type { CSSProperties } from 'react';

export function teamMarkColor(color?: string, fallback = '#8ba2c3') {
  const hex = (color ?? '').trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex}` : fallback;
}

export function teamMarkAbbr(abbr?: string) {
  const label = (abbr ?? '').trim().toUpperCase();
  return label.slice(0, 4) || '—';
}

export default function TeamAbbrMark({
  abbr,
  color,
  name,
  logo,
  league,
  large = false,
  className = '',
}: {
  abbr?: string;
  color?: string;
  name?: string;
  logo?: string;
  league?: 'nfl' | 'nba';
  large?: boolean;
  className?: string;
}) {
  const label = teamMarkAbbr(abbr);
  const fallback = league && abbr ? `https://a.espncdn.com/i/teamlogos/${league}/500/${label.toLowerCase()}.png` : undefined;
  const source = logo || fallback;
  return (
    <span
      className={`team-mark${large ? ' team-mark-large' : ''}${className ? ` ${className}` : ''}`}
      style={{ '--team-color': teamMarkColor(color) } as CSSProperties}
      title={name || undefined}
      aria-label={name || label}
    >
      {source && <img key={source} src={source} alt="" onError={event => {
        const image = event.currentTarget;
        if (fallback && image.src !== fallback) image.src = fallback;
        else image.hidden = true;
      }} />}
      <b>{label}</b>
    </span>
  );
}
