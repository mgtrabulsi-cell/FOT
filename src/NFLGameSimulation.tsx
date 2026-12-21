import { guestSimulationLimit, promptSimulationRegistration, rememberGuestSimulationClaim } from './services/guestSimulation';
import LockedGameSimulation from './LockedGameSimulation';
import { useEffect, useState } from 'react';
import type { Game } from './services/sportsData';
import { loadGameSimulation, readSavedGameSimulation } from './services/gamewireBot';
import { originalNFLKickoff } from './services/nflOriginalKickoff';
import { supabase } from './services/supabaseClient';
import { ResultsGraphicDownload } from './GamewaireResultsDownload';
import SimulationParlayBuilder from './SimulationParlayBuilder';
import NFLSimulationAccuracy from './NFLSimulationAccuracy';
import NFLSimulationPlayerLog from './NFLSimulationPlayerLog';
import { useSimulationGraphicAccess } from './useSimulationGraphicAccess';
import { renderSimulationGraphic } from './services/nflSimulationGraphic';
import { legacyNFLSimulationVersion, projectedSimulationScore, roundedSimulationBox, selectedSimulationScenario } from '../supabase/functions/_shared/nflSimulation';
import type { NFLGameSimulation, SimulationStat, SimulationTeamResult } from '../supabase/functions/_shared/nflSimulation';

const statLabels: Record<keyof SimulationStat, string> = {
  passingAttempts: 'ATT', completions: 'CMP', passingYards: 'PASS YDS', passingTouchdowns: 'PASS TD',
  rushingAttempts: 'ATT', rushingYards: 'RUSH YDS', rushingTouchdowns: 'RUSH TD',
  receptions: 'REC', receivingYards: 'REC YDS', receivingTouchdowns: 'REC TD',
};
const groups: Array<{ title: string; positions: string[]; columns: Array<keyof SimulationStat> }> = [
  { title: 'Quarterbacks', positions: ['QB'], columns: ['passingYards', 'passingTouchdowns', 'rushingYards', 'rushingTouchdowns', 'completions', 'passingAttempts'] },
  { title: 'Backfield', positions: ['RB'], columns: ['rushingAttempts', 'rushingYards', 'rushingTouchdowns'] },
  { title: 'Receiving', positions: ['WR', 'TE', 'RB'], columns: ['receptions', 'receivingYards', 'receivingTouchdowns'] },
];

