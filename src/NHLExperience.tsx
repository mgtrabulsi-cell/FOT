import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { ChevronLeft, ChevronRight, Star } from 'lucide-react';
import type { FavoriteTarget } from './services/sportsData';
import TeamAbbrMark, { teamMarkColor } from './TeamAbbrMark';
import NotificationBell from './NotificationBell';
import { WirePicksDropdown } from './WireWithPicks';
import { nbaCalendarDate, shiftNBACalendarDate } from './services/sportsData';
import { supabase } from './services/supabaseClient';

type Team = { id: string; name: string; abbr: string; score: string; color?: string };
type Game = { id: string; date: string; status: string; live: boolean; pregame: boolean; sides: Team[] };
type Details = {
  sides: { id: string; name: string; goals: number; assists: number; points: number; shots: number; ice: string }[][];
  goals: { id: string; period: string; shootout: boolean; time: string; team: string; scorer: string; assists: string[]; away?: number; home?: number; seasonGoals?: number | null; strength?: string }[];
};

const ordinal = new Intl.PluralRules('en-US', { type: 'ordinal' });
const matchupDate = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' });
const byScoring = (first: { goals: number; assists: number }, second: { goals: number; assists: number }) =>
  (second.goals ?? 0) - (first.goals ?? 0) || (second.assists ?? 0) - (first.assists ?? 0);
const ordinalLabel = (value: number) => `${value}${({ one: 'st', two: 'nd', few: 'rd', other: 'th', zero: 'th', many: 'th' })[ordinal.select(value)]}`;
type Projection = {
  runs: number; awayScore: number; homeScore: number; overtimeProbability: number; homeWinProbability: number;
  history: { away: number; home: number };
  players: { id: string; teamId: string; name: string; games: number; goals: number; assists: number; points: number }[];
};

const forecastKey = (userId: string, game: Game) => `nhl-preview:${userId}:${game.id}:${game.date}`;
function savedForecast(userId: string, game: Game): Projection | null {
  try { return JSON.parse(localStorage.getItem(forecastKey(userId, game)) ?? 'null'); }
  catch { return null; }
}

function NHLProjection({ game, date, userId, delay, onResult, controls }: { game: Game; date: string; userId: string; delay: number; onResult?: (id: string, value: Projection) => void; controls?: Favorites }) {
  const [side, setSide] = useState(0);
  const [result, setResult] = useState<Projection | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const saved = savedForecast(userId, game);
    if (saved && saved.players.every(player => Number.isInteger(player.assists))) { setResult(saved); onResult?.(game.id, saved); return; }
    const timer = window.setTimeout(() => { void supabase?.functions.invoke<{ projection: Projection | null }>('nhl-preview', { body: { date, eventId: game.id } })
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data) setFailed(true);
        else {
          setResult(data.projection);
          if (data.projection) onResult?.(game.id, data.projection);
          if (data.projection && Date.now() < Date.parse(game.date) - 30 * 60000) {
            try { localStorage.setItem(forecastKey(userId, game), JSON.stringify(data.projection)); } catch { /* Storage is optional. */ }
          }
        }
      }).catch(() => { if (active) setFailed(true); });
    }, delay);
    return () => { active = false; window.clearTimeout(timer); };
  }, [date, game.id, game.date, delay, userId, onResult]);
  if (onResult) return null;
  if (failed) return <p role="alert">Could not load this NHL projection.</p>;
  if (result === undefined) return <p role="status">Running GamewAIre...</p>;
  if (!result) return <p role="status">Projection unavailable: insufficient history or within 30 minutes of puck drop.</p>;
  const [away, home] = game.sides;
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  return <section className="nba-simulation-panel wire-simulation-box" aria-label={`${away.abbr} at ${home.abbr} projections`}>
    <Scorebug game={game} score={`${result.awayScore} – ${result.homeScore}`} status="Projected score" controls={controls} />
    <p>{home.abbr} win {percent(result.homeWinProbability)} · Overtime {percent(result.overtimeProbability)} · {result.runs.toLocaleString()} simulations</p>
    <p>Team history: {away.abbr} {result.history.away} games · {home.abbr} {result.history.home} games</p>
    <h3 className="wire-box-title">Projected Box Score</h3>
    <TeamTabs game={game} side={side} select={setSide} />
    {[game.sides[side]].map(team => <section className="wire-box-group" key={team.id}><header className="wire-box-group-title"><h4>{team.name}</h4></header><div className="nba-table-scroll wire-box-scroll" role="region" aria-label={`${team.name} simulated box score`} tabIndex={0}><table className="nba-table nhl-player-table wire-projected-table"><thead><tr><th>Player</th><th>G</th><th>A</th><th>PTS</th></tr></thead>
      <tbody>{result.players.filter(player => player.teamId === team.id).sort(byScoring).map(player => <tr key={player.id}><th scope="row">{player.name} {controls && <NHLFavorite item={player} type="player" controls={controls} />}</th><td>{player.goals}</td><td>{player.assists}</td><td>{player.points}</td></tr>)}</tbody>
    </table></div></section>)}
  </section>;
}

