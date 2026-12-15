import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import TeamAbbrMark from './TeamAbbrMark';
import { nbaCalendarDate, shiftNBACalendarDate } from './services/sportsData';
import { supabase } from './services/supabaseClient';

type Team = { id: string; name: string; abbr: string; score: string };
type Game = { id: string; date: string; status: string; live: boolean; pregame: boolean; sides: Team[] };
type Projection = {
  runs: number; awayScore: number; homeScore: number; overtimeProbability: number; homeWinProbability: number;
  history: { away: number; home: number };
  players: { id: string; teamId: string; name: string; games: number; goals: number; points: number }[];
};

function NHLProjection({ game, date }: { game: Game; date: string }) {
  const [result, setResult] = useState<Projection | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void supabase?.functions.invoke<{ projection: Projection | null }>('nhl-preview', { body: { date, eventId: game.id } })
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data) setFailed(true);
        else setResult(data.projection);
      }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [date, game.id]);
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

export default function NHLExperience() {
  const [date, setDate] = useState(nbaCalendarDate);
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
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
    setGames(null); setError(false); void load();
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
    {error && <p role="alert" className="feed-warning">Could not refresh NHL scores.</p>}
    {!games && !error && <p role="status">Loading NHL scores...</p>}
    {games?.length === 0 && <p role="status" className="nba-empty-day">No NHL games on this Eastern date.</p>}
    {!!games?.length && <div className="wire-board"><ol className="wire-board-list">{games.map(game => <li key={game.id} className="notification-game-card">
      <div className="wire-board-card nba-board-card"><span className="wire-board-status">{game.status}</span>
        <span className="wire-board-teams">{game.sides.map(team => <span className="wire-board-team" key={team.id}>
          <TeamAbbrMark className="wire-board-mark" abbr={team.abbr} name={team.name} />
          <span className="wire-board-team-name"><b className="wire-board-team-label">{team.name}</b></span><strong className="wire-board-score">{team.score}</strong>
        </span>)}</span>
      </div>
      {game.pregame && <details><summary>GamewAIre</summary><ProjectionOnOpen game={game} date={date} /></details>}
    </li>)}</ol></div>}
  </section>;
}

function ProjectionOnOpen({ game, date }: { game: Game; date: string }) {
  const [open, setOpen] = useState(false);
  return <div>{open ? <NHLProjection game={game} date={date} /> : <button type="button" onClick={() => setOpen(true)}>Run projection</button>}</div>;
}