function TeamSimulation({ team, game, projectedScore }: { team: SimulationTeamResult; game: Game; projectedScore?: number }) {
  const [selectedLog, setSelectedLog] = useState<{ playerId: string; group: string } | null>(null);
  const selectedPlayer = team.players.find(player => player.id === selectedLog?.playerId);
  if (team.totals === null) return null;
  const box = roundedSimulationBox({ ...team, totals: team.totals }, projectedScore);
  return (
    <section className="nfl-simulation-team">
      <header className="nfl-simulation-team-title"><span>{team.abbr}</span><h3>{team.name}</h3><b>{box.score}</b></header>
      {team.players.some(player => player.estimate) && <p className="nfl-simulation-caption">Team-position estimates are uncalibrated role estimates based on verified NFL team production, not personal game histories.</p>}
      {groups.map(group => {
        const players = team.players.filter(player => group.positions.includes(player.position));
        if (group.title === 'Receiving') players.sort((a, b) =>
          (box.players[b.id].receptions ?? -1) - (box.players[a.id].receptions ?? -1)
          || (box.players[b.id].receivingYards ?? -1) - (box.players[a.id].receivingYards ?? -1)
          || a.name.localeCompare(b.name));
        if (!players.length) return null;
        return <div key={group.title}><section className="wire-box-group">
          <header className="wire-box-group-title"><h4>{group.title}</h4><small>{players.length} {players.length === 1 ? 'player' : 'players'}</small></header>
          <div className="nfl-simulation-table-scroll wire-box-scroll" tabIndex={0} role="region" aria-label={`${team.name} ${group.title.toLowerCase()} projections`}>
          <table className="wire-projected-table" aria-label={group.title === 'Receiving' ? 'Projected stat lines, most receptions first' : 'Projected stat lines'}>
            <thead><tr><th scope="col">Player</th>{group.columns.map(key => <th scope="col" key={key}>{statLabels[key]}</th>)}</tr></thead>
            <tbody>{players.map(player => <tr key={player.id} className={player.issue ? 'nfl-simulation-unavailable' : undefined}>
              <th scope="row"><button type="button" className="nfl-simulation-player-link"
                aria-label={`View ${player.name} game log`} aria-expanded={selectedLog?.playerId === player.id && selectedLog.group === group.title}
                onClick={() => setSelectedLog(current => current?.playerId === player.id && current.group === group.title ? null : { playerId: player.id, group: group.title })}>{player.name}</button>
                <small>{player.position}{player.estimate ? ' · Team-position estimate' : ''}{player.issue ? ' · Unavailable' : ''}</small></th>
              {group.columns.map(key => <td key={key}>{box.players[player.id][key] !== undefined
                ? <b>{box.players[player.id][key]}</b> : <span aria-label="No supported projection">—</span>}</td>)}
            </tr>)}</tbody>
          </table>
          </div>
          </section>
          {selectedPlayer && selectedLog?.group === group.title && <NFLSimulationPlayerLog key={`${game.eventId}:${game.date}:${selectedPlayer.id}`}
            player={selectedPlayer} game={game} onClose={() => setSelectedLog(null)} />}
        </div>;
      })}
      <details className="nfl-simulation-accounting" aria-label={`${team.name} projected team totals and score accounting`}>
        <summary>Team totals &amp; score accounting</summary>
        <dl>
          <div><dt>PASS / REC YDS</dt><dd>{box.totals.passingYards !== null
            ? <><b>{box.totals.passingYards}</b> pass = <b>{box.listed.receivingYards}</b> WR/TE/RB receiving{box.remainder.otherReceivingYards ? <> + <b>{box.remainder.otherReceivingYards}</b> unallocated receiving</> : null}</>
            : 'Passing/receiving accounting unavailable.'}</dd></div>
          <div><dt>CMP / REC</dt><dd>{box.totals.completions !== null
            ? <><b>{box.totals.completions}</b> completions = <b>{box.listed.receptions}</b> listed catches{box.remainder.otherReceptions ? <> + <b>{box.remainder.otherReceptions}</b> unallocated catches</> : null}</>
            : 'Completion/reception accounting unavailable.'}</dd></div>
          <div><dt>RUSH YDS</dt><dd><b>{box.totals.rushingYards}</b> total = <b>{box.listed.rushingYards}</b> listed + <b>{box.remainder.otherRushingYards}</b> other rushing</dd></div>
          {box.scoring && <>
            <div><dt>PASS / REC TD</dt><dd><b>{box.totals.passingTouchdowns}</b> passing = <b>{box.listed.receivingTouchdowns}</b> listed receiving + <b>{box.remainder.otherReceivingTouchdowns}</b> other receiving</dd></div>
            <div><dt>RUSH TD</dt><dd><b>{box.totals.rushingTouchdowns}</b> total = <b>{box.listed.rushingTouchdowns}</b> listed + <b>{box.remainder.otherRushingTouchdowns}</b> other rushing</dd></div>
            <div className="nfl-simulation-points-line"><dt>PROJECTED SCORE</dt><dd><b>{box.score}</b> = 6 x (<b>{box.totals.passingTouchdowns}</b> passing TD + <b>{box.totals.rushingTouchdowns}</b> rushing TD) + <b>{box.scoring.otherPoints}</b> other points</dd></div>
          </>}
        </dl>
        <p>Receiving yards and catches are allocated across supported listed targets by projected share, giving higher-production targets more of the remainder. Without supported targets, production stays unallocated; missing player stats are never invented. Other rushing production remains a team remainder.</p>
        {box.scoring ? <p>Passing and receiving TDs count once. Other points are an unattributed scoring remainder that may include extra points, field goals, conversions, safeties or defensive scores; no kicker stat line or specific scoring breakdown is inferred.</p>
          : <p>Touchdown and scoring-point accounting is unavailable for this older forecast.</p>}
      </details>
    </section>
  );
}

