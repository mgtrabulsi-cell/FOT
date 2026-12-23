import { useEffect, useRef, useState } from 'react';
import TeamAbbrMark from './TeamAbbrMark';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';
import { guestSimulationLimit, promptSimulationRegistration, rememberGuestSimulationClaim } from './services/guestSimulation';
import LockedGameSimulation from './LockedGameSimulation';
import type { ComponentProps } from 'react';
import DraggableTabs from './DraggableTabs';
import { ResultsGraphicDownload } from './GamewaireResultsDownload';
import SimulationParlayBuilder from './SimulationParlayBuilder';
import { useSimulationGraphicAccess } from './useSimulationGraphicAccess';
import { nbaDailyPerformers, projectedNBAScore } from '../supabase/functions/_shared/nbaSimulation';
import type { NBAAccuracyReport, NBAGameSimulation, NBAPlayerProjection } from '../supabase/functions/_shared/nbaSimulation';
import { isNBADailyTripleLocked, loadNBAAccuracy, loadNBADailyTriple, loadNBASimulation, readGuestNBASimulation, readSavedNBADailyTriple } from './services/nbaSimulation';
import type { NBADailyTriple } from './services/nbaSimulation';
import { renderNBADailyTripleGraphic } from './services/nbaSimulationGraphic';
import { renderNBAMatchupGraphic, renderNBASimRecap } from './services/nbaMatchupGraphic';
import type { Game } from './services/sportsData';

