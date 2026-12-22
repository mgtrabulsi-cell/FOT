import { lazy, Suspense, useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, ArrowRight } from 'lucide-react';
import type { Game } from './services/sportsData';
import type { Sport } from './services/gamewaire';
import type { WireTeamPicks } from './services/wireTeamPicks';
import { supabase } from './services/supabaseClient';

const WireTopPicks = lazy(() => import('./WireTopPicks'));
type SimulationRecord = { sport: string; wins: number; losses: number; ties: number };

function winPercentage({ wins, losses }: Pick<SimulationRecord, 'wins' | 'losses'>) {
  return wins + losses > 0 ? `${(100 * wins / (wins + losses)).toFixed(1)}%` : '-';
}

export function WirePicksDropdown({ children, sport }: { children: ReactNode; sport?: Sport }) {
  const [activePanel, setActivePanel] = useState<'record' | 'picks' | null>(null);
  const [simulationRecord, setSimulationRecord] = useState<SimulationRecord[] | null>();
  const panelId = useId();
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const result = await supabase?.rpc('simulation_record_by_sport');
        if (active) setSimulationRecord(!result?.error && Array.isArray(result?.data) ? result.data : null);
      } catch {
        if (active) setSimulationRecord(null);
      }
    })();
    return () => { active = false; };
  }, []);
  const league = simulationRecord?.find(row => row.sport === sport);
  const record = league ?? simulationRecord?.reduce((total, row) => ({
    wins: total.wins + row.wins, losses: total.losses + row.losses,
  }), { wins: 0, losses: 0 });
  const percentage = record && winPercentage(record);
  return <section className="wire-mobile-picks wire-picks-feature">
    <div className="wire-picks-feature-header"><span className="wire-picks-feature-copy"><Activity size={16} aria-hidden="true" />
      <strong>Gamewire Picks</strong></span>
      <span className="wire-picks-feature-trailing">
        <button type="button" className={`wire-picks-feature-rate${record && record.wins > record.losses ? ' is-positive' : ''}`}
          aria-label={percentage ? `Simulation Record, ${league?.sport ?? 'Overall'} ${percentage}` : 'Simulation Record'} aria-controls={panelId} aria-expanded={activePanel === 'record'}
          onClick={() => setActivePanel((current) => current === 'record' ? null : 'record')}>
          <span><span className="wire-picks-feature-rate-full">Simulation Record</span><span className="wire-picks-feature-rate-short">Sim Record</span>{record && !league && ' (Overall)'}</span>
          {percentage && <><i aria-hidden="true" /><strong>{percentage}</strong></>}
        </button>
        <button type="button" className="wire-picks-feature-action" aria-controls={panelId} aria-expanded={activePanel === 'picks'}
          onClick={() => setActivePanel((current) => current === 'picks' ? null : 'picks')}>
          View Picks <ArrowRight size={14} aria-hidden="true" />
        </button>
      </span>
    </div>
    <div id={panelId} className="wire-picks-feature-panel" hidden={!activePanel}>
      {activePanel === 'record' && <div className="gai-panel wire-picks-record">
        <section className="wire-simulation-record" aria-label="Simulation record">
          <header className="wire-simulation-record-heading"><h4>Simulation Record</h4></header>
          {simulationRecord === undefined && <p role="status">Loading simulation record…</p>}
          {simulationRecord && <div className="wire-simulation-record-table-wrap"><table aria-label="Simulation results by sport">
            <thead><tr><th scope="col">Sport</th><th scope="col">Wins</th><th scope="col">Losses</th><th scope="col">Win %</th><th scope="col">Ties</th></tr></thead>
            <tbody>{simulationRecord.map(row => <tr key={row.sport}>
              <th scope="row">{row.sport}</th>
              <td className="results-record-wins">{row.wins}</td><td className="results-record-losses">{row.losses}</td>
              <td className={row.wins > row.losses ? 'results-record-wins' : undefined}>{winPercentage(row)}</td>
              <td>{row.ties}</td>
            </tr>)}</tbody>
          </table></div>}
          {simulationRecord === null && <p role="status">Simulation record unavailable.</p>}
        </section>
      </div>}
      {activePanel === 'picks' && children}
    </div>
  </section>;
}

export default function WireWithPicks({ children, games, sport, userId, teamPicks = {}, gameOpen = false }: {
  children: ReactNode; games: Game[]; sport: Sport; userId?: string; teamPicks?: WireTeamPicks; gameOpen?: boolean;
}) {
  const [desktop, setDesktop] = useState(() => window.matchMedia('(min-width: 1100px)').matches);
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
    {!gameOpen && <WirePicksDropdown sport={sport}>{panel}</WirePicksDropdown>}
    <div className="wire-score-content">{children}</div>
  </div>;
}
