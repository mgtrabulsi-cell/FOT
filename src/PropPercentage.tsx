import { useEffect, useRef, useState } from 'react';
import { loadBotDirectory, loadBotReport, readDirectorySnapshot, readSavedGameSimulation, loadGameSimulation } from './services/gamewireBot';
import { fetchScoreboards } from './services/sportsData';
import { projectedSimulationScore, roundedSimulationBox, selectedSimulationScenario } from '../supabase/functions/_shared/nflSimulation';
import type { BotPlayer, BotReport } from './services/gamewireBot';
import { readStatHubGroups } from './services/statHubLibrary';
import { distributionAtLine } from '../supabase/functions/_shared/gamewireBotIntelligence';
import { propConfidence } from './services/propConfidence';
import { loadNBAPlayerLabDirectory, loadNBAPlayerLabReport, readNBAPlayerLabDirectory } from './services/nbaPlayerLab';
import type { NBAPlayerLabReport } from './services/nbaPlayerLab';
import { nbaStatValue } from './services/nbaStats';

const nbaMarkets = [['points', 'Points'], ['rebounds', 'Rebounds'], ['assists', 'Assists'],
  ['pra', 'Points + Rebounds + Assists'], ['threePointersMade', 'Made Threes']] as const;

const markets = [
  ['player_reception_yds', 'Receiving yards'], ['player_receptions', 'Receptions'],
  ['player_rush_yds', 'Rushing yards'], ['player_pass_yds', 'Passing yards'],
  ['player_anytime_td', 'Anytime touchdown'],
  ['player_rush_rec_yds', 'Rushing + Receiving Yards'],
] as const;
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

function AnimatedChance({ chance }: { chance: number }) {
  const [display, setDisplay] = useState(chance);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(chance);
      return;
    }
    const start = performance.now();
    let frame: number;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 550);
      setDisplay(chance * (1 - (1 - progress) ** 3));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [chance]);
  return <strong className={chance > .5 ? 'gai-prop-above' : chance < .5 ? 'gai-prop-below' : undefined}
    aria-label={percent(chance)}><span aria-hidden="true">{percent(display)}</span></strong>;
}