type Favorites = { favorites: FavoriteTarget[]; onToggleFavorite: (target: FavoriteTarget) => void };

function NHLFavorite({ item, type, controls }: { item: { id: string; name: string }; type: FavoriteTarget['type']; controls: Favorites }) {
  const key = `hockey/nhl:${type}:${item.id}`;
  const saved = controls.favorites.some(favorite => favorite.key === key);
  return <button type="button" className="nba-favorite" aria-pressed={saved} aria-label={`${saved ? 'Unfavorite' : 'Favorite'} ${item.name}`}
    onClick={() => controls.onToggleFavorite({ ...item, key, type, shortName: item.name, feedPath: 'hockey/nhl' })}><Star size={16} fill={saved ? 'currentColor' : 'none'} aria-hidden="true" /></button>;
}

function finalLoser(game: Game, team: Team) {
  return game.status === 'Final' && team.score !== '' && game.sides.some(opponent => opponent.id !== team.id && opponent.score !== '' && Number(team.score) < Number(opponent.score));
}

function Scorebug({ game, score, status, controls }: { game: Game; score: string; status: string; controls?: Favorites }) {
  const side = (team: Team, home: boolean) => <div className={`matchup-side matchup-${home ? 'home' : 'away'}`}>
    {!home && <TeamAbbrMark large abbr={team.abbr} color={team.color} name={team.name} />}
    <div className="matchup-identity"><strong>{team.name}</strong><small>{home ? 'Home' : 'Away'}</small></div>
    {home && <TeamAbbrMark large abbr={team.abbr} color={team.color} name={team.name} />}
    {controls && <NHLFavorite item={team} type="team" controls={controls} />}
  </div>;
  const projected = status === 'Projected score';
  return <div className={`nba-matchup matchup-scoreboard${projected ? ' wire-simulation-scoreboard' : ''}`} style={projected ? {
    '--simulation-away-color': teamMarkColor(game.sides[0].color, '#3b82f6'),
    '--simulation-home-color': teamMarkColor(game.sides[1].color, '#ef4444'),
  } as CSSProperties : undefined}>{side(game.sides[0], false)}<div className="nba-score matchup-score" aria-live="polite"><b>{status === 'Final' && score !== 'vs' ? <><span className={finalLoser(game, game.sides[0]) ? 'is-loser' : undefined}>{game.sides[0].score}</span>{' – '}<span className={finalLoser(game, game.sides[1]) ? 'is-loser' : undefined}>{game.sides[1].score}</span></> : score}</b><small className={projected ? 'wire-simulation-score-label' : game.live || status === 'Final' ? 'nhl-live-clock' : undefined}>{status}</small></div>{side(game.sides[1], true)}</div>;
}

function TeamTabs({ game, side, select }: { game: Game; side: number; select: (side: number) => void }) {
  return <div className="nba-segments nba-team-toggle" role="group" aria-label="Box score team">
    {game.sides.map((team, index) => <button key={team.id} type="button" style={{ '--team-bar-color': team.color ? `#${team.color.replace(/^#/, '')}` : '#4a6385' } as CSSProperties} aria-pressed={side === index} onClick={() => select(index)}>
      <TeamAbbrMark abbr={team.abbr} color={team.color} name={team.name} />{team.name}
    </button>)}
  </div>;
}

