import { Lock } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { promptSimulationRegistration } from './services/guestSimulation';
import type { Game } from './services/sportsData';

const nflTables = [
  { title: 'Passing', columns: ['C/ATT', 'YDS', 'TD', 'INT'], rows: 2 },
  { title: 'Rushing', columns: ['CAR', 'YDS', 'AVG', 'TD'], rows: 4 },
  { title: 'Receiving', columns: ['REC', 'YDS', 'AVG', 'TD'], rows: 6 },
];
const nbaTables = [{ title: 'Player projections', columns: ['MIN', 'PTS', 'REB', 'AST', '3PM', 'PRA'], rows: 9 }];

export function GuestMatchupSignup({ game, locked, children }: { game: Game; locked: boolean; children: ReactNode }) {
  if (!locked) return children;
  return <div className="guest-matchup-signup">
    {children}
    <button type="button" className="guest-matchup-signup-button" onClick={() => promptSimulationRegistration(game, true)}>
      <Lock size={15} aria-hidden="true" /> Create Your Account
    </button>
  </div>;
}

export default function LockedGameSimulation({ game }: { game: Game }) {
  const [side, setSide] = useState<'away' | 'home'>('away');
  const tables = game.league === 'NBA' ? nbaTables : nflTables;
  return <section className="nfl-simulation locked-game-simulation" aria-label="Locked GameWire simulation">
    <div className="nfl-simulation-scoreboard" role="group" aria-label="Locked projected final score">
      <p>Projected final score</p>
      <div className="nfl-simulation-scores">{[game.away, game.home].map(team => <div key={team.id}>
        <b>{team.abbr}</b><span>{team.name}</span><strong aria-hidden="true" className="locked-simulation-value">888</strong>
      </div>)}</div>
    </div>
    <header className="nfl-simulation-header">
      <div><h2>Projected box score</h2><p>Daily guest limit reached</p></div>
      <button type="button" className="auth-submit" onClick={() => promptSimulationRegistration(game, true)}>
        <Lock size={15} aria-hidden="true" /> Create your free account
      </button>
    </header>
    <div className="nfl-simulation-team-switch" role="group" aria-label="Projected box score team">
      {(['away', 'home'] as const).map(teamSide => <button key={teamSide} type="button" aria-pressed={side === teamSide} onClick={() => setSide(teamSide)}>
        <span>{game[teamSide].abbr}</span><b>{game[teamSide].name}</b>
      </button>)}
    </div>
    {tables.map(({ title, columns, rows }) => <section key={title} aria-label={`${game[side].name} ${title.toLowerCase()} locked`}>
      <h3>{title}</h3>
      <div className="nba-table-scroll"><table className="nba-table" aria-hidden="true">
        <thead><tr><th>Player</th>{columns.map(column => <th key={column}>{column}</th>)}</tr></thead>
        <tbody>{Array.from({ length: rows }, (_, row) => <tr key={row}>
          <th scope="row"><span className="locked-simulation-value">Player Name</span></th>
          {columns.map(column => <td key={column}><span className="locked-simulation-value">88</span></td>)}
        </tr>)}</tbody>
      </table></div>
    </section>)}
  </section>;
}