export default function PropPercentage() {
  const [directory, setDirectory] = useState(readDirectorySnapshot);
  const [nbaDirectory, setNBADirectory] = useState(readNBAPlayerLabDirectory);
  const [nbaError, setNBAError] = useState('');
  const [query, setQuery] = useState(''), [player, setPlayer] = useState('');
  const [market, setMarket] = useState<string>(markets[0][0]), [line, setLine] = useState('');
  const [side, setSide] = useState('atLeast'), [retry, setRetry] = useState(0);
  const [rosterError, setRosterError] = useState('');
  const [report, setReport] = useState<{ id: string; data?: BotReport; nba?: NBAPlayerLabReport; touchdowns?: number; touchdownChance?: number; tdConfidence?: number; combinedYards?: number; error?: string }>();
  const [submitted, setSubmitted] = useState<{ player: string; market: string; line: string; side: string }>();
  const [suggest, setSuggest] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    setNBAError('');
    void loadNBAPlayerLabDirectory(controller.signal, value => {
      if (!controller.signal.aborted) setNBADirectory(value);
    }).then(value => {
      if (!controller.signal.aborted && value.issues.length) setNBAError('Some NBA rosters could not load.');
    }).catch(() => {
      if (!controller.signal.aborted) setNBAError('NBA player search could not load.');
    });
    return () => controller.abort();
  }, [retry]);
  useEffect(() => {
    const controller = new AbortController();
    setRosterError('');
    const timer = setTimeout(() => controller.abort(), 70000);
    let active = true;
    loadBotDirectory(controller.signal).then(data => {
      if (!controller.signal.aborted) setDirectory(data);
    }).catch((error: unknown) => { if (active) setRosterError(error instanceof Error ? error.message : 'Could not refresh NFL players.'); }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [retry]);
  async function calculate() {
    if (!player || (!anytime && !validLine)) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSubmitted({ player, market, line, side });
    setReport(undefined);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 70000);
    try {
      if (player.startsWith('nba:')) {
        const selected = nbaDirectory?.players.find(row => `nba:${row.teamId}:${row.id}` === player);
        if (!selected || !nbaDirectory) throw new Error('Select an NBA player from the search suggestions again.');
        const nba = await loadNBAPlayerLabReport(selected, nbaDirectory.season, controller.signal);
        if (request.current === controller && !controller.signal.aborted) setReport({ id: player, nba });
        return;
      }
      const data = await loadBotReport(player, 'ppr', controller.signal);
      let touchdowns: number | undefined;
      let touchdownChance: number | undefined;
      let tdConfidence: number | undefined;
      let combinedYards: number | undefined;
      if ((anytime || combined) && data.matchup) {
        const board = await fetchScoreboards(controller.signal, data.week);
        const game = board.games.find(row => row.league === 'NFL' && row.eventId === data.matchup?.eventId
          && Date.parse(row.date) === Date.parse(data.matchup.start));
        if (game) {
          const forecast = await readSavedGameSimulation(game) ?? await loadGameSimulation(game, controller.signal);
          const scenario = selectedSimulationScenario(forecast);
          const team = [scenario?.away, scenario?.home].find(row => row?.id === data.player.teamId);
          const simulated = team?.players.find(row => row.id === player);
          const score = projectedSimulationScore(scenario);
          if (combined && forecast.status === 'ready' && team?.totals && simulated && !simulated.issue && !simulated.estimate
            && simulated.stats.rushingYards && simulated.stats.receivingYards) {
            const row = roundedSimulationBox({ ...team, totals: team.totals }, team.id === game.home.id ? score?.home : score?.away).players[player];
            if (row?.rushingYards != null && row.receivingYards != null) combinedYards = row.rushingYards + row.receivingYards;
          }
          if (forecast.status === 'ready' && team?.totals && simulated && !simulated.issue
            && (simulated.stats.rushingTouchdowns || simulated.stats.receivingTouchdowns)) {
            const box = roundedSimulationBox({ ...team, totals: team.totals }, team.id === game.home.id ? score?.home : score?.away);
            const row = box.players[player];
            if (row) touchdowns = (row.rushingTouchdowns ?? 0) + (row.receivingTouchdowns ?? 0);
            const mean = (simulated.stats.rushingTouchdowns?.mean ?? 0) + (simulated.stats.receivingTouchdowns?.mean ?? 0);
            if (data.eligibleForGuidance && game.status === 'UPCOMING' && Date.parse(game.date) > Date.now()
              && !simulated.estimate && Number.isFinite(mean) && mean >= 0) {
              touchdownChance = -Math.expm1(-mean);
              const opportunities = (simulated.stats.rushingAttempts?.mean ?? 0) + (simulated.stats.receptions?.mean ?? 0);
              tdConfidence = propConfidence(touchdownChance, [
                [mean, .35],
                [touchdowns === undefined ? undefined : Math.min(1, touchdowns), .20],
                [Math.min(1, opportunities / 18) * Math.min(1, mean * 2), .15],
              ]);
            }
          }
        }
      }
      if (request.current === controller && !controller.signal.aborted) setReport({ id: player, data, touchdowns, touchdownChance, tdConfidence, combinedYards });
    } catch (error) {
      if (request.current === controller && (!controller.signal.aborted || timedOut))
        setReport({ id: player, error: timedOut ? 'Projection request timed out. Try Search again.' : error instanceof Error ? error.message : 'Player projections could not load.' });
    } finally { clearTimeout(timer); }
  }
  const players = directory?.players ?? [];
  const normalize = (value: string) => value.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
  const usage = new Map<string, number>();
  const groups = readStatHubGroups('NFL');
  for (const group of groups) if (group.league === 'NFL') {
    for (const row of group.players) if (row.gamesWithUsage > 0) {
      usage.set(`${group.team.id}:${row.id}`, row.position === 'QB' ? row.passingAttempts : row.position === 'RB' ? row.carries + row.targets : row.targets);
    }
  }
  const positionOrder = ['WR', 'RB', 'QB', 'TE'];
  const matches = [...players].sort((a, b) =>
    positionOrder.indexOf(a.position) - positionOrder.indexOf(b.position)
    || (usage.get(`${b.teamId}:${b.id}`) ?? -1) - (usage.get(`${a.teamId}:${a.id}`) ?? -1)
    || a.name.localeCompare(b.name));
  const suggestions = normalize(query) ? matches.filter(row => normalize(row.name).includes(normalize(query))).slice(0, 10) : [];
  const nbaSuggestions = normalize(query) ? (nbaDirectory?.players ?? []).filter(row => normalize(row.name).includes(normalize(query))).slice(0, 10) : [];
  function selectPlayer(row: BotPlayer) {
    setPlayer(row.id); setQuery(row.name); setSuggest(false);
    setMarket(row.position === 'QB' ? 'player_pass_yds' : row.position === 'RB' ? 'player_rush_yds' : 'player_reception_yds');
  }
  const searched = submitted?.player === player && submitted.market === market && submitted.line === line && submitted.side === side;
  const current = searched && report?.id === player ? report : undefined;
  const projection = current?.data?.projections.find(row => row.market === market);
  const validLine = line.trim() !== '' && Number.isFinite(Number(line)) && Number(line) >= 0;
  const anytime = market === 'player_anytime_td';
  const combined = market === 'player_rush_rec_yds';
  const distribution = validLine && current?.data?.eligibleForGuidance && projection?.distribution
    ? distributionAtLine(projection.distribution, Number(line)) : null;
  const threshold = Number(line);
  const nbaMarket = nbaMarkets.find(([key]) => key === market)?.[0];
  const nbaSelected = player.startsWith('nba:');
  const activeMarkets = nbaSelected ? nbaMarkets : markets;
  const kickoff = Date.parse(current?.nba?.game?.date ?? current?.data?.matchup?.start ?? '');
  const cutoff = Number.isFinite(kickoff) ? Math.min(kickoff, Date.now()) : Date.now();
  const recentHistory = (rows: readonly { eventId: string; date: string; value: number }[]) => [...new Map([...rows]
    .filter(row => row.eventId && Number.isFinite(row.value) && Date.parse(row.date) < cutoff)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .map(row => [row.eventId, row])).values()].slice(0, 12);
  const history = recentHistory(nbaMarket ? (current?.nba?.profile?.games ?? []).flatMap(game => {
    const value = nbaStatValue(game.stats, nbaMarket);
    return value === undefined ? [] : [{ eventId: game.id, date: game.date, value }];
  }) : projection?.evidence?.observations ?? []);
  const weight = history.length >= 8 && projection?.simulation ? .2 : 0;
  const blend = (modeled: number, hit: (value: number) => boolean) => weight
    ? (1 - weight) * modeled + weight * history.filter(row => hit(row.value)).length / history.length : modeled;
  const chance = anytime ? current?.touchdownChance ?? null
    : distribution ? blend(side === 'under' ? distribution.under : side === 'over' ? distribution.over : distribution.over + distribution.push,
      value => side === 'under' ? value < threshold : side === 'over' ? value > threshold : value >= threshold) : null;
  const hits = (value: number) => anytime ? value >= 1 : side === 'under' ? value < threshold : side === 'over' ? value > threshold : value >= threshold;
  const rate = (rows: typeof history) => rows.filter(row => hits(row.value)).length / rows.length;
  const evidence = projection?.evidence;
  const direction = side === 'under' ? -1 : 1;
  const margin = projection?.estimate != null ? direction * (projection.estimate - threshold) / Math.max(1, threshold, projection.estimate) : undefined;
  const confidence = anytime ? current?.tdConfidence : chance !== null && projection?.simulation
    ? propConfidence(chance, [
      [margin === undefined ? undefined : .5 + margin, .20],
      [history.length >= 8 ? rate(history) : undefined, .15],
      [history.length >= 8 ? rate(history.slice(0, 5)) : undefined, .10],
      [evidence?.usage?.season && evidence.usage.recentGames >= 3
        ? .5 + direction * (evidence.usage.recent / evidence.usage.season - 1) : undefined, .08],
      [projection.defenseRank != null ? .5 + direction * (projection.defenseRank - 16.5) / 32 : undefined, .07],
    ]) : undefined;
  const cachedHistory = !nbaSelected && confidence === undefined && current ? recentHistory(groups.flatMap(group => group.league !== 'NFL' ? [] :
    group.players.filter(row => row.id === player).flatMap(row => row.recentGames.flatMap(game => {
      const stats = game.stats;
      const value = anytime
        ? stats.rushingTouchdowns !== undefined && stats.receivingTouchdowns !== undefined
          ? stats.rushingTouchdowns + stats.receivingTouchdowns
          : (stats.rushingTouchdowns ?? 0) + (stats.receivingTouchdowns ?? 0) > 0 ? 1 : undefined
        : combined ? stats.rushingYards != null && stats.receivingYards != null ? stats.rushingYards + stats.receivingYards : undefined
        : market === 'player_receptions' ? stats.receptions : market === 'player_reception_yds' ? stats.receivingYards
          : market === 'player_rush_yds' ? stats.rushingYards : stats.passingYards;
      return value === undefined ? [] : [{ eventId: game.gameId, date: game.date, value }];
    })))) : [];
  const fallback = history.length ? history : cachedHistory;
  const combinedEstimate = current?.combinedYards;
  const combinedConfidence = combinedEstimate === undefined || !current?.data?.eligibleForGuidance ? undefined
    : propConfidence(.5, [
      [.5 + direction * (combinedEstimate - threshold) / Math.max(1, threshold, Math.abs(combinedEstimate)), .65],
      [fallback.length >= 3 ? rate(fallback) : undefined, .25],
      [fallback.length >= 5 ? rate(fallback.slice(0, 5)) : undefined, .10],
    ]);
  const nbaEstimate = nbaMarket && current?.nba?.projection?.stats[nbaMarket === 'threePointersMade' ? 'threePointers' : nbaMarket]?.mean;
  const nbaConfidence = typeof nbaEstimate === 'number' ? propConfidence(.5, [
    [.5 + direction * (nbaEstimate - threshold) / Math.max(1, threshold, nbaEstimate), .65],
    [history.length >= 3 ? rate(history) : undefined, .25],
    [history.length >= 5 ? rate(history.slice(0, 5)) : undefined, .10],
  ]) : undefined;
  const simulationConfidence = confidence ?? combinedConfidence ?? nbaConfidence;
  const displayedConfidence = simulationConfidence ?? (fallback.length ? rate(fallback) * Math.min(1, fallback.length / 8) : 0);
  return <section className="gai-prop-calculator" aria-label="NFL and NBA prop percentage calculator">
    <h2>Prop Percentage</h2>
    <p className="gai-note">Explore GameWire simulation confidence for NFL and NBA player props at your own threshold.</p>
    <form className="gai-prop-fields" onSubmit={event => { event.preventDefault(); void calculate(); }}>
      <div><label>Search players<input type="search" value={query} placeholder="e.g. CeeDee Lamb or Luka Dončić" aria-controls={suggest && (suggestions.length || nbaSuggestions.length) ? 'gai-prop-suggestions' : undefined} onChange={event => { setQuery(event.target.value); setSuggest(true); setPlayer(''); setMarket(markets[0][0]); }} /></label>
        {suggest && (suggestions.length > 0 || nbaSuggestions.length > 0) && <div id="gai-prop-suggestions" className="gai-ranking-matches" role="group" aria-label="Matching players">
          {suggestions.map(row => <button key={`nfl:${row.id}`} type="button" onClick={() => selectPlayer(row)}>{row.name} · NFL · {row.teamAbbr} · {row.position}</button>)}
          {nbaSuggestions.map(row => <button key={`nba:${row.teamId}:${row.id}`} type="button" onClick={() => {
            setPlayer(`nba:${row.teamId}:${row.id}`); setQuery(row.name); setSuggest(false); setMarket('points');
          }}>{row.name} · NBA · {row.team.abbr}</button>)}
        </div>}
      </div>
      <label>Prop<select value={market} onChange={event => setMarket(event.target.value)}>
        {activeMarkets.filter(([key]) => {
          if (nbaSelected) return true;
          const position = players.find(row => row.id === player)?.position;
          return key === 'player_anytime_td' || key === 'player_rush_rec_yds' || !position || (position === 'QB' ? ['player_pass_yds', 'player_rush_yds'].includes(key)
            : key !== 'player_pass_yds' && (position === 'RB' || key !== 'player_rush_yds'));
        }).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      {!anytime && <><label>Outcome<select value={side} onChange={event => setSide(event.target.value)}>
        <option value="atLeast">At least</option><option value="over">Over</option><option value="under">Under</option>
      </select></label>
      <label>Threshold<input type="number" min="0" step="any" value={line} onChange={event => setLine(event.target.value)} /></label></>}
      {anytime && <p>At least 1 rushing or receiving touchdown</p>}
      <button type="submit" disabled={!player || (!anytime && !validLine) || (searched && !current)}>Search</button>
    </form>
    {(rosterError || nbaError) && <p role="status">{[rosterError, nbaError].filter(Boolean).join(' ')} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry roster</button></p>}
    <div className="gai-prop-result" aria-live="polite">
      {current ? <>
        <span className="eyebrow">GameWire Simulation Confidence</span>
        <AnimatedChance chance={displayedConfidence} />
        {simulationConfidence === undefined && <p>{fallback.length
          ? `Verified history fallback · ${fallback.length} recorded appearances; small samples receive less weight.`
          : 'No supporting data.'} This is not the probability of hitting this prop.</p>}
        {current.error && <p>{current.error}</p>}
        <p>{current.nba?.player.name ?? current.data?.player.name ?? (nbaSelected ? query : players.find(row => row.id === player)?.name)} · {anytime ? 'At least 1 rushing or receiving TD' : `${side === 'atLeast' ? 'At least' : side === 'over' ? 'Over' : 'Under'} ${Number(line)} ${activeMarkets.find(([key]) => key === market)?.[1].toLowerCase()}`}</p>
      </> : <p>{!player ? 'Choose a player to begin.' : !anytime && !validLine ? 'Enter a nonnegative threshold.' : !searched ? 'Press Search to calculate.' : 'Loading player projections…'}</p>}
      {typeof nbaEstimate === 'number' && <dl className="gai-prop-sim-projection">
        <dt>GameWire simulation projection</dt><dd>{nbaEstimate.toFixed(1)} {nbaMarkets.find(([key]) => key === nbaMarket)?.[1].toLowerCase()}</dd>
      </dl>}
      {current?.data && (anytime ? current.touchdowns !== undefined : combined ? combinedEstimate !== undefined : projection?.simulation && projection.estimate != null) && <dl className="gai-prop-sim-projection">
        <dt>GameWire simulation projection</dt>
        <dd>{anytime ? `${current.touchdowns} Anytime TDs` : combined ? `${combinedEstimate} rushing + receiving yards` : `${projection?.estimate} ${projection?.label.toLowerCase()}`}</dd>
      </dl>}
    </div>
  </section>;
}
