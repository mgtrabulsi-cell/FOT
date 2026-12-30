import { projectedNBAScore } from '../supabase/functions/_shared/nbaSimulation';
import { GuestMatchupSignup } from './LockedGameSimulation';
import { readGuestSimulationClaim } from './services/guestSimulation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PregameInjuries from './PregameInjuries';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { ArrowRight, ChevronLeft, Dribbble, Star, X } from 'lucide-react';
import TeamAbbrMark, { teamMarkColor } from './TeamAbbrMark';
import StatHubHeader from './StatHubHeader';
import DraggableTabs from './DraggableTabs';
import type { FavoriteTarget, Game, Team } from './services/sportsData';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';
import { gameSnapshotKey, readRenderSnapshot, nbaResourceSnapshots, readNBADirectorySnapshot, readNBAComparisonSnapshot, subscribeRenderSnapshots, readLastNBAStatHub, saveLastNBAStatHub } from './services/renderSnapshots';
import { saveNBASummary } from './services/nbaPreload';
import { nbaPreviousGame } from './services/nbaBackToBack';
import { nbaLiveScore } from './services/nbaLiveScore';
import NBAGameSimulation, { NBADailyPerformers, NBASimulationResults } from './NBAGameSimulation';
import NBAFirstBasket from './NBAFirstBasket';
import { useBoardSimulations } from './useNFLBoardSimulations';
import { loadNBASimulation, readCachedNBASimulation, readSavedNBASimulation } from './services/nbaSimulation';
import type { NBAGameSimulation as NBAGameSimulationData } from '../supabase/functions/_shared/nbaSimulation';
import { gameClockLabel, nbaCalendarDate } from './services/sportsData';
import {
  fetchNBALeague, fetchNBAPlayerProfile, fetchNBAPointsPerGame, fetchNBARoster, fetchNBASummary, fetchNBATeamSeason,
  nbaPlayerFavorite, nbaStatOptions, nbaTeamFavorite,
} from './services/nbaData';
import type { NBABoxTeam, NBAPlay, NBAPlayer, NBAPlayerStatKey, NBAStats, NBATeamStat } from './services/nbaData';
import { nbaStatValue } from './services/nbaStats';
import { playerInitials } from './services/playerInitials';
import './nba.css';

import type { WireTeamPicks } from './services/wireTeamPicks';
type Props = {
  teamPicks?: WireTeamPicks;
  mode: 'wire' | 'stats';
  games: Game[];
  previousGames?: Game[];
  status: 'loading' | 'ready' | 'error';
  query: string;
  favorites: FavoriteTarget[];
  onToggleFavorite: (favorite: FavoriteTarget) => void;
  onRetry: () => void;
  onOpenStatHub?: (gameId: string) => void;
  onOpenTeamLog?: (team: Team, season: number) => void;
  initialGameId?: string | null;
  openGameId?: string | null;
  onSelectGame?: (id: string) => void;
  onBackToGames?: () => void;
  onDetailOpenChange?: (open: boolean) => void;
  backLabel?: string;
  heading?: string;
};
type Resource<T> = { key: string; data: T | null; loading: boolean; error: string };
const summarySnapshots = {
  read: (key: string) => readRenderSnapshot('nbaSummary', key),
  save: saveNBASummary,
  subscribe: (key: string, listener: () => void) => subscribeRenderSnapshots(listener, { kind: 'nbaSummary', key }),
};
const rosterSnapshots = nbaResourceSnapshots('nbaRoster');
const seasonSnapshots = nbaResourceSnapshots('nbaTeamSeason');
const profileSnapshots = nbaResourceSnapshots('nbaProfile');
const leagueSnapshots = nbaResourceSnapshots('nbaLeague');
const directorySnapshots = nbaResourceSnapshots('nbaDirectory');
const comparisonSnapshots = nbaResourceSnapshots('nbaComparison');
const scoringSnapshots = nbaResourceSnapshots('nbaScoring');

function useNBAResource<T>(key: string, load: ((signal: AbortSignal) => Promise<T>) | null, poll = 0, snapshots?: { read: (key: string) => T | null; save: (key: string, data: T, previous?: T | null) => void; subscribe?: (key: string, listener: () => void) => () => void }) {
  const saved = useMemo(() => snapshots?.read(key) ?? null, [key, snapshots, load]);
  const [state, setState] = useState<Resource<T>>(() => ({ key, data: saved, loading: !!load, error: '' }));
  const current = useRef(state);
  current.current = state;
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision((value) => value + 1), []);
  useEffect(() => {
    if (!load && !snapshots) return;
    let disposed = false;
    let request: AbortController | undefined;
    const onSnapshot = () => {
      const data = snapshots?.read(key);
      if (!disposed && data !== null && data !== undefined) {
        setState((previous) => ({ key, data, loading: previous.key === key ? previous.loading : !!load,
          error: previous.key === key ? previous.error : '' }));
      }
    };
    const unsubscribeSnapshots = snapshots?.subscribe ? snapshots.subscribe(key, onSnapshot) : subscribeRenderSnapshots(onSnapshot);
    const refresh = () => {
      if (!load) return;
      if (!navigator.onLine) {
        setState(previous => ({ key, data: previous.key === key ? previous.data ?? saved : saved, loading: false,
          error: previous.key === key && previous.data || saved ? '' : 'Reconnect to download these stats for the first time.' }));
        return;
      }
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setState((previous) => ({ key, data: previous.key === key ? previous.data ?? saved : saved, loading: true, error: '' }));
      void load(controller.signal).then((data) => {
        if (!disposed && !controller.signal.aborted) {
          try { snapshots?.save(key, data, current.current.key === key ? current.current.data : saved); }
          catch (error) {
            console.error('Could not update NBA display snapshot', error);
            setState((previous) => ({ key, data: previous.key === key ? previous.data ?? saved : saved, loading: false,
              error: error instanceof Error ? error.message : 'Could not update saved NBA statistics.' }));
            return;
          }
          setState({ key, data, loading: false, error: '' });
        }
      }, (error: unknown) => {
        if (!disposed && !controller.signal.aborted) setState((previous) => ({
          key, data: previous.key === key ? previous.data ?? saved : saved, loading: false,
          error: error instanceof Error ? error.message : 'Unable to load NBA data.',
        }));
      });
    };
    refresh();
    const timer = load && poll ? window.setInterval(() => { if (document.visibilityState !== 'hidden' && navigator.onLine) refresh(); }, poll) : undefined;
    const unsubscribe = subscribeForegroundRefresh(refresh);
    return () => { disposed = true; request?.abort(); if (timer !== undefined) window.clearInterval(timer); unsubscribe(); unsubscribeSnapshots(); };
  }, [key, load, poll, revision, saved, snapshots]);
  return { ...(state.key === key ? { ...state, data: state.data ?? saved } : { key, data: saved, loading: !!load, error: '' }), retry };
}

function useDragScroll() {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; scroll: number; moved: boolean } | null>(null);
  return {
    ref,
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== 'mouse' || event.button !== 0 || !ref.current) return;
      drag.current = { x: event.clientX, scroll: ref.current.scrollLeft, moved: false };
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!drag.current || !ref.current || !(event.buttons & 1)) return;
      const delta = event.clientX - drag.current.x;
      if (Math.abs(delta) > 6) drag.current.moved = true;
      if (drag.current.moved) { event.preventDefault(); ref.current.scrollLeft = drag.current.scroll - delta; }
    },
    onPointerLeave: () => { drag.current = null; },
    onClickCapture: (event: React.MouseEvent<HTMLDivElement>) => {
      if (drag.current?.moved) { event.preventDefault(); event.stopPropagation(); }
      drag.current = null;
    },
  };
}