function NHLGameDetails({ game, date, userId, controls }: { game: Game; date: string; userId: string; controls: Favorites }) {
  const [side, setSide] = useState(0);
  const cacheKey = `nhl-preview-box:${userId}`;
  const gameKey = `${game.id}:${game.date}`;
  const [details, setDetails] = useState<Details | undefined>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(cacheKey) ?? 'null');
      if (saved?.gameKey === gameKey && Array.isArray(saved.details?.sides) && Array.isArray(saved.details?.goals)) return saved.details;
    } catch { return undefined; }
  });
  const [error, setError] = useState(false);
  useEffect(() => {
    const client = supabase;
    if (!client || (!game.live && game.status !== 'Final')) return;
    let active = true, busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const { data, error } = await client.functions.invoke<{ details: Details }>('nhl-preview', { body: { date, eventId: game.id, action: 'details' } });
        if (error || !data?.details) throw new Error('Details unavailable');
        if (active) {
          setDetails(data.details); setError(false);
          if (data.details.sides.every(side => side.length) && data.details.sides.length === 2) {
            try { localStorage.setItem(cacheKey, JSON.stringify({ gameKey, details: data.details })); } catch { return; }
          }
        }
      } catch { if (active) setError(true); }
      finally { busy = false; }
    };
    void load();
    const timer = game.live ? window.setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine) void load(); }, 5000) : undefined;
    return () => { active = false; window.clearInterval(timer); };
  }, [cacheKey, date, game.id, gameKey, game.live, game.status === 'Final']);
  if (!game.live && game.status !== 'Final') return <p role="status">The box score and scoring plays appear after puck drop.</p>;
  return <section aria-label="NHL game details">
    {error && <p role="alert">Could not refresh the box score.</p>}
    {!details && !error && <p role="status">Loading box score...</p>}
    {details && <>
      <section className="nhl-goals" aria-label="Scoring plays">
        <h3>Goals</h3>
        {!details.goals.length && <p>No scoring plays yet.</p>}
        {[...new Set(details.goals.map(goal => goal.period))].map(period => {
          const goals = details.goals.filter(goal => goal.period === period);
          const title = /^P\d+$/.test(period) ? `${ordinalLabel(Number(period.slice(1)))} Period` : period === 'SO' ? 'Shootout' : period === 'OT' ? 'Overtime' : period;
          return <section className="nhl-goal-period" key={period} aria-label={title}>
            <h4>{title}</h4>
            <ol>{goals.map(goal => <li key={goal.id}>
              <div className="nhl-goal-head"><div><strong>{goal.scorer}</strong><small>{goal.shootout ? 'Shootout goal' : goal.seasonGoals ? `${ordinalLabel(goal.seasonGoals)} Goal` : 'Goal'}</small></div>
                <div className="nhl-goal-score" aria-label="Score after play">{game.sides.map((team, index) => <div key={team.id}>
                  <TeamAbbrMark abbr={team.abbr} color={team.color} name={team.name} />
                  <span className={goal.team === team.abbr ? 'is-scoring-team' : undefined}>{(index === 0 ? goal.away : goal.home) ?? '–'}</span>
                </div>)}</div>
              </div>
              <div className="nhl-goal-foot"><span>{goal.shootout ? 'No player point awarded' : `${goal.strength === 'pp' ? 'Power play goal · ' : goal.strength === 'sh' ? 'Shorthanded goal · ' : ''}${goal.assists.length ? `Assisted by ${goal.assists.join(' and ')}` : 'Unassisted'}`}</span><time>{goal.time}</time></div>
            </li>)}</ol>
          </section>;
        })}
      </section>
      <h3>Player Box Score</h3>
      <TeamTabs game={game} side={side} select={setSide} />
      {details.sides.map((players, index) => index === side && <div key={game.sides[index].id} className="nba-box-scroll">
        <h4>{game.sides[index].name}</h4>
        {players.length ? <div className="nba-table-scroll" role="region" aria-label={`${game.sides[index].name} box score`} tabIndex={0}><table className="nba-table nhl-player-table"><thead><tr><th>Player</th><th>G</th><th>A</th><th>PTS</th><th>SOG</th><th>TOI</th></tr></thead>
          <tbody>{[...players].sort(byScoring).map(player => <tr key={player.id}><th scope="row">{player.name} <NHLFavorite item={player} type="player" controls={controls} /></th><td>{player.goals}</td><td>{player.assists}</td><td>{player.points}</td><td>{player.shots}</td><td>{player.ice}</td></tr>)}</tbody>
        </table></div> : <p>No skater stats available yet.</p>}
      </div>)}
    </>}
  </section>;
}