const value = (n: number) => Math.round(n).toString();
function projectionFlame(player: NBAPlayerProjection, stat: keyof NonNullable<NBAPlayerProjection['lastTenHits']>) {
  const hits = player.lastTenHits?.[stat];
  if (!player.stats[stat] || hits === undefined || !Number.isInteger(hits) || hits < 8 || hits > 10) return null;
  const label = stat === 'threePointers' ? '3PM' : stat === 'pra' ? 'PRA' : stat;
  const description = `Matched or exceeded GameWire's ${label} projection in ${hits} of the last 10 games played`;
  return <span className="nba-projection-flame" role="img" aria-label={description} title={description}>
    <img src="/projection-flame.svg" width="16" height="19" alt="" />{hits}/10
  </span>;
}
const stamp = (time: string) => new Date(time).toLocaleString();
const line = (player: NBAPlayerProjection) => `${value(player.stats.points.mean)} PTS / ${value(player.stats.rebounds.mean)} REB / ${value(player.stats.assists.mean)} AST`;
function NBAGraphicDownload({ generate, ...props }: Omit<ComponentProps<typeof ResultsGraphicDownload>, 'generate'> & {
  generate: (signal: AbortSignal) => Promise<Blob | Blob[]>;
}) {
  const access = useSimulationGraphicAccess(), requests = useRef(new Set<AbortController>());
  useEffect(() => () => { for (const controller of requests.current) controller.abort(); }, [access.allowed]);
  if (!access.allowed) return access.error ? <p role="alert">{access.error}</p> : null;
  return <ResultsGraphicDownload {...props} generate={async () => {
    if (!access.allowed) throw new Error('NBA simulation graphics are restricted to the site owner.');
    const controller = new AbortController(); requests.current.add(controller);
    try {
      const blob = await generate(controller.signal);
      controller.signal.throwIfAborted();
      return blob;
    } finally { requests.current.delete(controller); }
  }} />;
}
function ForecastStatus({ forecast, error }: { forecast?: NBAGameSimulation; error?: string }) {
  return <>{error && <p className="feed-warning" role="alert">{error}</p>}
    {forecast?.status !== 'ready' && <p role="status">{forecast?.stage ?? 'Loading saved NBA simulation...'}</p>}
    {forecast?.status !== 'ready' && forecast && <progress aria-label="NBA historical games prepared" value={forecast.progress.completed} max={forecast.progress.total} />}</>;
}
export function NBADailyPerformers({ forecasts, games, date, initiallyOpen, guest }: { forecasts: NBAGameSimulation[]; games: Game[]; date: string; initiallyOpen?: boolean; guest?: boolean }) {
  const [now, setNow] = useState(() => new Date());
  const locked = isNBADailyTripleLocked(date, now);
  const [snapshot, setSnapshot] = useState<{ date: string; players?: NBADailyTriple; error?: boolean }>();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => { setNow(new Date()); clearTimeout(timer); timer = setTimeout(tick, 60_000 - Date.now() % 60_000); };
    tick();
    const unsubscribe = subscribeForegroundRefresh(tick);
    return () => { clearTimeout(timer); unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!locked) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const players = await loadNBADailyTriple(date, controller.signal);
        if (controller.signal.aborted) return;
        setSnapshot({ date, players });
        if (players) return;
      } catch (cause) {
        if (controller.signal.aborted) return;
        console.error('Could not load the locked Daily Triple', cause);
        setSnapshot({ date, error: true });
      }
      timer = setTimeout(() => void refresh(), 30_000);
    }
    void readSavedNBADailyTriple(date).then(players => {
      if (controller.signal.aborted) return;
      if (players) setSnapshot({ date, players });
      else void refresh();
    });
    return () => { controller.abort(); clearTimeout(timer); };
  }, [date, locked]);
  const saved = snapshot?.date === date ? snapshot : undefined;
  const players = locked ? saved?.players ?? [] : nbaDailyPerformers(forecasts, date);
  const onFire = guest ? [] : nbaDailyPerformers(forecasts, date, 'fire');
  const access = useSimulationGraphicAccess();
  const [selection, setSelection] = useState<{ date: string; ids: string[] } | null>(null);
  const selected = selection?.date === date ? players.filter(player => selection.ids.includes(player.id)) : [];
  const covered = games.filter(game => forecasts.some(row => row.eventId === game.eventId && row.status === 'ready'
    && Date.parse(row.kickoff) === Date.parse(game.date))).length;
  const generate = async (signal: AbortSignal) => {
    signal.throwIfAborted();
    return renderNBADailyTripleGraphic(selected.map(player => ({ player, rank: players.indexOf(player) + 1, projection: line(player) })));
  };
  return <div className="nba-slate-tools">
  <details name="nba-slate" open={initiallyOpen} className="nba-simulation-leaders" aria-label="Daily top three projected PRA performers">
    <summary className="nba-simulation-leaders-toggle">
      <span><span className="eyebrow">THE DAILY TRIPLE</span><strong>Daily projected PRA leaders</strong></span>
      <i className="nba-simulation-leaders-chevron" aria-hidden="true" />
    </summary>
    <div className="nba-simulation-leaders-content">
    <p className="nba-note">{date} · Points + rebounds + assists · {locked ? '6 p.m. ET snapshot' : `${covered}/${games.length} games ready. Locks at 6 p.m. ET.`}</p>
    <div className="nba-simulation-leader-grid">{players.map((player, index) => <article key={player.id}>
      <span className="eyebrow">#{index + 1} · {player.team} vs {player.opponent}</span><h4>{player.name}</h4>
      <strong>{value(player.stats.pra.mean)} <small>projected PRA</small></strong><p>{line(player)}</p>
      <details><summary>Matchup &amp; range</summary>
        <small>{value(player.stats.minutes.mean)} MIN · {player.status}{player.limited ? ' · Limited sample' : ''}</small><p>{player.matchup}</p>
        <small>P10–P90: {value(player.stats.pra.p10)}–{value(player.stats.pra.p90)} PRA</small></details>
    </article>)}</div>
    {!players.length && <p role="status">{locked ? saved?.error ? 'The locked Daily Triple could not load. Retrying shortly.'
      : saved ? 'No locked player projections are available for this date.' : 'Loading the locked Daily Triple...'
      : 'No supported player projections yet. The background preparation refreshes automatically.'}</p>}
    <small>Conditional on playing. Usage-ranked players, not confirmed starters. Experimental estimates, not betting recommendations.</small>
    {access.allowed && <button type="button" disabled={!players.length} onClick={() => setSelection({ date, ids: players.map(player => player.id) })}>Create Graphic</button>}
    {access.allowed && selection?.date === date && <fieldset><legend>Daily Triple players</legend>
      {players.map(player => <label key={player.id}><input type="checkbox" checked={selection.ids.includes(player.id)}
        onChange={event => setSelection({ date, ids: event.target.checked ? [...selection.ids, player.id] : selection.ids.filter(id => id !== player.id) })} />{player.name}</label>)}
      <NBAGraphicDownload generate={generate} disabled={!selected.length} filename={`GameWire-NBA-Daily-Triple-${date}.png`}
        label="Download PNG" description="Selected Daily Triple projections"
        alt="Daily Triple projected points, rebounds and assists leaders" />
    </fieldset>}
    </div>
  </details>
  <details name="nba-slate" className="nba-fire-list">
    <summary aria-label="On Fire players" title="On Fire: matched or beat projected PRA in at least 8 of 10 games">
      <img src="/projection-flame.svg" width="32" height="38" alt="" />
    </summary>
    <section aria-label="On Fire PRA leaders">
      <header className="wire-box-group-title"><h3>On Fire</h3><small>{date}</small></header>
      <p>{date >= '2026-12-24' ? 'Reached this game’s projected PRA in at least 8 of the last 10 games played.' : 'Matched or beat projected PRA in at least 8 of the last 10 games played.'}</p>
      {guest ? <p role="status">Sign in to view On Fire players.</p> : <>
        {covered < games.length && <p role="status">Updating projections: {covered} of {games.length} games ready.</p>}
        {!onFire.length && covered === games.length && <p role="status">No qualifying players on this slate.</p>}
        {!!onFire.length && <ul aria-label="Player projections">{onFire.map(player => <li key={player.id}>
          <div><strong>{player.name}</strong><small>{player.team} {player.teamId === forecasts.find(row => row.eventId === player.eventId)?.homeTeamId ? 'vs' : '@'} {player.opponent}</small></div>
          <div><small>Last 10</small><b>{player.lastTenHits?.pra}/10</b>{date >= '2026-12-24' && <small>{(player.lastTenHits?.pra ?? 0) * 10}%</small>}</div>
          <div><small>Proj. PRA</small><b>{value(player.stats.pra.mean)}</b></div>
          <div className="nba-fire-stats">
            <span><small>PTS</small>{value(player.stats.points.mean)}</span>
            <span><small>REB</small>{value(player.stats.rebounds.mean)}</span>
            <span><small>AST</small>{value(player.stats.assists.mean)}</span>
            <span><small>3PM</small>{player.stats.threePointers ? value(player.stats.threePointers.mean) : <span aria-label="No verified 3PM data">—</span>}</span>
          </div>
        </li>)}</ul>}
      </>}
    </section>
  </details>
  </div>;
}
export default function NBAGameSimulation({ game, forecast: savedForecast, error: savedError, onGuestRestricted }: { game: Game; forecast?: NBAGameSimulation; error?: string; onGuestRestricted?: (eventId: string) => void }) {
  const guest = typeof localStorage !== 'undefined' && localStorage.getItem('gamewire-guest-mode') === 'true';
  const [opened, setOpened] = useState(() => guest ? readGuestNBASimulation(game) : undefined);
  const [openError, setOpenError] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => guest && openError !== guestSimulationLimit
    ? subscribeForegroundRefresh(() => setRevision(value => value + 1)) : undefined, [guest, openError]);
  useEffect(() => {
    if (!guest) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const result = await loadNBASimulation(game, controller.signal, true);
        if (controller.signal.aborted) return;
        setOpenError(undefined);
        setOpened(previous => previous?.status === 'ready' && result.status !== 'ready' ? previous : result);
        if (result.status === 'ready') rememberGuestSimulationClaim(game);
        else timer = setTimeout(load, 30000);
      } catch (cause) {
        if (controller.signal.aborted) return;
        const message = cause instanceof Error ? cause.message : 'NBA simulation could not load.';
        setOpenError(message);
        if (message === guestSimulationLimit) {
          setOpened(undefined);
          onGuestRestricted?.(game.eventId);
          promptSimulationRegistration(game);
        } else timer = setTimeout(load, 15000);
      }
    };
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [game.eventId, game.date, guest, onGuestRestricted, revision]);
  const forecast = guest ? opened : savedForecast;
  const error = guest ? opened?.status === 'ready' ? undefined : openError : savedError;
  const [stat, setStat] = useState<'pra' | 'points' | 'rebounds' | 'assists' | 'threePointers'>('pra');
  const [selection, setSelection] = useState({ eventId: game.eventId, side: 'away' as 'home' | 'away' });
  const selectedSide = selection.eventId === game.eventId ? selection.side : 'away';
  const ready = forecast?.status === 'ready' && forecast.home && forecast.away;
  const generateRecap = async (signal: AbortSignal) => {
    const report = await loadNBAAccuracy([game], signal);
    const result = report.games.find(row => row.eventId === game.eventId);
    if (!result?.actuals) throw new Error('The verified final score and saved pregame simulation are not ready to export.');
    return renderNBASimRecap(game, result.forecast, result.actuals, projectedNBAScore(result.forecast));
  };
  const generate = async (signal: AbortSignal) => {
    const refreshed = await loadNBASimulation(game, signal);
    if (refreshed.status !== 'ready') throw new Error('NBA game simulation is not ready to export.');
    return renderNBAMatchupGraphic(refreshed, undefined, { [game.away.id]: game.away.color, [game.home.id]: game.home.color });
  };
  if (guest && openError === guestSimulationLimit) return <LockedGameSimulation game={game} />;
  return <section className="nba-simulation-panel wire-simulation-box" aria-label="NBA GamewAIre simulation">
    <header><span className="eyebrow">GAMEWAIRE / NBA SIMULATION</span><h3>{game.away.abbr} at {game.home.abbr}</h3></header>
    <ForecastStatus forecast={forecast} error={error} />
    {ready && <>
      <p className="nba-note">{forecast.runs.toLocaleString()} joint resamples · {forecast.history.away}/{forecast.history.home} historical team games
        · Saved {stamp(forecast.forecastAt!)} · {forecast.lockedAt ? 'Pregame locked; only verified availability changes may revise before tipoff' : 'Automatic pregame refresh every 10 minutes'}
        {forecast.refreshing ? ' · Backfill / refresh continues' : ''}</p>
      <div className="sim-team-switch" role="group" aria-label="Projected team">
        {(['away', 'home'] as const).map(side => <button key={side} type="button" aria-pressed={selectedSide === side}
          title={game[side].name} aria-label={`${game[side].abbr} ${game[side].name}`}
          onClick={() => setSelection({ eventId: game.eventId, side })}>
          <TeamAbbrMark league="nba" logo={game[side].logo} abbr={game[side].abbr} />
          {game[side].name || game[side].abbr}
        </button>)}
      </div>
      <DraggableTabs className="nfl-player-stat-tabs" ariaLabel="NBA projected player statistics" selected={stat} onSelect={setStat}
        options={[{ key: 'pra', label: 'PRA' }, { key: 'points', label: 'Points' }, { key: 'rebounds', label: 'Rebounds' }, { key: 'assists', label: 'Assists' }, { key: 'threePointers', label: '3PM' }]} />
      <h3 className="wire-box-title">Projected Box Score</h3>
      {[forecast[selectedSide]!].map(team => <section key={team.id}><div className="wire-box-group">
        <header className="wire-box-group-title"><h4>{team.name}</h4><small>{team.players.length} {team.players.length === 1 ? 'player' : 'players'}</small></header>
        <div className="nba-table-scroll wire-box-scroll" role="region" aria-label={`${team.name} projected player statistics`} tabIndex={0}>
          <table className="nba-table wire-projected-table"><thead><tr><th>Player</th><th>MIN</th><th>PTS</th><th>REB</th><th>AST</th><th>3PM</th><th>PRA</th>{stat !== 'pra' && <th>{stat === 'threePointers' ? '3PM' : stat.toUpperCase()} P10–P90</th>}</tr></thead>
            <tbody>{[...team.players].sort((a, b) => (b.stats[stat]?.mean ?? -1) - (a.stats[stat]?.mean ?? -1) || a.id.localeCompare(b.id)).map(player =>
              <tr key={player.id}><th scope="row">{player.name}{projectionFlame(player, stat)}<small>{player.position} · {player.status}</small></th>
                <td>{value(player.stats.minutes.mean)}</td><td>{value(player.stats.points.mean)}</td><td>{value(player.stats.rebounds.mean)}</td><td>{value(player.stats.assists.mean)}</td>
                <td>{player.stats.threePointers ? value(player.stats.threePointers.mean) : <span aria-label="No verified 3PM data">—</span>}</td>
                <td><b>{value(player.stats.pra.mean)}</b></td>{stat !== 'pra' && <td>{player.stats[stat] ? `${value(player.stats[stat]!.p10)}–${value(player.stats[stat]!.p90)}` : <span aria-label="No verified 3PM data">—</span>}</td>}</tr>)}</tbody></table>
        </div></div>{!team.players.length && <p>No players have sufficient verified personal evidence.</p>}
        <details><summary>Player matchup adjustments</summary>{team.players.map(player => <p key={player.id}><b>{player.name}:</b> {player.matchup}</p>)}</details>
      </section>)}
      <NBAGraphicDownload generate={generate} disabled={false} filename={`GameWire-NBA-Simulation-${game.eventId}.png`}
        label="Download NBA simulation" description="Projected final scores and each team's top five by projected PRA" alt="NBA simulation with opposing team panels and five projected PRA leaders per team" />
      <SimulationParlayBuilder key={`parlay-${game.eventId}-${forecast.forecastAt}`} game={game} sport="NBA" forecast={forecast} />
      <details><summary>Model, availability &amp; data notes</summary>{forecast.warnings.map((warning, i) => <p key={i}>{warning}</p>)}
        <p>Learning corrections activate only after 30 training games and 10 held-out games improve absolute error by at least 5%; otherwise they stay neutral.
          Team scores and player projections are separate estimates. Missing players and statistics are not invented.</p>
        {!!forecast.injuries.length && <ul>{forecast.injuries.map(player => <li key={player.id}>{player.name}: {player.status}{player.excluded ? ' · Excluded' : ' · Conditional on playing'}</li>)}</ul>}
      </details>
    </>}
    {game.status === 'FINAL' && <NBAGraphicDownload generate={generateRecap} disabled={false}
      filename={`GameWire-NBA-Sim-Recap-${game.eventId}.png`} label="Sim Recap Graphic"
      description="Verified final scores and saved pregame projections" alt="NBA simulation recap comparing the final score with the pregame projection" />}
  </section>;
}
export function NBASimulationResults({ games }: { games: Game[] }) {
  const [report, setReport] = useState<NBAAccuracyReport | null>(null), [error, setError] = useState(''), [revision, setRevision] = useState(0);
  const key = games.map(game => `${game.eventId}:${game.date}:${game.home.id}:${game.away.id}`).sort().join(',');
  useEffect(() => {
    if (!games.length) { setReport(null); return; }
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    setReport(null); setError('');
    const load = async () => {
      try { const result = await loadNBAAccuracy(games, controller.signal); if (!controller.signal.aborted) { setReport(result); setError(''); } }
      catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'NBA results could not load.'); }
      if (!controller.signal.aborted) timer = setTimeout(() => void load(), 60000);
    };
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [key, revision]);
  const settled = report?.games.filter(row => row.actuals) ?? [];
  const winnerRecord = settled.reduce((record, row) => {
    const projected = row.forecast.home!.score.mean - row.forecast.away!.score.mean, actual = row.actuals!.home.score - row.actuals!.away.score;
    if (projected === 0) record.noWinner++; else if (Math.sign(projected) === Math.sign(actual)) record.wins++; else record.losses++;
    return record;
  }, { wins: 0, losses: 0, noWinner: 0 });
  const generate = async (signal: AbortSignal) => {
    const fresh = await loadNBAAccuracy(games, signal);
    const completed = fresh.games.filter(row => row.actuals);
    if (!completed.length) throw new Error('No verified NBA finals are available to export.');
    const slides: Blob[] = [];
    for (const row of completed) {
      signal.throwIfAborted();
      const game = games.find(game => game.eventId === row.eventId);
      slides.push(await renderNBAMatchupGraphic(row.forecast, row.actuals!, game ? { [game.away.id]: game.away.color, [game.home.id]: game.home.color } : {}));
    }
    return slides;
  };
  return <section className="nba-simulation-panel" aria-label="NBA simulation results"><h3>NBA simulation results</h3>
    <button type="button" onClick={() => setRevision(n => n + 1)}>Refresh results</button>
    {error && <p role="alert" className="feed-warning">{error}</p>}
    {!report && !error && <p role="status">Loading verified results...</p>}
    {report && <><p>Winner calls: {winnerRecord.wins} W · {winnerRecord.losses} L · {winnerRecord.noWinner} no winner forecast.
      {' '}{report.games.length - settled.length} pending · {report.issues.length} unavailable.</p>
      {report.issues.map(issue => <p key={issue} className="nba-note">{issue}</p>)}
      {report.games.map(row => <details key={row.eventId}><summary>{row.forecast.away!.abbr} at {row.forecast.home!.abbr}
        {row.actuals ? ` · Final ${row.actuals.away.score}–${row.actuals.home.score}` : ' · Awaiting verified final'}</summary>
        <p>Pregame expected score: {value(row.forecast.away!.score.mean)}–{value(row.forecast.home!.score.mean)} · Saved {stamp(row.forecast.forecastAt!)}</p>
        {[row.forecast.away!, row.forecast.home!].map(team => <div key={team.id} className="nba-table-scroll" role="region" aria-label={`${team.name} PRA results`} tabIndex={0}>
          <table className="nba-table"><thead><tr><th>{team.abbr} player</th><th>Sim PRA</th><th>Actual PRA</th><th>Difference</th><th>Sim 3PM</th><th>Actual 3PM</th></tr></thead>
            <tbody>{team.players.map(player => {
              const actual = row.actuals && [row.actuals.away, row.actuals.home].find(side => side.id === team.id)?.players[player.id];
              const pra = actual ? actual.points + actual.rebounds + actual.assists : null;
              return <tr key={player.id}><th scope="row">{player.name}</th><td>{value(player.stats.pra.mean)}</td>
                <td>{pra === null ? row.actuals ? 'Not verified / DNP' : 'Pending' : pra}</td><td>{pra === null ? '—' : value(Math.abs(pra - player.stats.pra.mean))}</td>
                <td>{player.stats.threePointers ? value(player.stats.threePointers.mean) : <span aria-label="No verified 3PM data">—</span>}</td><td>{actual ? actual.threePointers ?? <span aria-label="No verified 3PM data">—</span> : row.actuals ? 'Not verified / DNP' : 'Pending'}</td></tr>;
            })}</tbody></table>
        </div>)}
      </details>)}
    </>}
    <NBAGraphicDownload generate={generate} disabled={!settled.length} filename="GameWire-NBA-Simulation-Results.png"
      label="Sim Recap Graphic" description="One Instagram slide per game with verified finals and each team's five projected PRA leaders" alt="NBA matchup results comparing final scores and player stats with saved pregame projections" />
  </section>;
}
