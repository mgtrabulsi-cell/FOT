import { lazy, Suspense, useEffect, useId, useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, ArrowRight } from 'lucide-react';
import type { Game } from './services/sportsData';
import type { Sport } from './services/gamewaire';
import type { WireTeamPicks } from './services/wireTeamPicks';
import { supabase } from './services/supabaseClient';
import useGamewairePickPerformance from './useGamewairePickPerformance';

const WireTopPicks = lazy(() => import('./WireTopPicks'));
type SimulationRecord = { sport: string; wins: number; losses: number; ties: number; ungraded: number };
type OwnerSimulationRecord = { ownerId: string; rows?: SimulationRecord[]; loading?: boolean; error?: boolean };

export function WirePicksDropdown({ children, userId }: { children: ReactNode; userId?: string }) {
  const [activePanel, setActivePanel] = useState<'record' | 'picks' | null>(null);
  const [simulationRecord, setSimulationRecord] = useState<OwnerSimulationRecord>();
  const panelId = useId();
  const { record, loading, error } = useGamewairePickPerformance(userId);
  useEffect(() => {
    let active = true;
    if (activePanel !== 'record') return;
    if (!userId || !supabase) { setSimulationRecord(undefined); return; }
    void (async () => {
      let owner = false;
      try {
        const role = await supabase.from('livewire_roles').select('role').eq('user_id', userId).maybeSingle();
        if (role.error) throw role.error;
        if (role.data?.role !== 'owner') { if (active) setSimulationRecord(undefined); return; }
        owner = true;
        if (active) setSimulationRecord({ ownerId: userId, loading: true });
        const result = await supabase.rpc('owner_simulation_record');
        if (result.error) throw result.error;
        if (active) setSimulationRecord({ ownerId: userId, rows: Array.isArray(result.data) ? result.data : [] });
      } catch {
        if (active) setSimulationRecord(owner ? { ownerId: userId, error: true } : undefined);
      }
    })();
    return () => { active = false; };
  }, [activePanel, userId]);
  const rate = record?.winRate ?? null;
  const rateLabel = loading ? '…%' : rate === null ? '—%' : `${(rate * 100).toFixed(1)}%`;
  return <section className="wire-mobile-picks wire-picks-feature">
    <div className="wire-picks-feature-header"><span className="wire-picks-feature-copy"><Activity size={16} aria-hidden="true" />
      <strong>Gamewire Picks</strong></span>
      <span className="wire-picks-feature-trailing">
        <button type="button" className={`wire-picks-feature-rate${rate !== null && rate > 0.5 ? ' is-positive' : ''}`}
          aria-label={`GamewAIre pick record, ${rateLabel} win rate`} aria-controls={panelId} aria-expanded={activePanel === 'record'}
          onClick={() => setActivePanel((current) => current === 'record' ? null : 'record')}>
          <span><span className="wire-picks-feature-rate-full">GamewAIre Win %</span><span className="wire-picks-feature-rate-short">Win %</span></span>
          <i aria-hidden="true" /><strong>{rateLabel}</strong>
        </button>
        <button type="button" className="wire-picks-feature-action" aria-controls={panelId} aria-expanded={activePanel === 'picks'}
          onClick={() => setActivePanel((current) => current === 'picks' ? null : 'picks')}>
          View Picks <ArrowRight size={14} aria-hidden="true" />
        </button>
      </span>
    </div>
    <div id={panelId} className="wire-picks-feature-panel" hidden={!activePanel}>
      {activePanel === 'record' && <section className="gai-panel wire-picks-record" aria-label="GamewAIre pick record">
        <header className="wire-picks-record-heading"><h3>GamewAIre Pick Record</h3><strong>{rateLabel}</strong></header>
        {loading && !record && <p role="status">Loading GamewAIre record…</p>}
        {record && <dl className="wire-picks-record-stats">
          <div><dt>Wins</dt><dd>{record.wins}</dd></div>
          <div><dt>Losses</dt><dd>{record.losses}</dd></div>
          <div><dt>Pushes</dt><dd>{record.pushes}</dd></div>
          <div><dt>Voids</dt><dd>{record.voids}</dd></div>
        </dl>}
        {error && <p role="status">Could not refresh the GamewAIre record{record ? '; showing the last loaded result.' : '.'}</p>}
        {!loading && !error && !record && <p className="gai-note">No tracked GamewAIre results yet.</p>}
        <p className="gai-note">All tracked Top Picks, Game Leans, and Wire Picks. Win rate excludes pushes and voids.</p>
        {simulationRecord && simulationRecord.ownerId === userId && <section className="wire-simulation-record" aria-label="Private simulation record">
          <header className="wire-simulation-record-heading"><h4>Simulation record</h4><small>Record by sport · Only you</small></header>
          {simulationRecord.loading && <p role="status">Loading your simulation record…</p>}
          {simulationRecord.rows && <div className="wire-simulation-record-table-wrap"><table aria-label="Private simulation results by sport">
            <thead><tr><th scope="col">Sport</th><th scope="col">Wins</th><th scope="col">Losses</th><th scope="col">Win %</th><th scope="col">Ties</th><th scope="col">Ungraded</th></tr></thead>
            <tbody>{simulationRecord.rows.map(row => <tr key={row.sport}>
              <th scope="row">{row.sport}</th>
              <td className="results-record-wins">{row.wins}</td><td className="results-record-losses">{row.losses}</td>
              <td>{row.wins + row.losses > 0 ? `${(100 * row.wins / (row.wins + row.losses)).toFixed(1)}%` : '-'}</td>
              <td>{row.ties}</td><td>{row.ungraded}</td>
            </tr>)}</tbody>
          </table></div>}
          {simulationRecord.error && <p role="status">Simulation record unavailable.</p>}
        </section>}
      </section>}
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
    {!gameOpen && <WirePicksDropdown userId={userId}>{panel}</WirePicksDropdown>}
    <div className="wire-score-content">{children}</div>
  </div>;
}
