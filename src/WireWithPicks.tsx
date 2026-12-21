import { lazy, Suspense, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, ArrowRight } from 'lucide-react';
import type { Game } from './services/sportsData';
import type { Sport } from './services/gamewaire';
import type { WireTeamPicks } from './services/wireTeamPicks';

const WireTopPicks = lazy(() => import('./WireTopPicks'));

export default function WireWithPicks({ children, games, sport, userId, teamPicks = {}, gameOpen = false }: {
  children: ReactNode; games: Game[]; sport: Sport; userId?: string; teamPicks?: WireTeamPicks; gameOpen?: boolean;
}) {
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1100px)').matches);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (gameOpen) setExpanded(false); }, [gameOpen]);
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1100px)');
    const update = () => setDesktop(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const panel = <Suspense fallback={<aside className="wire-picks-loading" role="status">Loading GamewAIre picks and breakdowns…</aside>}>
    <WireTopPicks key={`${userId ?? 'guest'}:${sport}`} games={games} sport={sport} userId={userId} desktop={desktop} teamPicks={teamPicks} />
  </Suspense>;
  return <div className={`wire-with-picks wire-feature-layout${gameOpen ? ' is-game-open' : ''}`}>
    {!gameOpen && <details className="wire-mobile-picks wire-picks-feature" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary><span className="wire-picks-feature-copy"><Activity size={18} aria-hidden="true" />
        <strong>GameWire Picks &amp; Breakdowns</strong><small>Automatic matchup picks + published selections</small></span>
        <span className="wire-picks-feature-action">View Picks <ArrowRight size={14} aria-hidden="true" /></span></summary>
      {expanded && panel}
    </details>}
    <div className="wire-score-content">{children}</div>
  </div>;
}
