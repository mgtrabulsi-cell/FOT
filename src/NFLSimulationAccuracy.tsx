import { useEffect, useId, useState } from 'react';
import type { Game } from './services/sportsData';
import { loadSimulationAccuracy } from './services/gamewireBot';
import { featuredSimulationMinimums, fullPlayerPerformances, strongSimulationPerformances, isFeaturedSimulationPlayer, simulationAccuracyStats } from '../supabase/functions/_shared/nflSimulationAccuracy';
import type { SimulationAccuracyReport } from '../supabase/functions/_shared/nflSimulationAccuracy';
import type { SimulationStat } from '../supabase/functions/_shared/nflSimulation';
import NFLSimulationResultsDownloads from './NFLSimulationResultsDownloads';
import NFLSimulationRecapDownloads from './NFLSimulationRecapDownloads';
import { useSimulationGraphicAccess } from './useSimulationGraphicAccess';

const number = (value: number) => value.toFixed(1);
export type SimulationResultsWeek = {
  selected: number | null; current: number | null; onChange: (week: number | null) => void;
  loading: boolean; error: boolean; onRetry: () => void;
};
export function NFLSimulationResults({ games, weekSelection }: { games: Game[]; weekSelection?: SimulationResultsWeek }) {
  const [selectedEvent, setSelectedEvent] = useState('all');
  const selectedGame = games.find(game => game.eventId === selectedEvent);
  const selectedGames = selectedEvent === 'all' ? games : selectedGame ? [selectedGame] : [];
  return <section className="wire-simulation-results" aria-label="Simulation Results">
    <h2>Simulation Results</h2>
    {weekSelection && <label>Results week <select aria-label="Simulation results week" value={weekSelection.selected ?? 'current'}
      onChange={event => {
        const value = event.target.value;
        if (value === 'current') weekSelection.onChange(null);
        else if (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 18) weekSelection.onChange(Number(value));
      }}>
      <option value="current">{weekSelection.current ? `Current · Week ${weekSelection.current}` : 'Current NFL week'}</option>
      {Array.from({ length: 18 }, (_, i) => <option key={i + 1} value={i + 1}>Week {i + 1}</option>)}
    </select></label>}
    <p>Past-week graphics use saved pregame simulations only. Games without a saved forecast are reported as unavailable; they are never simulated after kickoff.</p>
    {weekSelection?.error ? <p role="alert">Could not load this week’s games. <button type="button" onClick={weekSelection.onRetry}>Retry week</button></p>
      : weekSelection?.loading ? <p role="status">Loading selected week’s games and saved results…</p> : <>
    <p>Choose a game to compare its saved pregame scores and player projections with verified actual results, or view this slate’s closest predictions.</p>
    <label>Game <select value={selectedEvent} onChange={event => setSelectedEvent(event.target.value)}>
      <option value="all">All games · weekly accuracy rankings</option>
      {games.map(game => <option key={game.eventId} value={game.eventId}>{game.away.abbr} at {game.home.abbr} · {game.status}</option>)}
    </select></label>
    {!selectedGames.some(game => game.status === 'FINAL') && <p role="status">{selectedGames.length
      ? 'Results will be available after a game finishes and final statistics are verified.'
      : 'No games are available in this selection.'}</p>}
    <NFLSimulationAccuracy key={selectedEvent} games={selectedGames} weekly={selectedEvent === 'all'} exportSlate={games} exportWeek={weekSelection?.selected ?? weekSelection?.current ?? undefined} />
    </>}
  </section>;
}