function TeamEvidence({ team }: { team: SimulationTeamResult }) {
  return <details className="nfl-simulation-stat-details">
        <summary>Expected values, ranges & player evidence</summary>
        {team.matchup && <p>Opponent pass-defense adjustment: {team.matchup.passingYardsMultiplier >= 1 ? '+' : ''}{((team.matchup.passingYardsMultiplier - 1) * 100).toFixed(1)}% to receiving-yard efficiency. Historical allowance adjustment, not a guaranteed outcome.</p>}
        <p>Whole-number lines allocate the receiving remainder across supported listed targets by projected share; the underlying expected values and ranges below are before that allocation. A projected 0 TD does not mean a zero chance of scoring. Dashes mean no supported projection, not zero production.</p>
        {team.players.map(player => <article key={player.id}>
          <h4>{player.name} · {player.position}</h4>
          {player.estimate && <p>Team-position estimate · {player.estimate.games} verified team games · Uncalibrated. Estimated markets use team/position production, not this player’s actual game history.</p>}
          <p>{player.games} verified games{player.priorTeams.some(id => id !== team.id) ? ' · Includes prior teams' : ''}
            {player.headToHeadGames > 0 ? ` · ${player.headToHeadGames} against this opponent` : ''}</p>
          <p>{player.status} · {player.role}</p>
          {player.issue && <p className="nfl-simulation-issue">{player.issue}</p>}
          <dl>{Object.entries(player.stats).map(([key, stat]) => <div key={key}>
            <dt>{statLabels[key as keyof SimulationStat]}</dt><dd>Expected {stat!.mean.toFixed(2)} · 10th–90th: {stat!.p10}–{stat!.p90}</dd>
          </div>)}</dl>
        </article>)}
      </details>;
}