export function useNHLPreview(userId?: string) {
  const [verified, setVerified] = useState<{ id: string; allowed: boolean }>();
  useEffect(() => {
    if (!userId || !supabase) return;
    let active = true;
    void Promise.resolve(supabase.from('livewire_roles').select('role').eq('user_id', userId).maybeSingle())
      .then(({ data, error }) => {
        if (!active) return;
        const allowed = !error && (data?.role === 'owner' || data?.role === 'admin');
        setVerified({ id: userId, allowed });
        try {
          if (allowed) localStorage.setItem('nhl-preview-staff', userId);
          else localStorage.removeItem('nhl-preview-staff');
        } catch { /* Storage is optional. */ }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [userId]);
  if (!userId) return false;
  if (verified?.id === userId) return verified.allowed;
  try { return localStorage.getItem('nhl-preview-staff') === userId; }
  catch { return false; }
}

export function NHLDateControls({ date, onChange }: { date: string; onChange: (date: string) => void }) {
  return <><div className="nba-date-navigation" role="group" aria-label="NHL date navigation">
    <label className="league-date-label" htmlFor="nhl-date">NHL date (Eastern)</label>
    <button type="button" className="nba-date-arrow" aria-label="Previous NHL day" title="Previous day" onClick={() => onChange(shiftNBACalendarDate(date, -1))}><ChevronLeft size={16} aria-hidden="true" /></button>
    <input id="nhl-date" type="date" aria-label="NHL date (Eastern)" value={date} onChange={event => { if (event.target.value) onChange(event.target.value); }} />
    <button type="button" className="nba-date-arrow" aria-label="Next NHL day" title="Next day" onClick={() => onChange(shiftNBACalendarDate(date, 1))}><ChevronRight size={16} aria-hidden="true" /></button>
  </div><button type="button" onClick={() => onChange(nbaCalendarDate())}>Today</button></>;
}

export default function NHLExperience({ userId, date, ...controls }: { userId: string; date: string } & Favorites) {
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [mode, setMode] = useState<'matchups' | 'simulation' | 'results'>('matchups');
  const [selected, setSelected] = useState<string>();
  const [forecasts, setForecasts] = useState<Record<string, Projection>>({});
  const [capture] = useState(() => (id: string, value: Projection) => setForecasts(current => ({ ...current, [id]: value })));
  const selectedGame = games?.find(game => game.id === selected);
  const picks = (games ?? []).flatMap(game => {
    const forecast = forecasts[game.id] ?? savedForecast(userId, game);
    if (!forecast || !Number.isFinite(forecast.homeWinProbability)) return [];
    const home = forecast.homeWinProbability >= 0.5;
    const confidence = home ? forecast.homeWinProbability : 1 - forecast.homeWinProbability;
    return [{ game, forecast, team: game.sides[home ? 1 : 0], confidence }];
  }).sort((first, second) => second.confidence - first.confidence || first.game.id.localeCompare(second.game.id)).slice(0, 3);
  const visibleGames = games?.filter(game => mode === 'matchups' || (mode === 'results' ? game.status === 'Final' : game.pregame || savedForecast(userId, game)));
  const rankedSkaters = (games ?? []).flatMap(game => {
    const forecast = forecasts[game.id] ?? savedForecast(userId, game);
    return (forecast?.players ?? []).flatMap(player => {
      const team = game.sides.find(side => side.id === player.teamId);
      const opponent = game.sides.find(side => side.id !== player.teamId);
      return team && opponent && Number.isFinite(player.points) && player.points > 0
        ? [{ ...player, team: team.abbr, opponent: opponent.abbr }] : [];
    });
  }).sort((first, second) => second.points - first.points || second.games - first.games || first.name.localeCompare(second.name) || first.id.localeCompare(second.id));
  const leaders = rankedSkaters.filter((player, index) => rankedSkaters.findIndex(entry => entry.id === player.id) === index).slice(0, 3);
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true, busy = false, live = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const result = await client.functions.invoke<{ games: Game[] }>('nhl-preview', { body: { date } });
        if (result.error || !result.data) throw new Error('NHL scores unavailable');
        if (active) { live = result.data.games.some(game => game.live); setGames(result.data.games); setError(false); }
      } catch { if (active) setError(true); }
      finally { busy = false; }
    };
    setGames(null); setSelected(undefined); setError(false); void load();
    let ticks = 0;
    const timer = window.setInterval(() => {
      ticks++;
      if (document.visibilityState === 'visible' && navigator.onLine && (live || ticks % 6 === 0)) void load();
    }, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [date, retry]);
  return <section className="nba-experience nba-wire" aria-label="NHL Wire">
    {!selectedGame && <WirePicksDropdown>
      <aside className="gai-panel wire-top-picks" aria-label="NHL GamewAIre picks">
        {picks.length ? picks.map((pick, index) => <details className="wire-game-pick wire-auto-pick" key={pick.game.id}>
          <summary><span className="wire-auto-rank">#{index + 1}</span><b>{pick.team.name}</b><small>{pick.game.sides.map(team => team.abbr).join(' at ')} / {(pick.confidence * 100).toFixed(1)}% simulated win share</small></summary>
          <div><p>Simulated score: {pick.game.sides[0].abbr} {pick.forecast.awayScore}, {pick.game.sides[1].abbr} {pick.forecast.homeScore}.</p></div>
        </details>) : <p className="gai-note">No NHL matchup picks are available for this slate yet.</p>}
      </aside>
    </WirePicksDropdown>}
    <section className="wire-pregame-mode" aria-label="NHL pregame display"><div role="group" aria-label="NHL Wire views">
      {([{ key: 'matchups', label: 'Matchups' }, { key: 'simulation', label: 'GamewAIre simulations' }, { key: 'results', label: 'Simulation Results' }] as const).map(item =>
        <button key={item.key} type="button" aria-pressed={mode === item.key} className={item.key === 'simulation' ? 'wire-simulation-toggle' : undefined} onClick={() => { setMode(item.key); setSelected(undefined); }}>{item.label}</button>)}
    </div><button className="wire-view-refresh" type="button" onClick={() => setRetry(value => value + 1)}>Refresh</button></section>
    {!selectedGame && mode !== 'results' && !!games?.length && <details className="nba-simulation-leaders" aria-label="Daily top three projected NHL point getters">
      <summary className="nba-simulation-leaders-toggle">
        <span><span className="eyebrow">THE DAILY TRIPLE</span><strong>Daily projected NHL points leaders</strong></span>
        <i className="nba-simulation-leaders-chevron" aria-hidden="true" />
      </summary>
      <div className="nba-simulation-leaders-content">
        <p className="nba-note">{date} / Goals + assists. Ties favor projections backed by more games.</p>
        <div className="nba-simulation-leader-grid">{leaders.map((player, index) => <article key={player.id}>
          <span className="eyebrow">#{index + 1} / {player.team} vs {player.opponent}</span><h4>{player.name}</h4>
          <strong>{player.points} <small>projected points</small></strong>
          <p>{player.goals} G / {player.assists} A</p><small>Confidence sample: {player.games} games</small>
        </article>)}</div>
        {!leaders.length && <p role="status">No NHL player projections are available for this slate yet.</p>}
      </div>
    </details>}
    {mode !== 'results' && games?.filter(game => game.pregame || (mode === 'simulation' && savedForecast(userId, game))).map((game, index) => <NHLProjection key={game.id} game={game} date={date} userId={userId} delay={index * 1500} onResult={capture} />)}
    {selectedGame && <><div className="nba-detail-navigation"><button type="button" onClick={() => setSelected(undefined)}><ChevronLeft size={16} aria-hidden="true" />Back to {mode === 'simulation' ? 'simulations' : 'games'}</button></div>
      {mode === 'simulation' ? <NHLProjection key={selectedGame.id} game={selectedGame} date={date} userId={userId} delay={0} controls={controls} /> : <>
        <Scorebug game={selectedGame} score={selectedGame.sides.every(team => team.score !== '') ? selectedGame.sides.map(team => team.score).join(' – ') : 'vs'} status={selectedGame.status} controls={controls} />
        <NHLGameDetails key={`${userId}:${selectedGame.id}:${selectedGame.date}`} game={selectedGame} date={date} userId={userId} controls={controls} />
      </>}
    </>}
    {error && <p role="alert" className="feed-warning">Could not refresh NHL scores.</p>}
    {!games && !error && <p role="status">Loading NHL scores...</p>}
    {games?.length === 0 && <p role="status" className="nba-empty-day">No NHL games on this Eastern date.</p>}
    {!!games?.length && !visibleGames?.length && <p role="status">{mode === 'results' ? 'No final scores for this date.' : 'No pregame simulations for this date.'}</p>}
    {!selectedGame && !!visibleGames?.length && <div className="wire-board"><ol className="wire-board-list">{visibleGames.map(game => <li key={game.id} className="notification-game-card">
      <div className="wire-board-card nba-board-card"><div className="nba-board-alerts"><NotificationBell /></div><span className={`wire-board-status${game.live || game.status === 'Final' ? ' nhl-live-clock' : ''}`}>{game.pregame ? <time className="nhl-card-date" dateTime={game.date}><span>{matchupDate.format(new Date(game.date))} · </span>{game.status}</time> : game.status}</span>
        <span className="wire-board-teams">{game.sides.map((team, index) => <span className={`wire-board-team${mode !== 'simulation' && finalLoser(game, team) ? ' is-loser' : ''}`} key={team.id}>
          <TeamAbbrMark className="wire-board-mark" abbr={team.abbr} color={team.color} name={team.name} />
          <span className="wire-board-team-name"><b><span className="wire-board-team-label">{team.name}</span>{mode !== 'results' && picks.some(pick => pick.game.id === game.id && pick.team.id === team.id) && <span className="wire-team-pick-note">GamewAIre Pick</span>}</b></span><strong className="wire-board-score">{mode === 'simulation' ? forecasts[game.id]?.[index === 0 ? 'awayScore' : 'homeScore'] ?? '–' : team.score}</strong>
        </span>)}</span>
        <span className="wire-board-footer"><button type="button" className="wire-board-open nba-board-open"
          aria-label={`Open ${game.sides[0].abbr} at ${game.sides[1].abbr} ${mode === 'simulation' ? 'simulation' : 'box score'}`}
          onClick={() => { setSelected(game.id); window.scrollTo({ top: 0 }); }}>{mode === 'simulation' ? 'Simulation' : 'Box score'}<ChevronRight size={14} aria-hidden="true" /></button></span>
      </div>
      {mode === 'results' && <NHLResult game={game} userId={userId} />}
      {mode !== 'results' && picks.map((pick, index) => pick.game.id === game.id && <details className="wire-game-pick" key={pick.team.id}>
        <summary><span className="wire-team-pick-note">GamewAIre Pick</span> #{index + 1} breakdown<b>{pick.team.name}</b></summary>
        <div><p>{pick.team.name} won {Math.round(pick.confidence * 100)}% of {pick.forecast.runs.toLocaleString()} simulated games.</p>
          <p>Projected score: {game.sides[0].abbr} {pick.forecast.awayScore}–{pick.forecast.homeScore} {game.sides[1].abbr}. Overtime: {Math.round(pick.forecast.overtimeProbability * 100)}%.</p>
          <p>History: {pick.forecast.history.away} away-team games and {pick.forecast.history.home} home-team games, weighted for recency, opponent, venue and back-to-backs.</p></div>
      </details>)}
    </li>)}</ol></div>}
  </section>;
}

function NHLResult({ game, userId }: { game: Game; userId: string }) {
  const forecast = savedForecast(userId, game);
  if (!forecast) return <p>No pregame forecast saved on this browser.</p>;
  const [away, home] = game.sides;
  return <p>Projected: {away.abbr} {forecast.awayScore}–{forecast.homeScore} {home.abbr} · Final: {away.abbr} {away.score}–{home.score} {home.abbr}</p>;
}