function format(value: number | undefined) { return value === undefined ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: 1 }); }
function gameDate(date: string, time = false) {
  const value = new Date(date);
  return Number.isFinite(value.getTime()) ? value.toLocaleString('en-US', time ? { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' }) : 'Date unavailable';
}
function FavoriteButton({ target, favorites, toggle }: { target: FavoriteTarget; favorites: FavoriteTarget[]; toggle: Props['onToggleFavorite'] }) {
  const saved = favorites.some((favorite) => favorite.key === target.key);
  return <button type="button" className={`nba-favorite${saved ? ' is-favorite' : ''}`} aria-label={`${saved ? 'Unfavorite' : 'Favorite'} ${target.name}`} aria-pressed={saved} onClick={() => toggle(target)}><Star size={18} fill={saved ? 'currentColor' : 'none'} aria-hidden="true" /></button>;
}
function BackToBackBadge({ game, team, previousGames }: { game: Game; team: Team; previousGames: Game[] }) {
  const previous = nbaPreviousGame(game, team.id, previousGames);
  if (!previous) return null;
  const opponent = previous.away.id === team.id ? previous.home : previous.away;
  return <a className="nba-b2b-badge" href={`#wire/nba/${nbaCalendarDate(new Date(previous.date))}/${previous.eventId}`}
    aria-label={`${team.name} back-to-back. Open previous night's box score against ${opponent.name}`}
    title={`Back-to-back · Played ${opponent.abbr} the previous night · Open box score`}>B2B</a>;
}
function ResourceMessage({ loading, error, data, retry }: { loading: boolean; error: string; data: unknown; retry: () => void }) {
  return <>{loading && !data && <p role="status">Loading data…</p>}{error && <div className="nba-warning" role="status"><span>{data ? 'Showing the last successful update. ' : ''}{error}</span><button type="button" onClick={retry}>Retry</button></div>}</>;
}
function ScrollRow({ children, label, className = '' }: { children: ReactNode; label: string; className?: string }) {
  const drag = useDragScroll();
  return <div {...drag} className={`nba-scroll ${className}`} role="group" aria-label={label} tabIndex={0}>{children}</div>;
}
function TableScroll({ children, label }: { children: ReactNode; label: string }) {
  const drag = useDragScroll();
  return <div {...drag} className="nba-table-scroll" tabIndex={0} role="region" aria-label={label}>{children}</div>;
}
function TeamHeading({ team, favorites, toggle }: { team: Team; favorites: FavoriteTarget[]; toggle: Props['onToggleFavorite'] }) {
  return <header className="nba-team-heading"><TeamAbbrMark league="nba" logo={team.logo} abbr={team.abbr} color={team.color} name={team.name} /><div><h3>{team.name}</h3>{team.record && <small>{team.record}</small>}</div><FavoriteButton target={nbaTeamFavorite(team)} favorites={favorites} toggle={toggle} /></header>;
}
function Comparison({ away, home, awayStats, homeStats }: { away: Team; home: Team; awayStats: NBATeamStat[]; homeStats: NBATeamStat[] }) {
  const keys = [...new Set([...awayStats, ...homeStats].map((stat) => stat.name))];
  return keys.length ? <TableScroll label="Team comparison table"><table className="nba-table"><thead><tr><th scope="col">{away.abbr}</th><th scope="col">Statistic</th><th scope="col">{home.abbr}</th></tr></thead><tbody>{keys.map((key) => {
    const a = awayStats.find((stat) => stat.name === key), b = homeStats.find((stat) => stat.name === key);
    return <tr key={key}><td>{a?.display ?? '—'}</td><th scope="row">{a?.label ?? b?.label}</th><td>{b?.display ?? '—'}</td></tr>;
  })}</tbody></table></TableScroll> : <p>Team statistics are not available yet.</p>;
}
const boxColumns: Array<{ label: string; key: NBAPlayerStatKey; display?: string }> = [
  { label: 'MIN', key: 'minutes', display: 'MIN' }, { label: 'PTS', key: 'points' },
  { label: 'REB', key: 'rebounds' }, { label: 'AST', key: 'assists' },
  { label: 'PRA', key: 'pra' },
  { label: 'FG', key: 'fieldGoalsMade', display: 'FG' }, { label: 'FT', key: 'freeThrowsMade', display: 'FT' },
  { label: '3PT', key: 'threePointersMade', display: '3PT' }, { label: 'STL', key: 'steals' }, { label: 'BLK', key: 'blocks' },
  { label: 'TO', key: 'turnovers' }, { label: 'PF', key: 'fouls' }, { label: '+/−', key: 'plusMinus', display: '+/-' },
];
function PlayerBox({ team, box, favorites, toggle, open, live = false }: { team: Team; box?: NBABoxTeam; favorites: FavoriteTarget[]; toggle: Props['onToggleFavorite']; open: (player: NBAPlayer, team: Team) => void; live?: boolean }) {
  const points = (player: NBABoxTeam['players'][number]) => !player.didNotPlay && typeof player.stats.points === 'number'
    && Number.isFinite(player.stats.points) && player.stats.points >= 0 ? player.stats.points : -1;
  const players = [...box?.players ?? []].sort((a, b) => live ? points(b) - points(a) : Number(b.starter) - Number(a.starter));
  return <section className="wire-nba-box"><h2 className="wire-box-title"><Dribbble size={22} aria-hidden="true" />Box Score</h2>
    <TeamHeading team={team} favorites={favorites} toggle={toggle} />
    <p className="nba-box-scroll-hint">{live && 'Sorted by points, highest first. '}Swipe or drag for more stats. Select a player for details.</p><TableScroll label={`${team.name} player box score`}><table className="nba-table nba-box">
    {!players.length && <><thead><tr><th scope="col">Player</th>{boxColumns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}</tr></thead><tbody><tr><td colSpan={boxColumns.length + 1}><span role="status">Waiting for reported player statistics. This box score will update automatically.</span></td></tr></tbody></>}
    {(live ? [null] : [true, false]).map((starter) => {
      const group = live ? players : players.filter((player) => player.starter === starter);
      if (!group.length) return null;
      const label = live ? 'Players by points' : starter ? group.length === 5 ? 'Starting five' : 'Reported starters' : 'Bench';
      return <tbody key={String(starter)} aria-label={label}><tr className="nba-box-group"><th scope="col">{label}</th>{boxColumns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}</tr>{group.map((player) => <tr key={player.id}>
      <th scope="row"><div className="nba-box-identity"><button type="button" className="nba-player-link" aria-label={`${player.name}, ${player.position}, player details`} onClick={() => open(player, team)}><span><span className="nba-box-full-name">{player.name}</span><small>{player.position}{player.starter ? ' · Starter' : ' · Bench'}</small></span></button><FavoriteButton target={nbaPlayerFavorite(player, team)} favorites={favorites} toggle={toggle} /></div></th>
      {player.didNotPlay ? <td className="nba-dnp" colSpan={boxColumns.length}>DNP{player.reason ? ` · ${player.reason}` : ''}</td> : boxColumns.map((column) => <td data-label={column.label} key={column.key}>{column.display ? player.display[column.display] ?? format(nbaStatValue(player.stats, column.key)) : format(nbaStatValue(player.stats, column.key))}</td>)}
    </tr>)}</tbody>;
    })}</table></TableScroll>
  </section>;
}
function PlayByPlay({ plays, game, upcoming }: { plays: NBAPlay[]; game: Game; upcoming: boolean }) {
  const periods = [...new Set(plays.map((play) => play.period))].sort((a, b) => b - a);
  return <section aria-label="Play-by-play"><h3>Play-by-Play</h3><p className="nba-note">Most recent first · {plays.length} available</p>
    {!plays.length ? <p>{upcoming ? 'Play-by-play begins when the game starts.' : 'No plays are available yet.'}</p> : periods.map((period) => <section className="nba-play-quarter" key={period} aria-label={period > 4 ? `Overtime ${period - 4}` : period > 0 ? `Quarter ${period}` : 'Period unavailable'}>
      <h4>{period > 4 ? `Overtime ${period - 4}` : period > 0 ? `Quarter ${period}` : 'Period unavailable'}</h4>
      <ol className="nba-plays">{plays.filter((play) => play.period === period).slice().reverse().map((play) => <li className={play.scoring ? 'is-scoring' : ''} key={play.id}><div><time>{play.clock || 'Clock unavailable'}</time>{play.scoring && <span>Scoring play</span>}</div><p>{play.text}</p><small>{game.away.abbr} {play.awayScore ?? '—'} – {play.homeScore ?? '—'} {game.home.abbr}</small></li>)}</ol>
    </section>)}
  </section>;
}
function LatestPlay({ play, game }: { play: NBAPlay; game: Game }) {
  const team = play.teamId === game.away.id ? game.away : play.teamId === game.home.id ? game.home : null;
  return <section className={`wire-latest-play${play.scoring ? ' is-scoring' : ''}`} aria-label="Latest play" aria-live="polite" aria-atomic="true">
    <div className="wire-latest-play-head"><span className="wire-latest-play-label"><i aria-hidden="true" />Latest play</span><span className="wire-latest-play-type">{play.periodLabel || (play.period > 4 ? `OT${play.period - 4}` : play.period > 0 ? `Q${play.period}` : 'Period unavailable')}{play.clock ? ` · ${play.clock}` : ''}</span></div>
    <div className="wire-latest-play-body" key={play.id}>{team && <TeamAbbrMark league="nba" logo={team.logo} className="wire-latest-play-team" abbr={team.abbr} color={team.color} name={team.name} />}<p>{play.text}</p></div>
    <small className="wire-latest-play-drive">{game.away.abbr} {play.awayScore ?? '—'} – {play.homeScore ?? '—'} {game.home.abbr}</small>
  </section>;
}
function Roster({ team, season, query, favorites, toggle, open }: { team: Team; season: number; query: string; favorites: FavoriteTarget[]; toggle: Props['onToggleFavorite']; open: (player: NBAPlayer, team: Team) => void }) {
  const load = useCallback((signal: AbortSignal) => fetchNBARoster(team.id, season, signal), [team.id, season]);
  const roster = useNBAResource(`roster:${team.id}:${season}`, load, 0, rosterSnapshots);
  const [position, setPosition] = useState('All');
  const players = roster.data?.filter((player) => (position === 'All' || player.position === position) && `${player.name} ${team.name} ${team.abbr} ${player.position}`.toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  const positions = [...new Set(roster.data?.map((player) => player.position).filter(Boolean))].sort();
  return <section><TeamHeading team={team} favorites={favorites} toggle={toggle} /><ResourceMessage {...roster} />
    {!!positions.length && <label className="nba-filter">Position <select value={position} onChange={(event) => setPosition(event.target.value)}><option>All</option>{positions.map((item) => <option key={item}>{item}</option>)}</select></label>}
    {roster.data && !players.length && <p>{roster.data.length ? 'No players match these filters.' : 'No roster players are available for this season.'}</p>}
    <div className="nba-roster">{players.map((player) => <article key={player.id} className="nba-player-card"><button type="button" className="nba-player-link" onClick={() => open(player, team)}><span><strong>{player.name}</strong><small>{player.position || 'Position unavailable'}{player.jersey ? ` · #${player.jersey}` : ''}</small></span></button><FavoriteButton target={nbaPlayerFavorite(player, team)} favorites={favorites} toggle={toggle} /></article>)}</div>
  </section>;
}
function TeamSeason({ team, season }: { team: Team; season: number }) {
  const load = useCallback((signal: AbortSignal) => fetchNBATeamSeason(team.id, season, signal), [team.id, season]);
  const resource = useNBAResource(`season:${team.id}:${season}`, load, 0, seasonSnapshots);
  return <section><h4>{team.abbr} · {season - 1}–{String(season).slice(-2)} regular season</h4><ResourceMessage {...resource} />{resource.data && (resource.data.length ? <dl className="nba-season-grid">{resource.data.map((stat) => <div key={stat.name}><dt>{stat.label}</dt><dd>{stat.display}</dd></div>)}</dl> : <p>No season averages are available yet.</p>)}</section>;
}
function PregameComparison({ game }: { game: Game }) {
  const snapshots = useMemo(() => ({
    ...comparisonSnapshots,
    read: () => readNBAComparisonSnapshot(game.away.id, game.home.id, game.seasonYear),
  }), [game.away.id, game.home.id, game.seasonYear]);
  const load = useCallback(async (signal: AbortSignal) => {
    const [away, home] = await Promise.all([fetchNBATeamSeason(game.away.id, game.seasonYear, signal), fetchNBATeamSeason(game.home.id, game.seasonYear, signal)]);
    return { away, home };
  }, [game.away.id, game.home.id, game.seasonYear]);
  const resource = useNBAResource(`comparison:${game.away.id}:${game.home.id}:${game.seasonYear}`, load, 0, snapshots);
  return <><p className="nba-note">{game.seasonYear - 1}–{String(game.seasonYear).slice(-2)} regular-season team averages · not game projections.</p><ResourceMessage {...resource} />{resource.data && <Comparison away={game.away} home={game.home} awayStats={resource.data.away} homeStats={resource.data.home} />}</>;
}
function profileOptions(position: string) {
  const priority: NBAPlayerStatKey[] = /^(C|PF|F-C|C-F)$/.test(position) ? ['points', 'pra', 'rebounds', 'blocks', 'offensiveRebounds', 'assists', 'threePointersMade'] : /^(PG|SG|G|G-F)$/.test(position) ? ['points', 'pra', 'assists', 'threePointersMade', 'steals', 'rebounds'] : ['points', 'pra', 'rebounds', 'assists', 'threePointersMade', 'steals'];
  return [...nbaStatOptions].sort((a, b) => (priority.includes(a.key) ? priority.indexOf(a.key) : 99) - (priority.includes(b.key) ? priority.indexOf(b.key) : 99));
}
function StatsGrid({ stats, label }: { stats: NBAStats; label: string }) {
  return <dl className="nba-season-grid" aria-label={label}>{nbaStatOptions.filter((option) => option.key !== 'plusMinus').map((option) => <div key={option.key}><dt>{option.label}</dt><dd>{format(nbaStatValue(stats, option.key))}</dd></div>)}</dl>;
}
function NBADirectory({ teams, season, query, favorites, toggle, open, live, savedListOnly = false }: { teams: Team[]; season: number; query: string; favorites: FavoriteTarget[]; toggle: Props['onToggleFavorite']; open: (player: NBAPlayer, team: Team, season?: number) => void; live: boolean; savedListOnly?: boolean }) {
  const [sort, setSort] = useState('name');
  const [teamFilter, setTeamFilter] = useState('All');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [lastList] = useState(readLastNBAStatHub);
  const teamKey = teams.map((team) => team.id).join(',');
  const snapshots = useMemo(() => ({
    ...directorySnapshots,
    read: () => readNBADirectorySnapshot(teams, season),
  }), [teamKey, season, savedListOnly]);
  const load = useCallback(async (signal: AbortSignal) => {
    const results = await Promise.allSettled(teams.map(async (team) => {
      const cached = readNBADirectorySnapshot([team], season)?.[0]?.players;
      const previous = cached?.length ? cached
        : lastList?.season === season ? lastList.groups.find((group) => group.team.id === team.id)?.players : undefined;
      const players = await fetchNBARoster(team.id, season, signal);
      signal.throwIfAborted();
      if (!players.length && previous?.length) throw new Error(`The roster refresh for ${team.name} returned no players. Retaining saved players.`);
      rosterSnapshots.save(`roster:${team.id}:${season}`, players);
      return { team, players };
    }));
    signal.throwIfAborted();
    const groups = results.flatMap((result, index) => {
      if (result.status === 'fulfilled') return [result.value];
      console.error(`Could not refresh NBA roster ${teams[index].id}`, result.reason);
      return readNBADirectorySnapshot([teams[index]], season) ?? [];
    });
    if (results.some((result) => result.status === 'rejected')) throw new Error('Some player lists could not be refreshed. Saved players remain available.');
    if (!groups.some((group) => group.players.length) && readLastNBAStatHub()?.groups.some((group) => group.players.length)) {
      throw new Error('The roster refresh returned no players. Retry to update this matchup.');
    }
    return groups;
  }, [teamKey, season]);
  const resource = useNBAResource(`directory:${teamKey}:${season}`, savedListOnly ? null : load, 0, snapshots);
  const usingLastList = savedListOnly && !resource.data?.some((group) => group.players.length) && !!lastList;
  const displayed = usingLastList ? lastList.groups : teams.map((team) => {
    const players = resource.data?.find((group) => group.team.id === team.id)?.players;
    const fallback = lastList?.season === season ? lastList.groups.find((group) => group.team.id === team.id)?.players : undefined;
    return { team, players: players?.length ? players : fallback ?? players ?? [] };
  });
  const displayedSeason = usingLastList ? lastList.season : season;
  const playerIds = resource.data?.flatMap((group) => group.players.map((player) => player.id)).join(',') ?? '';
  const scoringPlayers = useMemo(() => resource.data?.flatMap((group) => group.players) ?? [], [playerIds]);
  const loadScoring = useCallback(async (signal: AbortSignal) => {
    const saved = scoringSnapshots.read(`scoring:${teamKey}:${season}`);
    if (saved?.updatedAt && !saved.failed.length && Date.now() - saved.updatedAt < 300_000) return saved;
    const result = await fetchNBAPointsPerGame(scoringPlayers, season, signal, (partial) => {
      scoringSnapshots.save(`scoring:${teamKey}:${season}`, { averages: { ...saved?.averages, ...partial }, failed: [] });
    });
    return { ...result, averages: { ...saved?.averages, ...result.averages } };
  }, [scoringPlayers, teamKey, season]);
  const scoring = useNBAResource(`scoring:${teamKey}:${season}`, resource.data && !savedListOnly && sort === 'ppg' ? loadScoring : null, 0, scoringSnapshots);
  useEffect(() => {
    if (!savedListOnly && resource.data?.some((group) => group.players.length)) {
      saveLastNBAStatHub({ season, groups: displayed.map((group) => ({
        ...group, players: [...group.players].sort((a, b) =>
          (scoring.data?.averages[b.id] ?? -1) - (scoring.data?.averages[a.id] ?? -1) || a.name.localeCompare(b.name)),
      })) });
    }
  }, [resource.data, scoring.data, season, savedListOnly]);
  const [position, setPosition] = useState('All');
  const positions = [...new Set(displayed?.flatMap((group) => group.players.map((player) => player.position)).filter(Boolean))].sort();
  useEffect(() => setPosition('All'), [teamKey, season]);
  const groups = displayed?.filter(group => teamFilter === 'All' || group.team.id === teamFilter).map((group) => ({ ...group, players: group.players.filter((player) =>
    (position === 'All' || player.position === position)
    && (!favoritesOnly || favorites.some(favorite => favorite.key === nbaPlayerFavorite(player, group.team).key))
    && `${player.name} ${group.team.name} ${group.team.abbr} ${player.position}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name)
      : (scoring.data?.averages[b.id] ?? -1) - (scoring.data?.averages[a.id] ?? -1) || a.name.localeCompare(b.name)) })) ?? [];
  return <><div className="stat-hub-filters">
    <label>Team<select value={teamFilter} onChange={event => setTeamFilter(event.target.value)}><option value="All">{displayed.length === 2 ? 'Both teams' : 'All teams'}</option>{displayed.map(group => <option key={group.team.id} value={group.team.id}>{group.team.name}</option>)}</select></label>
    <label>Sort<select value={sort} onChange={event => setSort(event.target.value)}><option value="name">Name A-Z</option><option value="ppg">Season PPG</option></select></label>
    <button type="button" className={favoritesOnly ? 'active' : ''} aria-pressed={favoritesOnly} onClick={() => setFavoritesOnly(value => !value)}>Favorites</button>
    <button type="button" disabled={resource.loading || !navigator.onLine || savedListOnly} onClick={() => { resource.retry(); scoring.retry(); }}>Refresh stats</button>
    </div><div className="nfl-directory-position-bar"><div className="sport-filter" role="tablist" aria-label="Filter NBA players by position">{['All', ...positions].map((item) => <button type="button" key={item} role="tab" aria-selected={position === item} className={position === item ? 'active' : ''} onClick={() => setPosition(item)}>{item}</button>)}</div><span>{groups.reduce((total, group) => total + group.players.length, 0)} players{live && !usingLastList ? ' / LIVE' : ''}</span></div>
    {usingLastList && <p className="nfl-data-note" role="status">Showing your last saved player list. Current matchups and rosters update in the background.</p>}
    <ResourceMessage {...resource} data={displayed} /><ResourceMessage {...scoring} loading={false} />
    {scoring.loading && !scoring.data && resource.data && <p className="nfl-data-note" role="status">Updating scoring averages… Players are ready to open.</p>}
    {sort === 'ppg' && scoring.data && <p className="nfl-data-note">Season PPG · highest to lowest · unavailable averages last.{scoring.data.failed.length > 0 && <> Some scoring averages could not be refreshed. <button type="button" onClick={scoring.retry}>Retry averages</button></>}</p>}
    <div className="nfl-directory-grid">{groups.map((group, index) => <section className="nfl-directory-team" key={group.team.id}><header><TeamAbbrMark league="nba" logo={group.team.logo} abbr={group.team.abbr} color={group.team.color} name={group.team.name} /><span><b>{group.team.name}</b><small>{teams.length === 2 ? index === 0 ? 'AWAY TEAM' : 'HOME TEAM' : 'NBA TEAM'}{group.team.record ? ` · ${group.team.record}` : ''}</small></span><FavoriteButton target={nbaTeamFavorite(group.team)} favorites={favorites} toggle={toggle} /></header>
      <div className="nfl-directory-player-list">{group.players.map((player) => <div className="nfl-directory-player" key={player.id}><button type="button" className="nfl-directory-player-main" aria-label={`View ${player.name} stats`} onClick={() => open(player, group.team, displayedSeason)}><span><b>{player.name}</b><small>{player.position}{player.jersey ? ` · #${player.jersey}` : ''}{!usingLastList && scoring.data && ` · ${format(scoring.data.averages[player.id])} PPG`}</small></span></button><FavoriteButton target={nbaPlayerFavorite(player, group.team)} favorites={favorites} toggle={toggle} />      </div>)}</div>{!group.players.length && <p className="nfl-empty-note" role="status">{query.trim() || position !== 'All' ? 'No players match these filters.' : resource.loading ? 'Updating this team’s player list…' : resource.error ? 'This team’s player list could not be refreshed. Retry above.' : 'No roster players are available for this team yet.'}</p>}
    </section>)}</div></>;
}
export function PlayerProfile({ player, team, season, favorites, toggle, close, upcoming, cacheAge = 60_000, embedded = false }: {
  player: NBAPlayer; team: Team; season: number; favorites: FavoriteTarget[]; toggle: Props['onToggleFavorite'];
  close: () => void; upcoming?: Game; cacheAge?: number; embedded?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const profilePage = useRef<HTMLElement>(null);
  const load = useCallback((signal: AbortSignal) => fetchNBAPlayerProfile(player.id, season, signal, cacheAge), [player.id, season, cacheAge]);
  const resource = useNBAResource(`profile:${player.id}:${season}`, load, 0, profileSnapshots);
  const [stat, setStat] = useState<NBAPlayerStatKey>('points');
  const [seasonMode, setSeasonMode] = useState<'averages' | 'totals'>('averages');
  const [gameType, setGameType] = useState('All');
  const [activeTab, setActiveTab] = useState<'Game Logs' | 'Stat Splits' | 'Trends' | 'Projections'>('Game Logs');
  const [gameCount, setGameCount] = useState(10);
  const [projection, setProjection] = useState<NBAGameSimulationData | null>(null);
  const [projectionLoading, setProjectionLoading] = useState(false);
  const [projectionError, setProjectionError] = useState('');
  useEffect(() => {
    const trigger = document.activeElement, element = dialog.current;
    if (embedded) {
      profilePage.current?.focus();
      return () => { if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true }); };
    }
    element?.showModal();
    return () => { element?.close(); if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus(); };
  }, [embedded]);
  const allGames = (resource.data?.games ?? []).filter((game) => gameType === 'All' || game.seasonType === gameType);
  const orderedGames = allGames;
  const games = orderedGames.slice(0, gameCount);
  const maximum = Math.max(1, ...games.map((game) => Math.abs(nbaStatValue(game.stats, stat) ?? 0)));
  const label = nbaStatOptions.find((option) => option.key === stat)?.label ?? stat;
  const trendWindow = orderedGames.slice(0, 5).map(game => nbaStatValue(game.stats, stat)).filter((value): value is number => value !== undefined);
  const priorWindow = orderedGames.slice(5, 10).map(game => nbaStatValue(game.stats, stat)).filter((value): value is number => value !== undefined);
  const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;
  const recentMean = mean(trendWindow), previousMean = mean(priorWindow);
  const projectionPlayer = projection?.status === 'ready'
    ? [...(projection.home?.players ?? []), ...(projection.away?.players ?? [])].find(row => row.id === player.id)
    : undefined;
  useEffect(() => {
    if (activeTab !== 'Projections' || !upcoming || projection?.eventId === upcoming.eventId) return;
    let active = true;
    const controller = new AbortController();
    setProjectionLoading(true); setProjectionError('');
    void (async () => {
      try {
        const cached = await readSavedNBASimulation(upcoming);
        if (active && cached) setProjection(cached);
        if (!navigator.onLine) {
          if (active && !cached) setProjectionError('No saved simulation is available offline.');
          return;
        }
        const latest = await loadNBASimulation(upcoming, controller.signal);
        if (active && latest.status === 'ready') setProjection(latest);
        else if (active) setProjectionError('The saved simulation is still preparing; retry later.');
      } catch (cause) {
        if (active && !controller.signal.aborted) setProjectionError(cause instanceof Error ? cause.message : 'The simulation projection could not load.');
      } finally { if (active) setProjectionLoading(false); }
    })();
    return () => { active = false; controller.abort(); };
  }, [activeTab, upcoming?.eventId, upcoming?.date, player.id]);
  const splitRows = [
    { label: 'Home', games: orderedGames.filter(game => game.atVs === 'vs') },
    { label: 'Away', games: orderedGames.filter(game => game.atVs === '@') },
    { label: 'Wins', games: orderedGames.filter(game => game.result === 'W') },
    { label: 'Losses', games: orderedGames.filter(game => game.result === 'L') },
    ...[...new Set(orderedGames.map(game => game.seasonType))].map(type => ({ label: type, games: orderedGames.filter(game => game.seasonType === type) })),
  ];
  const profileContent = <>
    <header className="nfl-player-dialog-heading stat-hub-profile-heading">
      {embedded && <button type="button" className="stat-hub-back-button" onClick={close}><ChevronLeft size={15} aria-hidden="true" />Back to Search</button>}
      <span className="nfl-player-avatar nfl-player-avatar-large stat-hub-profile-avatar" aria-hidden="true">{playerInitials(player.name)}</span>
      <div><span className="eyebrow">NBA PLAYER PROFILE</span><h3 id="nba-profile-title">{player.name}</h3><small>{team.name} · {player.position}{player.jersey ? ` · #${player.jersey}` : ''} · {season} season</small></div>
      <FavoriteButton target={nbaPlayerFavorite(player, team)} favorites={favorites} toggle={toggle} />
      {!embedded && <button type="button" className="icon-button" aria-label="Close player profile" onClick={close}><X size={16} aria-hidden="true" /></button>}
      <p className="stat-hub-upcoming">{upcoming ? `Upcoming: ${upcoming.away.abbr} @ ${upcoming.home.abbr} · ${gameDate(upcoming.date, true)}` : 'No upcoming matchup in the loaded schedule.'}</p>
      {resource.data && <div className="stat-hub-profile-averages" aria-label="Season averages"><span>SEASON AVERAGES</span>{(['points', 'rebounds', 'assists', 'pra', 'threePointersMade'] as const).map(key => <div key={key}><b>{format(nbaStatValue(resource.data!.averages, key))}</b><small>{nbaStatOptions.find(option => option.key === key)?.label}</small></div>)}</div>}
    </header>
    <ResourceMessage {...resource} />
    {resource.data && <>
      <div className="stat-hub-profile-tabs" role="tablist" aria-label={`${player.name} profile sections`}>{(['Game Logs', 'Stat Splits', 'Trends', 'Projections'] as const).map(tab =>
        <button type="button" key={tab} role="tab" aria-selected={activeTab === tab} onClick={() => setActiveTab(tab)}>{tab}</button>)}</div>
      {activeTab === 'Game Logs' && <>
      <div className="nfl-player-stat-picker"><span className="nfl-player-stat-label">GAME STAT</span><DraggableTabs ariaLabel={`${player.position} game statistics`} className="nfl-player-stat-tabs" options={profileOptions(player.position)} selected={stat} onSelect={setStat} /></div>
      <div className="stat-hub-game-count" role="group" aria-label="Game log range">{[5, 10, 15, 20].map(count => <button type="button" key={count} aria-pressed={gameCount === count} onClick={() => setGameCount(count)}>Last {count}</button>)}</div>
      <div className="stat-hub-game-layout">
      <section className="stat-hub-panel-card stat-hub-chart-card">
      <div className="nfl-game-chart-heading"><b>{label} · EACH GAME</b><span>LAST {games.length} GAMES</span></div>
      {!games.length ? <p className="nfl-player-games-message">No game logs are available for this season.</p> : <ScrollRow className="nfl-player-game-chart" label={`${label} per game`}>{[...games].reverse().map((game) => {
        const value = nbaStatValue(game.stats, stat);
        return <div className="nfl-game-bar" key={game.id} aria-label={`${gameDate(game.date)}, ${game.opponent}, ${label}: ${format(value)}`}><strong className="nfl-game-bar-value">{format(value)}</strong><div className="nfl-game-bar-track">{value !== undefined && <i style={{ height: `${Math.max(5, Math.abs(value) / maximum * 100)}%` }} />}</div><b title={game.opponent}>{game.opponent || '—'}</b><small>{gameDate(game.date)}</small><span className={`nfl-game-result${game.result === 'W' ? ' is-win' : game.result === 'L' ? ' is-loss' : ''}`}>{game.result || '—'}</span></div>;
      })}</ScrollRow>}
      </section>
      <section className="nba-full-game-log stat-hub-panel-card stat-hub-log-card" aria-label="Full player game log"><h4>Full game log</h4>
      <label className="nba-filter">Competition <select value={gameType} onChange={(event) => setGameType(event.target.value)}><option>All</option>{[...new Set(resource.data.games.map((game) => game.seasonType))].map((type) => <option key={type}>{type}</option>)}</select></label>
      <p className="nfl-data-note">{orderedGames.length} available games · newest first · actual box score values.</p>
      {!orderedGames.length ? <p className="nfl-player-games-message">No game logs are available for this competition.</p> : <TableScroll label="Full player game log"><table className="nba-table nba-game-log"><thead><tr><th scope="col">Matchup</th><th scope="col">Result</th>{boxColumns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}</tr></thead><tbody>{orderedGames.map((game) => <tr key={game.id}><th scope="row"><b>{game.atVs ? `${game.atVs} ` : ''}{game.opponent || '—'}</b><small>{gameDate(game.date)}</small></th><td>{game.result || '—'} {game.score}</td>{boxColumns.map((column) => <td key={column.key}>{column.display ? game.display?.[column.display] ?? format(nbaStatValue(game.stats, column.key)) : format(nbaStatValue(game.stats, column.key))}</td>)}</tr>)}</tbody></table></TableScroll>}
      </section>
      </div>
      </>}
      {activeTab === 'Stat Splits' && <>
        <details className="nba-season-details"><summary>Season averages and totals</summary>
          <h4>{season - 1}–{String(season).slice(-2)} regular season · {resource.data.gamesPlayed ?? '—'} games</h4>
          <div className="nba-segments" role="group" aria-label="Season statistic display">{(['averages', 'totals'] as const).map((mode) => <button type="button" key={mode} aria-pressed={seasonMode === mode} onClick={() => setSeasonMode(mode)}>{mode === 'averages' ? 'Per-game averages' : 'Season totals'}</button>)}</div>
          <StatsGrid stats={resource.data[seasonMode]} label={seasonMode} />
        </details>
        <h4 className="stat-hub-section-title">{label} by split</h4><div className="stat-hub-split-grid">{splitRows.map(split => {
          const values = split.games.map(game => nbaStatValue(game.stats, stat)).filter((value): value is number => value !== undefined);
          return <div key={split.label}><span>{split.label}</span><b>{format(mean(values))}</b><small>{values.length} recorded games</small></div>;
        })}</div>
      </>}
      {activeTab === 'Trends' && <>
        <h4 className="stat-hub-section-title">{label} trend</h4><div className="nfl-player-stat-picker"><span className="nfl-player-stat-label">GAME STAT</span><DraggableTabs ariaLabel={`${player.position} trend statistic`} className="nfl-player-stat-tabs" options={profileOptions(player.position)} selected={stat} onSelect={setStat} /></div>
        <div className="stat-hub-trend-grid"><div><span>Most recent 5</span><b>{format(recentMean)}</b><small>{trendWindow.length} recorded values</small></div><div><span>Previous 5</span><b>{format(previousMean)}</b><small>{priorWindow.length} recorded values</small></div><div><span>Change</span><b>{recentMean === undefined || previousMean === undefined ? '—' : `${recentMean - previousMean > 0 ? '+' : ''}${format(recentMean - previousMean)}`}</b><small>{recentMean === undefined || previousMean === undefined ? 'Insufficient game data' : recentMean > previousMean ? 'Higher recent average' : recentMean < previousMean ? 'Lower recent average' : 'Even'}</small></div></div>
        {!orderedGames.length && <p className="nfl-player-games-message">No actual games are available to calculate a trend.</p>}
      </>}
      {activeTab === 'Projections' && <section className="stat-hub-projection">
        <h4 className="stat-hub-section-title">Saved simulation projection</h4>
        {projectionLoading && <p role="status">Checking the saved matchup simulation…</p>}
        {!upcoming && <p className="nfl-player-games-message">No upcoming matchup for this team is present in the loaded schedule.</p>}
        {upcoming && projectionError && <p className="feed-warning" role="status">{projectionError}</p>}
        {upcoming && projectionPlayer && <><p>{upcoming.away.abbr} @ {upcoming.home.abbr} · {gameDate(upcoming.date, true)}</p><dl className="stat-hub-profile-averages">{(['points', 'rebounds', 'assists', 'pra', 'minutes'] as const).map(key => <div key={key}><b>{format(projectionPlayer.stats[key].mean)}</b><small>{key === 'pra' ? 'PRA' : key.toUpperCase()}</small></div>)}<div><b>{projectionPlayer.stats.threePointers ? format(projectionPlayer.stats.threePointers.mean) : '—'}</b><small>3PM</small></div></dl><p className="nfl-data-note">Values come from the saved GameWire simulation; they are projections, not guarantees.</p></>}
        {upcoming && projection && projection.status === 'ready' && !projectionPlayer && <p className="nfl-player-games-message">The saved simulation has no player projection for this player.</p>}
        {upcoming && !projectionLoading && !projection && !projectionError && <p className="nfl-player-games-message">No saved simulation projection is available.</p>}
      </section>}
    </>}
    <p className="nfl-data-note">Actual game values. Missing entries are not estimated. Rosters do not imply confirmed starters.</p>
  </>;
  return embedded
    ? <section ref={profilePage} tabIndex={-1} className="nfl-player-dialog nba-stat-dialog stat-hub-profile-dialog stat-hub-profile-page" aria-labelledby="nba-profile-title">{profileContent}</section>
    : <dialog ref={dialog} className="nfl-player-dialog nba-stat-dialog" aria-labelledby="nba-profile-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close(); } }}>
      {profileContent}
    </dialog>;
}

export default function NBAExperience({ mode, games, teamPicks = {}, previousGames = [], status, query, favorites, onToggleFavorite, onRetry, onOpenStatHub, onOpenTeamLog, initialGameId, initialSimulationGameId, openGameId, onSelectGame, onBackToGames, onDetailOpenChange, onSimulationGameChange, backLabel = 'All games', heading }: Props & { initialSimulationGameId?: string | null; onSimulationGameChange?: (id: string | null) => void }) {
  const [lastStatHub, setLastStatHub] = useState(readLastNBAStatHub);
  useEffect(() => subscribeRenderSnapshots(() => setLastStatHub(readLastNBAStatHub()), { kind: 'nbaStatHub', key: 'last' }), []);
  const nbaGames = useMemo(() => games.filter((game) => game.feedPath === 'basketball/nba'), [games]);
  const [selectedId, setSelectedId] = useState(initialGameId ?? '');
  const [openedGameId, setOpenedGameId] = useState<string | null>(initialSimulationGameId ?? null);
  useEffect(() => {
    if (openGameId === 'NBA:pra') { setOpenedGameId(null); setBoardView('simulation'); setTab('simulation'); }
    else if (openGameId) { setSelectedId(openGameId); setOpenedGameId(openGameId); setBoardView('matchups'); setTab(window.location?.hash.endsWith('/simulation') ? 'simulation' : 'players'); }
  }, [openGameId]);
  const boardRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<string | null>(null);
  const [tab, setTab] = useState<'players' | 'teams' | 'plays' | 'simulation' | 'firstBasket'>(initialSimulationGameId ? 'simulation' : 'players');
  const [boardView, setBoardView] = useState<'matchups' | 'simulation' | 'results'>(() =>
    nbaGames.some(game => game.status === 'LIVE') ? 'matchups' : 'simulation');
  const hasLiveGames = nbaGames.some(game => game.status === 'LIVE'), hadLiveGames = useRef(hasLiveGames);
  useEffect(() => {
    if (hasLiveGames && !hadLiveGames.current) {
      setBoardView('matchups');
      if (!openedGameId) setTab('players');
    }
    hadLiveGames.current = hasLiveGames;
  }, [hasLiveGames, openedGameId]);
  useEffect(() => { onSimulationGameChange?.(tab === 'simulation' ? openedGameId : null); }, [tab, openedGameId, onSimulationGameChange]);
  const guest = typeof localStorage !== 'undefined' && localStorage.getItem('gamewire-guest-mode') === 'true';
  const [restrictedSimulationId, setRestrictedSimulationId] = useState<string>();
  const claimedSimulationId = guest ? readGuestSimulationClaim('NBA') : null;
  const isLockedSimulation = (eventId: string) => guest && (eventId === restrictedSimulationId || !!claimedSimulationId && eventId !== claimedSimulationId);
  const simulations = useBoardSimulations(nbaGames, !guest && mode === 'wire' && (boardView !== 'results' || tab === 'simulation'),
    loadNBASimulation, readSavedNBASimulation, true);
  const currentForecasts = nbaGames.flatMap(game => {
    const saved = simulations.simulations[game.eventId] ?? (!guest ? readCachedNBASimulation(game) : undefined);
    return saved && Date.parse(saved.kickoff) === Date.parse(game.date) && saved.homeTeamId === game.home.id && saved.awayTeamId === game.away.id ? [saved] : [];
  });
  const simulationFor = (game: Game) => currentForecasts.find(row => row.eventId === game.eventId);
  const [teamId, setTeamId] = useState('');
  const [boxTeamId, setBoxTeamId] = useState('');
  const [profile, setProfile] = useState<{ player: NBAPlayer; team: Team; season?: number } | null>(null);
  const game = nbaGames.find((item) => item.id === selectedId) ?? nbaGames[0];
  const showingDetails = mode === 'stats' || nbaGames.some((item) => item.id === openedGameId);
  useEffect(() => { onDetailOpenChange?.(mode === 'wire' && showingDetails); }, [mode, showingDetails, onDetailOpenChange]);
  useEffect(() => {
    if (mode !== 'wire' || !showingDetails || !detailRef.current) return;
    const frame = requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [mode, showingDetails]);
  useEffect(() => {
    if (mode !== 'wire') return;
    if (showingDetails) detailRef.current?.focus();
    else if (returnFocus.current) {
      const buttons = boardRef.current?.querySelectorAll<HTMLButtonElement>('button[data-game-id]');
      [...buttons ?? []].find((button) => button.dataset.gameId === returnFocus.current)?.focus();
      returnFocus.current = null;
    }
  }, [mode, showingDetails]);
  const openPlayer = (player: NBAPlayer, team: Team, season?: number) => setProfile({ player, team, season });
  useEffect(() => { if (initialGameId) { setSelectedId(initialGameId); setTeamId(''); setProfile(null); } }, [initialGameId]);
  const firstFavoriteTeam = favorites.find((favorite) => favorite.feedPath === 'basketball/nba' && favorite.type === 'team')?.id;
  useEffect(() => {
    if (!nbaGames.length || nbaGames.some((item) => item.id === selectedId)) return;
    const explicit = nbaGames.find((item) => item.id === initialGameId);
    const favoriteGame = nbaGames.find((item) => item.home.id === firstFavoriteTeam || item.away.id === firstFavoriteTeam);
    setSelectedId((explicit ?? favoriteGame ?? nbaGames[0]).id);
  }, [nbaGames, selectedId, initialGameId, firstFavoriteTeam]);
  useEffect(() => { setProfile(null); }, [game?.id, mode]);
  const loadLeague = useCallback((signal: AbortSignal) => fetchNBALeague(signal), []);
  const league = useNBAResource('nba-league', mode === 'stats' && !game ? loadLeague : null, 0, leagueSnapshots);
  const loadSummary = useCallback((signal: AbortSignal) => fetchNBASummary(game?.eventId ?? '', signal), [game?.eventId]);
  const summary = useNBAResource(gameSnapshotKey('basketball/nba', game?.eventId ?? '', game?.seasonYear ?? 0), game && mode === 'wire' && showingDetails ? loadSummary : null, game?.status === 'LIVE' ? 15000 : 0, summarySnapshots);
  const currentSummary = summary.data;
  const season = game?.seasonYear ?? league.data?.season ?? (mode === 'stats' ? lastStatHub?.season : undefined);
  const allTeams = league.data?.teams ?? (game ? [game.away, game.home] : mode === 'stats' ? lastStatHub?.groups.map((group) => group.team) ?? [] : []);
  const team = allTeams.find((entry) => entry.id === teamId) ?? (game ? allTeams.find((entry) => entry.id === game.away.id) : undefined) ?? allTeams[0];
  const visibleGames = nbaGames.filter((item) => !query.trim() || `${item.away.name} ${item.away.abbr} ${item.home.name} ${item.home.abbr}`.toLowerCase().includes(query.trim().toLowerCase()));
  const upcoming = game?.status === 'UPCOMING' && currentSummary?.status !== 'in' && currentSummary?.status !== 'post';
  const matchupForecast = game ? simulationFor(game) : undefined;
  const matchupScore = matchupForecast && projectedNBAScore(matchupForecast);
  const matchupProjection = matchupScore ? `${matchupScore.away} – ${matchupScore.home}${matchupScore.overtime ? ' F/OT' : ''}` : null;
  const wireScores = new Map(visibleGames.map(item => {
    const forecast = simulationFor(item);
    return [item.id, forecast && projectedNBAScore(forecast)] as const;
  }));
  const finalScore = currentSummary?.status === 'post' || game?.status === 'FINAL';
  const liveScore = game ? nbaLiveScore(game, currentSummary, summary.loading) : null;
  const awayScore = liveScore?.awayScore;
  const homeScore = liveScore?.homeScore;
  const awayLost = finalScore && awayScore !== undefined && homeScore !== undefined && awayScore < homeScore;
  const homeLost = finalScore && awayScore !== undefined && homeScore !== undefined && homeScore < awayScore;
  const boxTeam = game && (game.home.id === boxTeamId ? game.home : game.away);
  const selectGame = (item: Game) => { setSelectedId(item.id); setOpenedGameId(item.id);
    setTab(openedGameId && tab === 'firstBasket' ? 'firstBasket' : (openedGameId && tab === 'simulation') || (boardView === 'simulation' && item.status !== 'LIVE') ? 'simulation' : 'players');
    setTeamId(''); setBoxTeamId(''); setProfile(null); onSelectGame?.(item.id); };
  if (mode === 'stats') return <div className="nfl-players-directory nba-stat-hub stat-hub-workspace" aria-label="NBA Stat Hub">
    <StatHubHeader sport="NBA" />
    <div className="nfl-directory-controls">{game ? <section className="nfl-game-wheel" data-swipe-back-ignore><span className="eyebrow">SELECT GAME</span><DraggableTabs className="nfl-game-wheel-tabs" ariaLabel="NBA games" options={nbaGames.map((item) => ({ key: item.id, label: `${item.away.abbr} @ ${item.home.abbr}`, secondary: item.status === 'LIVE' ? `LIVE · ${item.period} ${item.clock}` : item.status === 'FINAL' ? 'FINAL' : gameDate(item.date, true) }))} selected={game.id} onSelect={(id) => { const item = nbaGames.find((entry) => entry.id === id); if (item) selectGame(item); }} /></section> : status === 'loading' ? <p className="nfl-empty-note" role="status">Loading NBA games…</p> : status === 'error' ? <p className="nfl-empty-note" role="status">Cannot refresh NBA scores. Retry or browse teams below.</p> : <div className="nba-empty-day" role="status"><b>No NBA games on this date.</b><span>There are no scheduled matchups for this Eastern day. Browse teams below or pick another date.</span></div>}</div>
    {status === 'error' && <div className="feed-warning" role="status">Could not refresh NBA games. <button type="button" onClick={onRetry}>Retry</button></div>}
    {!game && <><ResourceMessage {...league} data={league.data ?? lastStatHub} />{!!allTeams.length && <label className="nba-filter">NBA team <select value={team?.id ?? ''} onChange={(event) => { setTeamId(event.target.value); setProfile(null); }}>{allTeams.map((side) => <option value={side.id} key={side.id}>{side.name}</option>)}</select></label>}</>}
    {season !== undefined && (game || team) && <NBADirectory key={game?.id ?? team?.id} teams={game ? [game.away, game.home] : !league.data && lastStatHub ? lastStatHub.groups.map((group) => group.team) : team ? [team] : []} season={season} query={query} favorites={favorites} toggle={onToggleFavorite} open={openPlayer} live={game?.status === 'LIVE'} savedListOnly={!game && !league.data} />}
    {!game && team && season !== undefined && league.data && <TeamSeason team={team} season={season} />}
    <p className="nfl-data-note">NBA rosters and game logs. Rosters are not confirmed starters. Favorite NBA teams receive quarter updates when game notifications are enabled.</p>
    {profile && season !== undefined && <PlayerProfile key={`${profile.player.id}:${profile.season ?? season}`} {...profile} season={profile.season ?? season} favorites={favorites} toggle={onToggleFavorite} close={() => setProfile(null)} />}
  </div>;
  return <section className={`nba-experience nba-${mode}`} aria-label={mode === 'wire' ? 'NBA Wire' : 'NBA Stat Hub'}>
    {heading && <header className="nba-heading"><div><span className="eyebrow">NBA</span><h2>{heading}</h2></div></header>}
    <section className="wire-pregame-mode" aria-label="NBA pregame display"><div role="group" aria-label="NBA Wire views">
      {([{ key: 'matchups', label: 'Matchups' }, { key: 'simulation', label: 'GamewAIre simulations' }, { key: 'results', label: 'Simulation Results' }] as const).map(view =>
        <button type="button" key={view.key} aria-pressed={boardView === view.key} className={view.key === 'simulation' ? 'wire-simulation-toggle' : undefined}
          onClick={() => { setBoardView(view.key); setOpenedGameId(null); setTab(view.key === 'simulation' ? 'simulation' : 'players'); }}>{view.label}</button>)}
    </div><button className="wire-view-refresh" type="button" onClick={() => { onRetry(); summary.retry(); league.retry(); }}>Refresh</button></section>
    {status === 'loading' && !nbaGames.length && <p role="status">Loading NBA games…</p>}
    {status === 'error' && <div className="nba-warning" role="status"><span>NBA scoreboard could not be refreshed.{nbaGames.length ? ' Showing the last available games.' : ''}</span><button type="button" onClick={onRetry}>Retry scoreboard</button></div>}
    {!nbaGames.length && status === 'ready' && <div className="nba-empty-day" role="status"><b>No NBA games on this date.</b><span>There are no scheduled matchups for this Eastern day. Use the date arrows or Today to pick another day.</span></div>}
    {boardView === 'results' && <NBASimulationResults games={nbaGames} />}
    {boardView !== 'results' && !showingDetails && !!nbaGames.length && <NBADailyPerformers initiallyOpen={openGameId === 'NBA:pra'} forecasts={currentForecasts} games={nbaGames}
      guest={guest} date={nbaCalendarDate(new Date(nbaGames[0].date))} />}
    {mode === 'wire' && !showingDetails && boardView !== 'results' && !!nbaGames.length && <div className="wire-board" ref={boardRef}>
      <header className="wire-board-header"><h2 className="wire-board-league"><Dribbble size={21} aria-hidden="true" />NBA Games</h2></header>
      <ol className="wire-board-list">{visibleGames.map((item) => <li key={item.id} className={`notification-game-card${item.status === 'LIVE' ? ' is-live-game' : item.status === 'FINAL' ? ' is-final-game' : ''}`}>
        <GuestMatchupSignup game={item} locked={boardView === 'simulation' && isLockedSimulation(item.eventId)}>
        <div className={`wire-board-card nba-board-card${item.status === 'LIVE' ? ' is-live' : ''}`}>
          <div className="nba-board-alerts"><NotificationBell /></div>
          <span className="wire-board-status">{item.status === 'LIVE' ? <><span className="live-pill"><i /> LIVE</span><small className="wire-live-clock">{gameClockLabel(item.period, item.clock)}</small></> : item.status === 'FINAL' ? <span className="wire-board-final">FINAL</span> : <><span>{gameDate(item.date, true)}</span>{item.nbaMarket?.spread != null && <small className="wire-board-spread">Spread <b>{item.home.abbr} {item.nbaMarket.spread > 0 ? '+' : ''}{item.nbaMarket.spread}</b></small>}</>}</span>
          <span className="wire-board-teams">{[item.away, item.home].map((side) => <span className={`wire-board-team${boardView !== 'simulation' && item.status === 'FINAL' && side.score < (side.id === item.away.id ? item.home.score : item.away.score) ? ' is-loser' : ''}`} key={side.id}>
            <TeamAbbrMark league="nba" logo={side.logo} className="wire-board-mark" abbr={side.abbr} color={side.color} name={side.name} />
            <span className="wire-board-team-name"><b><span className="wire-board-team-label">{side.name}</span>
              {teamPicks[`${item.eventId}:${side.id}`] && <span className="wire-team-pick-note">{teamPicks[`${item.eventId}:${side.id}`].label}</span>}
              <BackToBackBadge game={item} team={side} previousGames={previousGames} />
            </b><small>{side.abbr}{side.record ? ` · ${side.record}` : ''}</small></span>
            <strong className="wire-board-score">{boardView === 'simulation'
              ? wireScores.get(item.id)?.[side.id === item.home.id ? 'home' : 'away'] ?? '—'
              : item.status === 'UPCOMING' ? '' : side.score}</strong>
          </span>)}</span>
          {boardView === 'simulation' && wireScores.get(item.id)?.overtime && <span className="wire-board-meta">Projected F/OT</span>}
            <span className="wire-board-footer"><span className="wire-board-meta">{boardView === 'simulation' ? `PREGAME SIM · ${simulationFor(item)?.stage ?? 'Preparing'}` : item.venue}</span><button type="button" className="wire-board-open nba-board-open" data-game-id={item.id} onClick={() => selectGame(item)} aria-label={`${item.away.name} at ${item.home.name}, ${item.status === 'LIVE' ? `live ${gameClockLabel(item.period, item.clock)}` : item.status === 'FINAL' ? 'final' : gameDate(item.date, true)}${item.status === 'UPCOMING' && item.nbaMarket?.spread != null ? `. Spread ${item.home.abbr} ${item.nbaMarket.spread > 0 ? '+' : ''}${item.nbaMarket.spread}` : ''}. Open ${item.status === 'LIVE' ? 'box score' : boardView === 'simulation' ? 'simulation' : item.status === 'UPCOMING' ? 'matchups' : 'box score'}`}>{item.status === 'LIVE' ? 'Box score' : boardView === 'simulation' ? 'Simulation' : item.status === 'UPCOMING' ? 'Matchups' : 'Box score'}<ArrowRight size={13} aria-hidden="true" /></button></span>
        </div>
        </GuestMatchupSignup>
        {!guest && boardView === 'simulation' && simulations.errors[item.eventId] && <p className="feed-warning" role="status">{simulations.errors[item.eventId]}</p>}
        {[item.away, item.home].map(side => {
          const pick = teamPicks[`${item.eventId}:${side.id}`];
          return pick ? <details className="wire-game-pick" key={side.id}>
            <summary><span className="wire-team-pick-note">{pick.label}</span> #{pick.rank} breakdown<b>{pick.team}</b></summary>
            <div><GamewaireBreakdown text={pick.reason} /></div>
          </details> : null;
        })}
      </li>)}</ol>
      {!visibleGames.length && <p role="status">No NBA games match your search.</p>}
    </div>}
    {mode === 'wire' && showingDetails && <div ref={detailRef} tabIndex={-1} className="nba-detail-navigation"><button type="button" onClick={() => { if (onBackToGames) { onBackToGames(); return; } returnFocus.current = game?.id ?? null; setOpenedGameId(null); setProfile(null); }}><ChevronLeft size={16} aria-hidden="true" />{backLabel}</button>{tab !== 'simulation' && game && onOpenStatHub && <button type="button" className="nba-open-stats" onClick={() => onOpenStatHub(game.id)}>Open matchup in Stat Hub</button>}</div>}
    {!!nbaGames.length && showingDetails && <><div className="nba-wheel-heading"><strong>NBA matchups</strong><span>Drag, swipe or scroll to choose a game</span></div><ScrollRow label="NBA games · drag or scroll to choose a matchup" className="nba-game-wheel">{visibleGames.map((item) => <button type="button" key={item.id} className={`nba-game-option${game?.id === item.id ? ' is-selected' : ''}`} aria-pressed={game?.id === item.id} onClick={() => selectGame(item)}>
      <small className={item.status === 'LIVE' ? 'nba-wheel-live wire-live-clock' : undefined}>{item.status === 'LIVE' ? `LIVE · ${gameClockLabel(item.period, item.clock)}` : item.status === 'FINAL' ? 'FINAL' : gameDate(item.date, true)}</small>
      {[item.away, item.home].map((side) => <span className={item.status === 'FINAL' && side.score < (side.id === item.away.id ? item.home.score : item.away.score) ? 'is-loser' : undefined} key={side.id}><TeamAbbrMark league="nba" logo={side.logo} abbr={side.abbr} color={side.color} name={side.name} /><b>{side.abbr}</b><strong>{item.status === 'UPCOMING' ? '—' : side.score}</strong></span>)}
      <em className="nba-wheel-selection">{game?.id === item.id ? 'Viewing matchup' : 'View matchup'}</em>
    </button>)}</ScrollRow>{!visibleGames.length && <p>No matchups match your search. Player searches apply to the roster below.</p>}</>}
    {game && showingDetails && <><GuestMatchupSignup game={game} locked={mode === 'wire' && tab === 'simulation' && isLockedSimulation(game.eventId)}><div className={`nba-matchup matchup-scoreboard${tab === 'simulation' ? ' wire-simulation-scoreboard' : ''}`} style={tab === 'simulation' ? {
      '--simulation-away-color': teamMarkColor(game.away.color, '#3b82f6'),
      '--simulation-home-color': teamMarkColor(game.home.color, '#ef4444'),
    } as CSSProperties : undefined}>
      <div className={`matchup-side matchup-away${awayLost ? ' is-loser' : ''}`}>
        <TeamAbbrMark league="nba" logo={game.away.logo} large abbr={game.away.abbr} color={game.away.color} name={game.away.name} />
        <div className="matchup-identity"><strong>{onOpenTeamLog ? <button type="button" className="team-game-log-link" aria-label={`View ${game.away.name} game log`} onClick={() => onOpenTeamLog(game.away, game.seasonYear)}>{game.away.name}</button> : game.away.name}</strong><small>{game.away.record || 'Away'}</small><BackToBackBadge game={game} team={game.away} previousGames={previousGames} /></div>
        <FavoriteButton target={nbaTeamFavorite(game.away)} favorites={favorites} toggle={onToggleFavorite} />
      </div>
      <div className="nba-score matchup-score" aria-live="polite">
        <b>{tab === 'simulation' ? matchupScore && !isLockedSimulation(game.eventId) ? `${matchupScore.away} – ${matchupScore.home}` : '— – —' : upcoming ? matchupProjection ?? 'vs' : <><span className={awayLost ? 'is-loser' : undefined}>{awayScore}</span>{' – '}<span className={homeLost ? 'is-loser' : undefined}>{homeScore}</span></>}</b>
        {(tab === 'simulation' || upcoming && matchupProjection) && <small className="wire-simulation-score-label">{tab !== 'simulation' ? 'Projected score' : isLockedSimulation(game.eventId) ? 'Projected score locked' : matchupScore?.overtime ? 'Projected score · F/OT' : 'Projected score'}</small>}
        {tab !== 'simulation' && <small className={!finalScore && !upcoming ? 'wire-live-clock' : undefined}>{finalScore ? 'FINAL' : upcoming ? gameDate(game.date, true) : gameClockLabel(liveScore?.period || game.period, liveScore?.clock || game.clock)}</small>}
        {tab !== 'simulation' && !upcoming && matchupProjection && <small>Pregame sim: {matchupProjection}</small>}
      </div>
      <div className={`matchup-side matchup-home${homeLost ? ' is-loser' : ''}`}>
        <div className="matchup-identity"><strong>{onOpenTeamLog ? <button type="button" className="team-game-log-link" aria-label={`View ${game.home.name} game log`} onClick={() => onOpenTeamLog(game.home, game.seasonYear)}>{game.home.name}</button> : game.home.name}</strong><small>{game.home.record || 'Home'}</small><BackToBackBadge game={game} team={game.home} previousGames={previousGames} /></div>
        <TeamAbbrMark league="nba" logo={game.home.logo} large abbr={game.home.abbr} color={game.home.color} name={game.home.name} />
        <FavoriteButton target={nbaTeamFavorite(game.home)} favorites={favorites} toggle={onToggleFavorite} />
      </div>
    </div></GuestMatchupSignup>
      {upcoming && <PregameInjuries key={`${game.eventId}:${game.date}`} game={game} compact={tab === 'simulation'} />}
      {upcoming && game.nbaMarket?.spread != null && <div className="wire-spread-badge" aria-label="Pregame spread"><span>Spread</span><b>{game.home.abbr} {game.nbaMarket.spread > 0 ? `+${game.nbaMarket.spread}` : game.nbaMarket.spread}</b></div>}
      {game.venue && <p className="nba-note">{game.venue}</p>}
    </>}
    {mode === 'wire' && game && showingDetails && <>
      <ResourceMessage {...summary} />
      {currentSummary?.plays.length ? <LatestPlay play={currentSummary.plays[currentSummary.plays.length - 1]} game={game} /> : <p className="nba-note" role="status">{upcoming ? 'Latest play will appear when the game starts.' : summary.loading ? 'Loading data…' : 'No recent play is available yet.'}</p>}
      <div className="nba-segments wire-detail-tabs" role="group" aria-label="NBA game detail views">{([{ key: 'players', label: 'Player Box Score' }, { key: 'teams', label: 'Team Comparison' }, { key: 'plays', label: 'Play-by-Play' }, { key: 'simulation', label: 'GamewAIre Simulation' }, { key: 'firstBasket', label: 'First Basket' }] as const).map((item) => <button type="button" key={item.key} aria-pressed={tab === item.key} onClick={() => setTab(item.key)}>{item.label}</button>)}</div>
      {tab === 'simulation' && <NBAGameSimulation key={`${game.eventId}:${game.date}`} game={game} forecast={matchupForecast} error={simulations.errors[game.eventId]} onGuestRestricted={setRestrictedSimulationId} />}
      {tab === 'firstBasket' && <NBAFirstBasket key={`${game.eventId}:${game.date}:${game.home.id}:${game.away.id}`} game={game} guest={guest} />}
      {tab === 'players' && boxTeam && <><div className="sim-team-switch" role="group" aria-label="Box score team">
        {[game.away, game.home].map(side => <button type="button" key={side.id} title={side.name}
          aria-label={`${side.abbr} ${side.name}`} aria-pressed={boxTeam.id === side.id} onClick={() => setBoxTeamId(side.id)}>
          <TeamAbbrMark league="nba" logo={side.logo} abbr={side.abbr} />{side.name || side.abbr}
        </button>)}
      </div>
        {upcoming ? <><p className="nba-note">Pregame rosters · open a player for actual season statistics. Starters are not confirmed.</p><Roster key={`${boxTeam.id}:${game.seasonYear}`} team={boxTeam} season={game.seasonYear} query={query} favorites={favorites} toggle={onToggleFavorite} open={openPlayer} /></> : <PlayerBox key={boxTeam.id} team={boxTeam} box={currentSummary?.teams.find((item) => item.id === boxTeam.id)} favorites={favorites} toggle={onToggleFavorite} open={openPlayer} live={game.status === 'LIVE'} />}
      </>}
      {tab === 'teams' && (upcoming ? <PregameComparison game={game} /> : <Comparison away={game.away} home={game.home} awayStats={currentSummary?.teams.find((item) => item.id === game.away.id)?.stats ?? []} homeStats={currentSummary?.teams.find((item) => item.id === game.home.id)?.stats ?? []} />)}
      {tab === 'plays' && <PlayByPlay plays={currentSummary?.plays ?? []} game={game} upcoming={upcoming} />}
    </>}
    <p className="nba-note">Live game details refresh every 15 seconds while visible. Missing statistics display —; DNP is not zero. Enable game notifications for favorite NBA team quarter updates and league-wide player highlights.</p>
    {profile && season !== undefined && <PlayerProfile key={`${profile.player.id}:${season}`} {...profile} season={season} favorites={favorites} toggle={onToggleFavorite} close={() => setProfile(null)} />}
  </section>;
}
import NotificationBell from './NotificationBell';
import GamewaireBreakdown from './GamewaireBreakdown';