export default function NFLGameSimulationPanel({ game, initialSimulation, onForecast, onScenarioChange, onGuestRestricted, guest = false }: { game: Game; initialSimulation?: NFLGameSimulation; onForecast?: (forecast: NFLGameSimulation) => void; onScenarioChange?: (scenarioId: string) => void; onGuestRestricted?: (eventId: string) => void; guest?: boolean }) {
  const originalKickoff = originalNFLKickoff(game);
  const graphicAccess = useSimulationGraphicAccess();
  const [response, setResponse] = useState<NFLGameSimulation | null>(initialSimulation ?? null);
  const [forecast, setForecast] = useState<NFLGameSimulation | null>(initialSimulation?.status === 'ready' ? initialSimulation : null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [locked, setLocked] = useState(Date.parse(game.date) - 30 * 60000 <= Date.now());
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      const delay = Date.parse(game.date) - 30 * 60000 - Date.now();
      setLocked(delay <= 0);
      const next = delay > 0 ? delay : Date.parse(game.date) - Date.now();
      if (next > 0) timer = window.setTimeout(check, Math.min(next, 2147483647));
    };
    check();
    return () => { if (timer !== undefined) window.clearTimeout(timer); };
  }, [game.date]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined, attempts = 0, failures = 0, inFlight = false, guestRestricted = false;
    setError('');
    setResponse(previous => previous?.eventId === game.eventId && Date.parse(previous.kickoff) === Date.parse(game.date) ? previous : null);
    setForecast(previous => previous?.eventId === game.eventId && Date.parse(previous.kickoff) === Date.parse(game.date) ? previous : null);
    if (!guest) void readSavedGameSimulation(originalKickoff ? { ...game, date: originalKickoff } : game).then(saved => {
      if (!saved || controller.signal.aborted) return;
      setResponse(previous => previous?.eventId === game.eventId && Date.parse(previous.kickoff) === Date.parse(game.date) && previous.status === 'ready' ? previous : saved);
      setForecast(previous => previous?.eventId === game.eventId && Date.parse(previous.kickoff) === Date.parse(game.date) ? previous : saved);
    }).catch(() => undefined);
    const load = async () => {
      if (inFlight || guestRestricted || controller.signal.aborted) return;
      inFlight = true;
      setLoading(true);
      try {
        const result = await loadGameSimulation(originalKickoff ? { ...game, date: originalKickoff } : game, controller.signal, guest);
        if (controller.signal.aborted) return;
        failures = 0;
        setError('');
        setResponse(result);
        if (guest && result.status === 'ready') rememberGuestSimulationClaim(game);
        if (result.status === 'ready' && !originalKickoff && Date.parse(result.kickoff) === Date.parse(game.date)) onForecast?.(result);
        if (result.status === 'ready') setForecast(previous => previous?.eventId === result.eventId
          && Date.parse(previous.kickoff) === Date.parse(result.kickoff)
          && Date.parse(previous.forecastAt ?? '') > Date.parse(result.forecastAt ?? '') ? previous : result);
        if ((originalKickoff || Date.parse(game.date) <= Date.now()) && result.status === 'ready') return;
        const delay = locked ? 60000 : ++attempts >= 60 || result.status === 'ready' && !result.refreshing ? 300000 : result.status === 'collecting' ? 30000 : 60000;
        timer = window.setTimeout(() => { void load(); }, delay);
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (guest && cause instanceof Error && cause.message === guestSimulationLimit) {
          guestRestricted = true;
          setError(guestSimulationLimit);
          setForecast(null);
          setResponse(null);
          onGuestRestricted?.(game.eventId);
          promptSimulationRegistration(game);
          return;
        }
        console.error('NFL game simulation failed', game.eventId, cause);
        setError(cause instanceof Error ? cause.message : 'The NFL simulation could not load. Retry.');
        const delay = Math.min(300000, 15000 * 2 ** Math.min(failures++, 5));
        timer = window.setTimeout(() => { void load(); }, delay);
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    const reconnect = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      failures = 0;
      void load();
    };
    window.addEventListener('online', reconnect);
    void load();
    return () => { controller.abort(); if (timer !== undefined) window.clearTimeout(timer); window.removeEventListener('online', reconnect); };
  }, [game.eventId, game.date, game.home.id, game.away.id, retry, locked, onForecast, originalKickoff, guest, onGuestRestricted]);
  const displayed = forecast;
  const scenario = selectedSimulationScenario(displayed ?? undefined) ?? displayed?.scenarios[0];
  useEffect(() => { if (scenario && !originalKickoff) onScenarioChange?.(scenario.id); }, [scenario?.id, onScenarioChange, originalKickoff]);
  const [admin, setAdmin] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState(game.away.id);
  const selectedTeam = scenario?.home?.id === selectedTeamId ? scenario.home : scenario?.away;
  const projectedScore = projectedSimulationScore(scenario);
  useEffect(() => {
    if (!supabase || guest) return;
    let active = true, revision = 0;
    const check = async () => {
      const current = ++revision;
      setAdmin(false);
      const permission = await supabase!.rpc('gamewaire_can_admin');
      if (permission.error) {
        console.error('Could not verify simulation diagnostics permissions', permission.error);
        return;
      }
      if (active && current === revision) setAdmin(permission.data === true);
    };
    const refresh = () => { void check().catch(cause => { console.error('Could not load simulation diagnostics permissions', cause); }); };
    refresh();
    const { data } = supabase.auth.onAuthStateChange(() => { ++revision; setAdmin(false); window.setTimeout(() => { if (active) refresh(); }, 0); });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [guest]);
  if (guest && error === guestSimulationLimit) return <LockedGameSimulation game={game} />;
  return (
    <section className="nfl-simulation" aria-labelledby="nfl-simulation-heading">
      {scenario?.home && scenario.away && <div className="nfl-simulation-scoreboard" role="group" aria-label="Projected final score">
        <p>Projected final score{projectedScore?.overtime ? ' · F/OT' : ''}</p>
        <div className="nfl-simulation-scores">
          {[scenario.away, scenario.home].map((team, index) => <div key={team.id}>
            <b>{team.abbr}</b><span>{team.name}</span><strong>{(index === 0 ? projectedScore?.away : projectedScore?.home) ?? '—'}</strong>
            <small className="nfl-simulation-win-share">{(team.winProbability * 100).toFixed(1)}% simulated win chance</small>
          </div>)}
        </div>
        {scenario.tieProbability != null && scenario.tieProbability > 0 && <p>{(scenario.tieProbability * 100).toFixed(1)}% simulated tie chance</p>}
      </div>}
      {scenario?.home && scenario.away && selectedTeam && displayed?.evidenceMode !== 'team-only' &&
        <div className="nfl-simulation-team-switch" role="group" aria-label="Projected box score team">
          {[scenario.away, scenario.home].map(team => <button key={team.id} type="button"
            aria-pressed={selectedTeam.id === team.id} onClick={() => setSelectedTeamId(team.id)}>
            <span>{team.abbr}</span><b>{team.name}</b>
          </button>)}
        </div>}
      {scenario?.home && scenario.away && selectedTeam && displayed?.evidenceMode !== 'team-only' && <div className="nfl-simulation-teams">
        <h3 className="wire-box-title">Projected Box Score</h3>
        <div role="region" aria-label={`${selectedTeam.name} projected box score`}>
          <TeamSimulation key={`${game.eventId}:${selectedTeam.id}`} team={selectedTeam} game={game} projectedScore={projectedScore ? selectedTeam.id === scenario.home.id ? projectedScore.home : projectedScore.away : undefined} />
        </div>
      </div>}
      {projectedScore?.overtime && <p className="nfl-simulation-caption"><strong>Projected F/OT</strong>{projectedScore.archiveExtension ? ' · Pregame-evidence OT extension; original historical forecast remains unchanged.' : ''}</p>}
      <header className="nfl-simulation-header">
        <div><h2 id="nfl-simulation-heading">GamewAIre Game Simulation</h2></div>
        {(!locked || error) && <button type="button" disabled={loading} onClick={() => setRetry(value => value + 1)}>{error ? locked ? 'Retry saved forecast' : 'Retry' : 'Refresh'}</button>}
      </header>
      <details hidden className="nfl-simulation-caption">
      <summary>Forecast details</summary>
      <p>Experimental · Production across teams · Not a betting recommendation</p>
      {locked && <p>{Date.parse(game.date) <= Date.now()
        ? 'Kickoff has passed. Only saved pregame simulations can be viewed; projections are not regenerated or replaced with live statistics.'
        : 'The 30-minute lock deadline has passed. Scores stay frozen unless a confirmed pregame QB change requires a clearly marked revision.'}</p>}
      {displayed?.qbMatchup && <div className="nfl-simulation-caption" aria-label="Automatic QB matchup">
        <strong>QB matchup: {displayed.qbMatchup.away.name} ({displayed.qbMatchup.away.confirmed ? 'confirmed game roster' : 'projected, unconfirmed'}) vs. {displayed.qbMatchup.home.name} ({displayed.qbMatchup.home.confirmed ? 'confirmed game roster' : 'projected, unconfirmed'})</strong>
        <p>{displayed.qbMatchup.lockedAt ? 'Locked' : 'Lock scheduled'} · {new Date(displayed.qbMatchup.lockedAt ?? displayed.qbMatchup.lockAt).toLocaleString('en-US',
          { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}</p>
        {displayed.qbMatchup.revision > 0 && <p>Revision {displayed.qbMatchup.revision} · {displayed.qbMatchup.revisionReason}. Original locked simulation retained.</p>}
        {!displayed.qbMatchup.home.confirmed || !displayed.qbMatchup.away.confirmed ? <p>No explicit starting-QB declaration was available for both teams. Depth/usage candidates are projected choices, not confirmed starters.</p> : null}
      </div>}
      {!displayed?.qbMatchup && scenario && displayed?.evidenceMode !== 'team-only' && <p>Archived projected QB matchup: {scenario.quarterbacks.away} vs. {scenario.quarterbacks.home}. Starting QBs were not explicitly confirmed in this archive.</p>}
      {displayed && scenario?.home && scenario.away && <p>{displayed.evidenceMode === 'team-only' ? 'Verified score history' : 'Rounded stat lines'} · {displayed.runs.toLocaleString()} joint draws. {scenario.overtime && 'Player stats cover regulation only; real NFL ties remain represented in the model probabilities.'}</p>}
      </details>
      {error && !displayed && <div className="nfl-simulation-caption">
        <p role={locked ? 'alert' : 'status'}>{locked ? error : `${forecast ? 'Your saved simulation remains available while updates reconnect.' : 'Preparing your simulation. A feed interruption is delaying updates.'} Automatic retries continue, including when your connection returns.`}</p>
      </div>}
      {error && displayed && <p className="nfl-simulation-caption" role="status">Showing the saved simulation. Updates could not connect; automatic retries continue.</p>}
      {displayed && (originalKickoff || Date.parse(displayed.kickoff) !== Date.parse(game.date)) && <p className="nfl-simulation-caption">Original pregame forecast. This simulation was not updated for the rescheduled kickoff and is not used for current picks.</p>}
      {displayed?.warnings.filter(warning => warning.startsWith('Device storage could not save')).map(warning =>
        <p key={warning} className="nfl-simulation-caption" role="alert">{warning}</p>)}
      {!response && !error && <p role="status">Loading the saved GamewAIre simulation…</p>}
      {!displayed && response && !error && !locked && <p role="status">Preparing your GamewAIre simulation. Updates load automatically.</p>}
      {displayed && (
        <>
          {scenario?.issue && <p role="status">This quarterback scenario is not available yet.</p>}
          {scenario?.home && scenario.away && (
            <>
              {!projectedScore && <p role="status">Projected final unavailable.</p>}
              {graphicAccess.error && <p role="alert">{graphicAccess.error}</p>}
              {graphicAccess.allowed && !originalKickoff && <div className="nfl-simulation-graphic-downloads">
              <ResultsGraphicDownload key={`${game.eventId}-${scenario.id}`} label="Download game graphic" disabled={false}
                generate={() => renderSimulationGraphic(scenario, game.date, { away: game.away.color, home: game.home.color })}
                filename={`GameWire-Simulation-${scenario.away.abbr}-${scenario.home.abbr}-${game.eventId}.png`}
                snapshotNote="Snapshot from your last download. Download again after the simulation updates."
                description="1600 x 1000 PNG: both scores, QBs with passing and rushing yards, top RB by carries and top two receivers by receptions. Uses the selected QB scenario; unavailable stats stay blank."
                alt={`${scenario.away.name} vs ${scenario.home.name} simulated scores and player projections`} />
              <ResultsGraphicDownload key={`instagram-${game.eventId}-${scenario.id}`} label="Download Instagram graphic" disabled={false}
                generate={() => renderSimulationGraphic(scenario, game.date, { away: game.away.color, home: game.home.color }, 'instagram')}
                filename={`GameWire-Simulation-${scenario.away.abbr}-${scenario.home.abbr}-${game.eventId}-Instagram.png`}
                description="Instagram portrait PNG (1080 x 1350). Same projections, including QB rushing yards, with larger stat blocks arranged for the portrait layout."
                snapshotNote="Snapshot from your last download. Download again after the simulation updates."
                alt={`${scenario.away.name} vs ${scenario.home.name} Instagram simulation graphic`} />
              <SimulationParlayBuilder key={`parlay-${game.eventId}-${displayed.forecastAt}-${scenario.id}`}
                game={game} sport="NFL" forecast={displayed} />
              </div>}
              <details hidden className="nfl-simulation-score-details"><summary>Score expectations & ranges</summary>
                {[scenario.away, scenario.home].map(team => <p key={team.id}>{team.abbr}: expected {team.score.mean.toFixed(2)} points · 10th–90th: {team.score.p10}–{team.score.p90} · Outscored opponent in {(team.winProbability * 100).toFixed(1)}% of draws</p>)}
                <p>{((scenario.tieProbability ?? 0) * 100).toFixed(1)}% {scenario.overtime ? 'final ties after empirical possession overtime' : 'tied-score draws; overtime was not separately simulated in this archived model'}.
                  {scenario.overtime && <> Overtime in {(scenario.overtime.probability * 100).toFixed(1)}% of draws; score-only, with no invented player production. Equal rounded averages do not imply a tied game.</>}</p>
                {scenario.projectedOvertime && <p>Projected F/OT is a conditional continuation of the tied rounded estimate, not the overall average score. It selects the most frequent decisive final from {scenario.projectedOvertime.runs.toLocaleString()} empirical overtime runs; {scenario.projectedOvertime.runs - scenario.projectedOvertime.decisiveRuns} tied continuations were not selected. Original win/tie probabilities and regulation player projections are unchanged.</p>}
              </details>
              {displayed.evidenceMode === 'team-only' && <p className="nfl-simulation-caption">Player stat lines, touchdown accounting and numerical starter/injury adjustments are not supported by the available evidence. No missing player production is filled with zeros.</p>}
            </>
          )}
        </>
      )}
      {game.status === 'FINAL' && <NFLSimulationAccuracy key={`${game.eventId}:${game.date}`} games={[game]} />}
      {admin && (response || error) && <details className="nfl-simulation-method"><summary>Admin: preparation, history &amp; evidence</summary>
          {error && <p className="nfl-simulation-issue" role="status">Update issue: {error}. Saved projections remain available; automatic retries continue.</p>}
          {response && <div className="nfl-simulation-progress">
            <b>{response.stage}: {response.progress.completed}/{response.progress.total}</b>
            <progress max={Math.max(1, response.progress.total)} value={response.progress.completed} aria-label={response.stage} />
            <small>{game.away.abbr}: {response.history.away}/100 team games · {game.home.abbr}: {response.history.home}/100 team games</small>
            <p>The server automatically prepares the upcoming NFL week. Preparation continues even if you close it.</p>
            <ul>{response.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>
          </div>}
          {displayed && <>
          {scenario?.issue && <p>{scenario.issue}</p>}
          <p className="nfl-simulation-caption">Evidence checked {new Date(displayed.checkedAt).toLocaleString()} · Forecast saved {new Date(displayed.forecastAt!).toLocaleString()} · {displayed.history.home} home-team / {displayed.history.away} away-team completed games (target: 100 each).</p>
          {displayed.evidenceMode && <p>Coverage: {displayed.evidenceMode}. {displayed.refreshing ? 'Additional history is collecting.' : 'Collection complete.'}</p>}
          {displayed.learning && <div>
            <h3>Results-based simulation learning</h3>
            <p>Final scores include overtime. Player/stat learning uses verified non-overtime results, grouped by position and statistic. Verified players still contribute when teammates use estimates; estimated player lines never train this layer. Both overperformances and misses count. Corrections stay inactive until at least 30 training and 10 later validation games show lower error; future improvement is not guaranteed.</p>
            {[...Object.entries(displayed.learning.adjustments), ...Object.entries(displayed.learning.playerAdjustments ?? {})].map(([metric, adjustment]) => <p key={metric}>
              {metric}: {adjustment.active ? `${Math.round((adjustment.adjustment - 1) * 100)}% validated correction` : 'No validated correction active'}
              {' · '}{adjustment.trainingGames} training / {adjustment.validationGames} validation games
            </p>)}
          </div>}
          {displayed.version === legacyNFLSimulationVersion && <p>This earlier forecast has no touchdown estimates.</p>}
            <p>Questionable players are assumed to participate at observed usage. Listed out/inactive players are excluded. Offensive-line and defensive injury impacts are not numerically estimated without validated participation evidence.</p>
            {displayed.injuries.length ? <ul>{displayed.injuries.map((injury, i) => <li key={i}>{injury.name} ({injury.position}, {injury.teamId === game.home.id ? game.home.abbr : game.away.abbr}): {injury.status}</li>)}</ul> : <p>No complete confirmed game-day injury report is available. Refer to evidence issues for source availability.</p>}
            {scenario?.away && <TeamEvidence team={scenario.away} />}
            {scenario?.home && <TeamEvidence team={scenario.home} />}
          </>}
          </details>}
    </section>
  );
}