export default function NFLSimulationAccuracy({ games, weekly = false, exportSlate, exportWeek }: { games: Game[]; weekly?: boolean; exportSlate?: Game[]; exportWeek?: number }) {
  const graphicAccess = useSimulationGraphicAccess();
  const [report, setReport] = useState<SimulationAccuracyReport | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [stat, setStat] = useState<keyof SimulationStat>('passingYards');
  const [gamesExpanded, setGamesExpanded] = useState(false);
  const [playersExpanded, setPlayersExpanded] = useState(false);
  const id = useId();
  const scope = games.map(game => `${game.eventId}:${game.date}:${game.home.id}:${game.away.id}`).sort().join(',');
  const hasFinished = games.some(game => game.status === 'FINAL');
  useEffect(() => {
    if (!hasFinished) return;
    const controller = new AbortController();
    let timer: number | undefined;
    setReport(null); setError('');
    const load = async () => {
      try {
        const data = await loadSimulationAccuracy(games, controller.signal);
        if (controller.signal.aborted) return;
        setReport(data); setError('');
      } catch (cause) {
        if (controller.signal.aborted) return;
        console.error('Could not load NFL simulation accuracy', cause);
        setError(cause instanceof Error ? cause.message : 'Simulation accuracy results could not load. Retry.');
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => { void load(); }, 60000);
    };
    void load();
    return () => { controller.abort(); if (timer !== undefined) window.clearTimeout(timer); };
  }, [scope, hasFinished, retry]);
  const downloadGames = exportSlate ?? (weekly ? games : []);
  const downloads = graphicAccess.allowed && downloadGames.length
    ? <NFLSimulationResultsDownloads games={downloadGames} stat={stat} week={exportWeek} /> : null;
  if (!hasFinished) return downloads;
  const playerRows = report?.games.flatMap(game => game.players.filter(player => player.stat === stat).map(player => ({ ...player, game })))
    .sort((a, b) => a.error - b.error || a.game.eventId.localeCompare(b.game.eventId) || a.playerId.localeCompare(b.playerId)) ?? [];
  const playerHighlights = playerRows.filter(isFeaturedSimulationPlayer).slice(0, 3);
  const performances = report ? fullPlayerPerformances(report) : [];
  const strongPerformances = report ? strongSimulationPerformances(report) : [];
  const exceeded = strongPerformances.filter(player => player.outcome === 'exceeded');
  const featuredMinimum = featuredSimulationMinimums[stat];
  return <section className="nfl-simulation-accuracy" aria-label={weekly ? 'Selected week simulation accuracy' : 'Game simulation accuracy'}>
    <header><h3>{weekly ? 'This slate’s simulation accuracy' : 'Simulation vs. final results'}</h3>
      <button type="button" onClick={() => setRetry(value => value + 1)}>Refresh results</button></header>
    <p>Published pregame scores vs. verified final results. Closest first; smaller differences are better. Select a top-three card to see all comparisons. Final-stat verification normally takes up to 15 minutes.</p>
    {downloads}
    {graphicAccess.allowed && <NFLSimulationRecapDownloads games={games} />}
    {error && <p role="alert">{error} Saved results remain visible when available.</p>}
    {!report && !error && <p role="status">Loading verified results…</p>}
    {report && <>
      {report.pending > 0 && <p>{report.pending} game{report.pending === 1 ? '' : 's'} awaiting a final result or verification.</p>}
      <div className="nfl-accuracy-cards">
      <section className="nfl-accuracy-card" aria-label="Game results">
      <button type="button" className="nfl-accuracy-card-toggle" aria-expanded={gamesExpanded} aria-controls={`${id}-games`} onClick={() => setGamesExpanded(value => !value)}>
        <span className="nfl-accuracy-card-title">Game results <small>Top {Math.min(3, report.games.length)}</small></span>
        <span className="nfl-accuracy-card-list" role="list">{report.games.slice(0, 3).map((game, index) => <span className="nfl-accuracy-card-row" role="listitem" key={game.eventId}>
          <b>{index + 1}. {game.away.abbr} – {game.home.abbr}</b>
          <span>Sim {Math.round(game.away.projected)} – {Math.round(game.home.projected)}{game.overtime ? ' F/OT' : ''} · Actual {game.away.actual} – {game.home.actual}</span>
          <small>{number(game.error)} average points missed</small>
        </span>)}</span>
        {!report.games.length && <span>No eligible verified game comparisons yet.</span>}
        <span className="nfl-accuracy-card-action">{gamesExpanded ? 'Hide full results' : 'View all game results'}</span>
      </button>
      <div id={`${id}-games`} hidden={!gamesExpanded}>
      <h4>Game scores · average points missed across both teams</h4>
      {report.games.length ? <div className="nfl-accuracy-table-wrap"><table><thead><tr>
        <th scope="col">Rank / game</th><th scope="col">Simulated</th><th scope="col">Actual</th><th scope="col">Avg. difference</th>
      </tr></thead><tbody>{report.games.map((game, index) => <tr key={game.eventId}>
        <th scope="row">{weekly ? `${index + 1}. ` : ''}{game.away.abbr} – {game.home.abbr}<small>{game.scenario}</small></th>
        <td>{Math.round(game.away.projected)} – {Math.round(game.home.projected)}{game.overtime ? ' F/OT' : ''}</td>
        <td>{game.away.actual} – {game.home.actual}</td><td>{number(game.error)} pts</td>
      </tr>)}</tbody></table></div> : <p>No eligible verified game comparisons yet.</p>}
      </div>
      </section>
      <section className="nfl-accuracy-card" aria-label="Player props">
      <label>Statistic <select value={stat} onChange={event => {
        const value = event.target.value;
        if (Object.prototype.hasOwnProperty.call(simulationAccuracyStats, value)) setStat(value as keyof SimulationStat);
      }}>{Object.entries(simulationAccuracyStats).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <button type="button" className="nfl-accuracy-card-toggle" aria-expanded={playersExpanded} aria-controls={`${id}-players`} onClick={() => setPlayersExpanded(value => !value)}>
        <span className="nfl-accuracy-card-title">Player props <small>Top {playerHighlights.length} · {simulationAccuracyStats[stat]}</small></span>
        {featuredMinimum !== undefined && <span className="nfl-accuracy-highlight-minimum">Featured minimum: {featuredMinimum} in both simulated and actual results.</span>}
        <span className="nfl-accuracy-card-list" role="list">{playerHighlights.map((player, index) => <span className="nfl-accuracy-card-row" role="listitem" key={`${player.game.eventId}:${player.playerId}`}>
          <b>{index + 1}. {player.name} · {player.team}</b>
          <span>Sim {number(player.projected)} · Actual {player.actual}</span><small>{number(player.error)} difference</small>
        </span>)}</span>
        {!playerHighlights.length && <span>No eligible highlights meet the featured minimums yet. Expand to view all available comparisons.</span>}
        <span className="nfl-accuracy-card-action">{playersExpanded ? 'Hide full results' : 'View all player results'}</span>
      </button>
      <div id={`${id}-players`} hidden={!playersExpanded}>
      <h4>Player projections · closest within each statistic</h4>
      {playerRows.length ? <div className="nfl-accuracy-table-wrap"><table><thead><tr>
        <th scope="col">Rank / player</th><th scope="col">Simulated</th><th scope="col">Actual</th><th scope="col">Difference</th>
      </tr></thead><tbody>{playerRows.map((player, index) => <tr key={`${player.game.eventId}:${player.playerId}:${player.stat}`}>
        <th scope="row">{index + 1}. {player.name}<small>{player.position} · {player.team} · {player.game.away.abbr} – {player.game.home.abbr}</small></th>
        <td>{number(player.projected)}</td><td>{player.actual}</td><td>{number(player.error)}</td>
      </tr>)}</tbody></table></div> : <p>No eligible reported actuals for {simulationAccuracyStats[stat].toLowerCase()} yet.</p>}
      </div>
      </section>
      </div>
      <section className="nfl-top-td-results" aria-label="Top projected touchdown player results">
        <h4>Top projected TD player <small>{report.games.filter(game => game.touchdownLeader).length} saved results</small></h4>
        <p>One highest-probability supported scorer from each saved pregame simulation. A result is locked with verified final stats; players without verified offensive participation are not scored as misses.</p>
        <p className="nfl-td-learning-note">Verified regulation-game hit/miss results feed the next simulation’s TD-probability learning. It activates only after 40 unique results (30 training, 10 validation) and only when later validation improves.</p>
        {report.games.some(game => game.touchdownLeader) ? <div className="nfl-top-td-grid">{report.games.filter(game => game.touchdownLeader).map(game => {
          const leader = game.touchdownLeader!;
          return <article className="nfl-top-td-result" key={`${game.eventId}:${leader.status === 'locked' ? leader.playerId : 'unavailable'}`}>
            <b>{game.away.abbr} – {game.home.abbr}</b>
            {leader.status === 'locked' ? <>
              <strong>{leader.name} · {leader.team}</strong>
              <span className={leader.result === 100 ? 'nfl-td-hit' : 'nfl-td-miss'}>{leader.result}% · {leader.scored ? 'TD scored' : 'No TD'}</span>
              <small>Pregame model chance {number(leader.probability * 100)}%{leader.estimated ? ' · team-position estimate' : ''}</small>
              <small>Locked {new Date(leader.lockedAt).toLocaleString()}</small>
            </> : <>
              <strong>No verified result</strong><small>{leader.reason}</small>
              <small>Locked {new Date(leader.lockedAt).toLocaleString()}</small>
            </>}
          </article>;
        })}</div> : <p role="status">No finalized game has a saved top-player TD result yet.</p>}
      </section>
      <section className="nfl-full-performances" aria-label="Exceeded strong projections">
        <h4>Exceeded strong projections <small>{exceeded.length} calls</small></h4>
        <p>Published calls of 50+ rushing/receiving yards and 1+ TD, or 200+ passing yards and 2+ TDs. Both components must be met and at least one exceeded. Uses the displayed pregame stat line, not a touchdown probability.</p>
        <p>{strongPerformances.length} verified calls: {exceeded.length} exceeded, {strongPerformances.filter(player => player.outcome === 'met').length} matched exactly, {strongPerformances.filter(player => player.outcome === 'missed').length} missed. Missing or estimated player lines are excluded.</p>
        <div className="nfl-full-performance-grid">{exceeded.map(player => <article className="nfl-accuracy-card" key={`${player.game.eventId}:${player.team}:${player.playerId}:${player.category}`}>
          <h5>{player.name}</h5>
          <p>{player.position} · {player.team} · {player.category} · {player.game.away.abbr} – {player.game.home.abbr}</p>
          <strong className="nfl-performance-match">Exceeded the pregame call</strong>
          <p>Projected {player.yards.projected} yards + {player.touchdowns.projected} TD; actual {player.yards.actual} yards + {player.touchdowns.actual} TD.</p>
        </article>)}</div>
        {!strongPerformances.length && <p>No eligible verified combined calls yet.</p>}
      </section>
      <section className="nfl-full-performances" aria-label="Full Player Performances">
        <h4>Full Player Performances <small>{performances.length} qualifying</small></h4>
        <p>Receiving performance calls matched, even when exact yardage differed. Both simulation and actual must have at least 60 receiving yards and 5 catches, with simulated receiving TDs at least 0.5 and actual receiving TDs at least 1. Projected TDs are expected counts, not probabilities or guaranteed touchdowns.</p>
        <p>Ordered by actual receiving touchdowns, then yards, then catches—not exact-stat accuracy. All qualifying players are included regardless of the statistic selected above.</p>
        <div className="nfl-full-performance-grid">{performances.map(player => <article className="nfl-accuracy-card" key={`${player.game.eventId}:${player.team}:${player.playerId}`}>
          <h5>{player.name}</h5>
          <p>{player.position} · {player.team} · {player.game.away.abbr} – {player.game.home.abbr}</p>
          <strong className="nfl-performance-match">Receiving performance call matched</strong>
          <div className="nfl-accuracy-table-wrap"><table aria-label={`${player.name} full receiving performance`}>
            <thead><tr><th scope="col">Statistic</th><th scope="col">Sim</th><th scope="col">Actual</th><th scope="col">Difference</th></tr></thead>
            <tbody>{[player.catches, player.yards, player.touchdowns].map(row => <tr key={row.stat}>
              <th scope="row">{simulationAccuracyStats[row.stat]}</th><td>{number(row.projected)}</td><td>{row.actual}</td><td>{number(Math.abs(row.projected - row.actual))}</td>
            </tr>)}</tbody>
          </table></div>
        </article>)}</div>
        {!performances.length && <p>No verified players meet all three receiving-performance criteria yet. Missing or excluded statistics are never filled in.</p>}
      </section>
      <p>Not sportsbook lines or bet grades. Player comparisons never mix units or count missing/DNP stats as zero. Regulation-only projections exclude overtime or unverified regulation actuals.</p>
      {(report.issues.length > 0 || report.games.some(game => game.issues.length > 0)) && <details><summary>Coverage and exclusions</summary>
        {report.issues.map(issue => <p key={issue}>{issue}</p>)}
        {report.games.map(game => game.issues.map(issue => <p key={`${game.eventId}:${issue}`}>{game.away.abbr} – {game.home.abbr}: {issue}</p>))}
      </details>}
    </>}
  </section>;
}
