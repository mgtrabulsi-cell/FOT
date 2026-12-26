import { Activity, RefreshCw, Trophy, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { hasScoredTouchdown, nflTouchdownLeaders } from './services/nflTouchdownLeaders';
import { fetchNFLBoxScore, type Game, type NFLBoxScoreData } from './services/sportsData';
import type { NFLGameSimulation } from '../supabase/functions/_shared/nflSimulation';
import './nflTouchdownLeaders.css';

export default function NFLTouchdownLeaders({ games, forecasts, errors, guest, week, now }: {
  games: Game[]; forecasts: Record<string, NFLGameSimulation>; errors: Record<string, string>;
  guest: boolean; week?: number | null; now: number;
}) {
  const { leaders, ready, total, updated } = nflTouchdownLeaders(games, guest ? {} : forecasts, now);
  const [boxes, setBoxes] = useState<Record<string, NFLBoxScoreData>>({});
  const tracked = games.filter(game => game.status !== 'UPCOMING' && leaders.some(player => player.eventId === game.eventId));
  const scope = tracked.map(game => `${game.eventId}:${game.status}:${game.providerGameId}`).sort().join(',');
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    const timers = new Set<number>();
    async function refresh(game: Game) {
      try {
        const box = await fetchNFLBoxScore(game.feedPath, game.eventId, controller.signal, game);
        if (controller.signal.aborted) return;
        if (box.eventId === game.eventId && box.teams.some(team => team.categories.length)) {
          setBoxes(previous => ({ ...previous, [game.eventId]: box }));
          if (box.isFinal) return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        void refresh(game);
      }, 15_000);
      timers.add(timer);
    }
    tracked.forEach(game => void refresh(game));
    return () => {
      controller.abort();
      timers.forEach(timer => window.clearTimeout(timer));
    };
  }, [scope]);
  const issues = games.map(game => errors[game.eventId]).filter(Boolean);
  const status = guest || issues.some(issue => /sign in/i.test(issue)) ? 'Sign in to view weekly TD projections.'
    : !total ? 'No games scheduled this week.'
    : issues.length ? 'Some simulations could not update. Retrying automatically.'
    : ready < total ? `Preparing projections: ${ready} of ${total} games ready.`
    : !leaders.length ? 'No player touchdown projections are available yet.' : '';
  return <section className="nfl-td" aria-label="Top projected touchdown scorers">
    <header className="nfl-td-hero">
      <div><Activity aria-hidden="true" /> Simulation Center <span>NFL{week ? ` · Week ${week}` : ''}</span></div>
      <h2>Top TD Scorers</h2>
      <p>Estimated chance of at least one rushing or receiving touchdown.</p>
    </header>
    <dl className="nfl-td-stats">
      <div><dt><Activity aria-hidden="true" /> Games</dt><dd>{ready} / {total}</dd></div>
      <div><dt><Users aria-hidden="true" /> Players</dt><dd>{leaders.length}</dd></div>
      <div><dt><RefreshCw aria-hidden="true" /> Updated</dt><dd>{updated ? new Date(updated).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '-'}</dd></div>
    </dl>
    {status && <p role="status">{status}</p>}
    {!!leaders.length && <div className="nfl-td-board">
      <h3><Trophy aria-hidden="true" /> Projected TD Leaders <span>GameWire Confidence</span></h3>
      <ol>{leaders.map((player, index) => {
        const box = boxes[player.eventId];
        const scored = hasScoredTouchdown(player, box);
        const categories = box?.teams.find(team => team.abbreviation === player.team)?.categories;
        const scoreless = !scored && box?.isFinal && ['rushing', 'receiving'].every(name =>
          categories?.some(category => category.name === name && category.athletes.length > 0
            && category.labels.some(label => /^(?:(?:rush|rec) )?tds?$/i.test(label.trim()))));
        const value = scored ? 1 : scoreless ? 0 : player.probability;
        return <li key={player.id} className={scored ? 'is-scored' : scoreless ? 'is-scoreless' : undefined}>
        <i aria-hidden="true">{index + 1}</i><strong>{player.name}</strong>
        <span>{player.position} · {player.team}</span><span>{player.opponent}</span>
        <b aria-label={scored ? 'Touchdown scored, 100%' : scoreless ? 'Final: no touchdown, 0%' : undefined}>{scored ? '100%' : scoreless ? '0%' : `${(100 * value).toFixed(1)}%`}</b>
        <progress aria-hidden="true" value={value} max={1} />
      </li>;
      })}</ol>
    </div>}
  </section>;
}