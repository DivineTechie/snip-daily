/** A badge: a paper rosette cut with straight snips, in a sheet colour, its mark in the middle. */
import { BADGES } from '../../shared/badges.ts';
import type { BadgeId } from '../../shared/badges.ts';
import { iconSvg } from '../icons.ts';

function rosette(points: number): string {
  const pts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = (i * Math.PI) / points - Math.PI / 2, r = i % 2 ? 0.82 : 1;
    pts.push(`${(r * Math.cos(a)).toFixed(3)} ${(r * Math.sin(a)).toFixed(3)}`);
  }
  return 'M' + pts.join('L') + 'Z';
}

export function BadgeMark({ id, size = 44, fresh = false }: { id: BadgeId; size?: number; fresh?: boolean }) {
  const b = BADGES[id];
  return (
    <span className={`badge ${fresh ? 'badge--new' : ''}`} style={{ width: size, height: size }} title={`${b.name}: ${b.line}`}>
      <svg viewBox="-1.05 -1.05 2.1 2.1" aria-hidden="true">
        <path d={rosette(b.points)} style={{ fill: `var(--sheet-${b.colour})` }} />
        <circle r="0.56" className="badge__disc" />
      </svg>
      {'icon' in b.mark
        ? <span className="badge__mark" dangerouslySetInnerHTML={{ __html: iconSvg(b.mark.icon) }} />
        : <span className="badge__mark badge__mark--text num">{b.mark.text}</span>}
    </span>
  );
}

/** The result card's row: what this result earned, said in words; then everything held. */
export function BadgeRow({ have, fresh }: { have: BadgeId[]; fresh: BadgeId[] }) {
  if (!have.length) return null;
  const rest = have.filter((b) => !fresh.includes(b));
  return (
    <div className="badges" aria-label="Your badges">
      {fresh.map((id) => (
        <div key={id} className="badges__new">
          <BadgeMark id={id} size={52} fresh />
          <p className="t-small"><b>New: {BADGES[id].name}.</b> {BADGES[id].line}</p>
        </div>
      ))}
      {rest.length > 0 && (
        <ul className="badges__held" aria-label={`Also held: ${rest.map((b) => BADGES[b].name).join(', ')}`}>
          {rest.map((id) => <li key={id}><BadgeMark id={id} size={34} /></li>)}
        </ul>
      )}
    </div>
  );
}
