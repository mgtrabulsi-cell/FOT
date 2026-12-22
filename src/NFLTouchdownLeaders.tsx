import { Activity, RefreshCw, Trophy, Users } from 'lucide-react';
import { nflTouchdownLeaders } from './services/nflTouchdownLeaders';
import type { Game } from './services/sportsData';
import type { NFLGameSimulation } from '../supabase/functions/_shared/nflSimulation';
import './nflTouchdownLeaders.css';

export default function NFLTouchdownLeaders({ games, forecasts, errors, guest, week, now }: {
  games: Game[]; forecasts: Record<string, NFLGameSimulation>; errors: Record<string, string>;
  guest: boolean; week?: number | null; now: number;
}) {
  const { leaders, ready, total, updated } = nflTouchdownLeaders(games, guest ? {} : forecasts, now);
  const issues = games.filter(game => game.status === 'UPCOMING' && Date.parse(game.date) > now).map(game => errors[game.eventId]).filter(Boolean);
  const status = guest || issues.some(issue => /sign in/i.test(issue)) ? 'Sign in to view weekly TD projections.'
    : !total ? 'No upcoming games remain this week.'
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
      <ol>{leaders.map((player, index) => <li key={player.id}>
        <i aria-hidden="true">{index + 1}</i><strong>{player.name}</strong>
        <span>{player.position} · {player.team}</span><span>{player.opponent}</span>
        <b>{(100 * player.probability).toFixed(1)}%</b>
        <progress aria-hidden="true" value={player.probability} max={1} />
      </li>)}</ol>
    </div>}
  </section>;
}