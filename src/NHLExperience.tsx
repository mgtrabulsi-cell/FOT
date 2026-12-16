import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import TeamAbbrMark from './TeamAbbrMark';
import { nbaCalendarDate, shiftNBACalendarDate } from './services/sportsData';
import { supabase } from './services/supabaseClient';

type Team = { id: string; name: string; abbr: string; score: string; color?: string };
type Game = { id: string; date: string; status: string; live: boolean; pregame: boolean; sides: Team[] };
type Details = {
  sides: { id: string; name: string; goals: number; assists: number; points: number; shots: number; ice: string }[][];
  goals: { id: string; period: string; shootout: boolean; time: string; team: string; scorer: string; assists: string[]; away?: number; home?: number }[];
};
type Projection = {
  runs: number; awayScore: number; homeScore: number; overtimeProbability: number; homeWinProbability: number;
  history: { away: number; home: number };
  players: { id: string; teamId: string; name: string; games: number; goals: number; points: number }[];
};

const forecastKey = (userId: string, game: Game) => `nhl-preview:${userId}:${game.id}:${game.date}`;
function savedForecast(userId: string, game: Game): Projection | null {
  try { return JSON.parse(localStorage.getItem(forecastKey(userId, game)) ?? 'null'); }
  catch { return null; }
}

function NHLProjection({ game, date, userId, delay }: { game: Game; date: string; userId: string; delay: number }) {
  const [result, setResult] = useState<Projection | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const saved = savedForecast(userId, game);
    if (saved) { setResult(saved); return; }
    const timer = window.setTimeout(() => { void supabase?.functions.invoke<{ projection: Projection | null }>('nhl-preview', { body: { date, eventId: game.id } })
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data) setFailed(true);
        else {
          setResult(data.projection);
          if (data.projection && Date.now() < Date.parse(game.date) - 30 * 60000) {
            try { localStorage.setItem(forecastKey(userId, game), JSON.stringify(data.projection)); } catch { /* Storage is optional. */ }
          }
        }
      }).catch(() => { if (active) setFailed(true); });
    }, delay);
    return () => { active = false; window.clearTimeout(timer); };
  }, [date, game.id, game.date, delay, userId]);
  if (failed) return <p role="alert">Could not load this NHL projection.</p>;
  if (result === undefined) return <p role="status">Running GamewAIre...</p>;
  if (!result) return <p role="status">Projection unavailable: insufficient history or within 30 minutes of puck drop.</p>;
  const [away, home] = game.sides;
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  return <section className="nba-experience" aria-label={`${away.abbr} at ${home.abbr} projections`}>
    <h3>{away.abbr} {result.awayScore} · {result.homeScore} {home.abbr}</h3>
    <p>{home.abbr} win {percent(result.homeWinProbability)} · Overtime {percent(result.overtimeProbability)} · {result.runs.toLocaleString()} simulations</p>
    <p>Team history: {away.abbr} {result.history.away} games · {home.abbr} {result.history.home} games</p>
    {(['goals', 'points'] as const).map(metric => <section key={metric}>
      <h4>{metric === 'goals' ? 'Goal scorers' : 'Point getters'}</h4>
      {result.players.length ? <table><thead><tr><th>Skater</th><th>Team</th><th>Expected {metric}</th><th>Games sampled</th></tr></thead>
        <tbody>{[...result.players].sort((first, second) => second[metric] - first[metric]).slice(0, 10).map(player => <tr key={player.id}>
          <td>{player.name}</td><td>{player.teamId === home.id ? home.abbr : away.abbr}</td><td>{player[metric].toFixed(2)}</td><td>{player.games}</td>
        </tr>)}</tbody></table> : <p>Not enough verified skater appearances.</p>}
    </section>)}
  </section>;
}

function NHLGameDetails({ game, date }: { game: Game; date: string }) {
  const [details, setDetails] = useState<Details>();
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
        if (active) { setDetails(data.details); setError(false); }
      } catch { if (active) setError(true); }
      finally { busy = false; }
    };
    void load();
    const timer = game.live ? window.setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine) void load(); }, 5000) : undefined;
    return () => { active = false; window.clearInterval(timer); };
  }, [date, game.id, game.live, game.status === 'Final']);
  if (!game.live && game.status !== 'Final') return <p role="status">The box score and scoring plays appear after puck drop.</p>;
  return <section aria-label="NHL game details">
    {error && <p role="alert">Could not refresh the box score.</p>}
    {!details && !error && <p role="status">Loading box score...</p>}
    {details && <>
      <h3>Scoring Plays</h3>
      {details.goals.length ? <ol>{details.goals.map(goal => <li key={`${goal.period}:${goal.id}`}>
        <strong>{goal.period} {goal.time} · {goal.team} · {goal.scorer}</strong>
        {goal.shootout ? <span> · Shootout (no player point)</span> : <span> · Goal (+1 point){goal.assists.length ? ` · Assists: ${goal.assists.join(', ')} (+1 point each)` : ' · Unassisted'}</span>}
        {typeof goal.away === 'number' && typeof goal.home === 'number' && <span> · {game.sides[0].abbr} {goal.away}–{goal.home} {game.sides[1].abbr}</span>}
      </li>)}</ol> : <p>No scoring plays yet.</p>}
      <h3>Player Box Score</h3>
      {details.sides.map((players, index) => <div key={game.sides[index].id} className="nba-box-scroll">
        <h4>{game.sides[index].name}</h4>
        {players.length ? <table><thead><tr><th>Skater</th><th>G</th><th>A</th><th>PTS</th><th>SOG</th><th>TOI</th></tr></thead>
          <tbody>{players.map(player => <tr key={player.id}><td>{player.name}</td><td>{player.goals}</td><td>{player.assists}</td><td>{player.points}</td><td>{player.shots}</td><td>{player.ice}</td></tr>)}</tbody>
        </table> : <p>No skater stats available yet.</p>}
      </div>)}
    </>}
  </section>;
}

export function useNHLPreview(userId?: string) {
  const [ownerId, setOwnerId] = useState<string>();
  useEffect(() => {
    setOwnerId(undefined);
    if (!userId || !supabase) return;
    let active = true;
    void Promise.resolve(supabase.from('livewire_roles').select('role').eq('user_id', userId).maybeSingle())
      .then(({ data, error }) => { if (active && !error && data?.role === 'owner') setOwnerId(userId); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [userId]);
  return !!userId && ownerId === userId;
}

export default function NHLExperience({ userId }: { userId: string }) {
  const [date, setDate] = useState(nbaCalendarDate);
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [mode, setMode] = useState<'matchups' | 'simulation' | 'results'>('matchups');
  const [selected, setSelected] = useState<string>();
  const visibleGames = games?.filter(game => mode === 'matchups' || (mode === 'results' ? game.status === 'Final' : game.pregame || savedForecast(userId, game)));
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
    <header className="nba-heading"><div><span className="eyebrow">NHL</span><h2>The Wire</h2></div><button type="button" onClick={() => setRetry(value => value + 1)}>Refresh</button></header>
    <div className="league-banner"><div className="nba-date-navigation" role="group" aria-label="NHL date navigation">
      <button type="button" className="nba-date-arrow" aria-label="Previous NHL day" onClick={() => setDate(value => shiftNBACalendarDate(value, -1))}><ChevronLeft size={16} /></button>
      <input type="date" aria-label="NHL date (Eastern)" value={date} onChange={event => { if (event.target.value) setDate(event.target.value); }} />
      <button type="button" className="nba-date-arrow" aria-label="Next NHL day" onClick={() => setDate(value => shiftNBACalendarDate(value, 1))}><ChevronRight size={16} /></button>
    </div><button type="button" onClick={() => setDate(nbaCalendarDate())}>Today</button></div>
    <div className="nba-segments" role="group" aria-label="NHL Wire views">
      {([{ key: 'matchups', label: 'Matchups' }, { key: 'simulation', label: 'GamewAIre simulations' }, { key: 'results', label: 'Simulation Results' }] as const).map(item =>
        <button key={item.key} type="button" aria-pressed={mode === item.key} onClick={() => { setMode(item.key); setSelected(undefined); }}>{item.label}</button>)}
    </div>
    {error && <p role="alert" className="feed-warning">Could not refresh NHL scores.</p>}
    {!games && !error && <p role="status">Loading NHL scores...</p>}
    {games?.length === 0 && <p role="status" className="nba-empty-day">No NHL games on this Eastern date.</p>}
    {!!games?.length && !visibleGames?.length && <p role="status">{mode === 'results' ? 'No final scores for this date.' : 'No pregame simulations for this date.'}</p>}
    {!!visibleGames?.length && <div className="wire-board"><ol className="wire-board-list">{visibleGames.map((game, index) => <li key={game.id} className="notification-game-card">
      <div className="wire-board-card nba-board-card"><span className="wire-board-status">{game.status}</span>
        <span className="wire-board-teams">{game.sides.map(team => <span className="wire-board-team" key={team.id}>
          <TeamAbbrMark className="wire-board-mark" abbr={team.abbr} color={team.color} name={team.name} />
          <span className="wire-board-team-name"><b className="wire-board-team-label">{team.name}</b></span>{mode !== 'simulation' && <strong className="wire-board-score">{team.score}</strong>}
        </span>)}</span>
        {mode !== 'simulation' && <span className="wire-board-footer"><button type="button" className="wire-board-open nba-board-open" aria-expanded={selected === game.id}
          aria-label={`${selected === game.id ? 'Close' : 'Open'} ${game.sides[0].abbr} at ${game.sides[1].abbr} box score`}
          onClick={() => setSelected(value => value === game.id ? undefined : game.id)}>{selected === game.id ? 'Close' : 'Box score'}<ChevronRight size={14} aria-hidden="true" /></button></span>}
      </div>
      {mode === 'simulation' && <NHLProjection game={game} date={date} userId={userId} delay={index * 1500} />}
      {mode === 'results' && <NHLResult game={game} userId={userId} />}
      {selected === game.id && <NHLGameDetails game={game} date={date} />}
    </li>)}</ol></div>}
  </section>;
}

function NHLResult({ game, userId }: { game: Game; userId: string }) {
  const forecast = savedForecast(userId, game);
  if (!forecast) return <p>No pregame forecast saved on this browser.</p>;
  const [away, home] = game.sides;
  return <p>Projected: {away.abbr} {forecast.awayScore}–{forecast.homeScore} {home.abbr} · Final: {away.abbr} {away.score}–{home.score} {home.abbr}</p>;
}