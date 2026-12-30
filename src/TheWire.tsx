import { useEffect, useMemo, useRef, useState } from 'react';
import PregameInjuries from './PregameInjuries';
import TeamAbbrMark, { teamMarkColor } from './TeamAbbrMark';
import NFLGameSimulationPanel from './NFLGameSimulation';
import { NFLSimulationResults } from './NFLSimulationAccuracy';
import type { SimulationResultsWeek } from './NFLSimulationAccuracy';
import { useNFLBoardSimulations } from './useNFLBoardSimulations';
import { GuestMatchupSignup } from './LockedGameSimulation';
import { readGuestSimulationClaim } from './services/guestSimulation';
import { originalNFLKickoff } from './services/nflOriginalKickoff';
import { nflReceivingLeaders } from './services/nflReceivingLeaders';
import NFLTouchdownLeaders from './NFLTouchdownLeaders';
import NFLFirstTouchdown from './NFLFirstTouchdown';
import { projectedSimulationScore, selectedSimulationScenario } from '../supabase/functions/_shared/nflSimulation';
import type { NFLGameSimulation } from '../supabase/functions/_shared/nflSimulation';
import { useSwipeBack } from './useSwipeBack';
import { Activity, ArrowRight, ChevronLeft, ChevronRight, MapPin, Shield, Star, Tv } from 'lucide-react';
import type {
  FavoriteTarget,
  Game,
  NFLBoxScoreAthlete,
  NFLBoxScoreData,
  NFLBoxScoreTeam,
  NFLPlayerSeasonBoxScore,
  NFLTeamSeasonAverages,
  NFLSkillPlayer,
  NFLScoringPlay,
  Team,
} from './services/sportsData';
import {
  averageNFLPlayerSeasonCategory,
  fetchNFLBoxScore,
  fetchNFLScoringPlays,
  fetchNFLGameDetails,
  fetchNFLPlayerSeasonBoxScore,
  fetchNFLTeamSeasonAverages,
  findFeaturedNFLGame,
  getPrimetimeFullTitle,
  getPrimetimeLabel,
  isPrimetimeGame,
  gameClockLabel,
} from './services/sportsData';
import { getInterfaceScale } from './uiScale';
import { usePublicDataRevision } from './usePublicDataRevision';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';
import { readRenderSnapshot, saveRenderSnapshot, teamSnapshotKey, subscribeRenderSnapshots } from './services/renderSnapshots';
import { nflFieldPosition, type NFLLastPlay } from './services/nflSituation.ts';
import { ScoreTicker } from './ScoreTicker.tsx';
import { fetchTeamComparisonRanks, teamComparisonMetrics } from './services/teamComparisonRanks.ts';
import type { TeamComparisonRank, TeamComparisonRanks } from './services/teamComparisonRanks.ts';

import type { WireTeamPicks } from './services/wireTeamPicks';

export function NFLReceivingLeaders({ games, forecasts, guest }: { games: Parameters<typeof nflReceivingLeaders>[0]; forecasts: Parameters<typeof nflReceivingLeaders>[1]; guest: boolean }) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<{ hits?: Parameters<typeof nflReceivingLeaders>[2]; yards?: Parameters<typeof nflReceivingLeaders>[3] }>();
  const [failed, setFailed] = useState(false);
  const before = Math.min(...games.map(game => Date.parse(game.date)));
  const start = Date.parse('2026-12-24T05:00:00Z');
  const [launched, setLaunched] = useState(() => Date.now() >= start);
  const fixed = launched && before >= start;
  useEffect(() => {
    if (launched || before < start) return;
    const timer = window.setTimeout(() => { setHistory(undefined); setLaunched(true); }, Math.max(0, start - Date.now()));
    return () => window.clearTimeout(timer);
  }, [launched, before, start]);
  useEffect(() => {
    if (!open || guest || history || !Number.isFinite(before)) return;
    const controller = new AbortController();
    setFailed(false);
    const cutoff = new Date(before).toISOString();
    void import('./services/gamewireBot').then(async service => fixed
      ? { yards: await service.loadNFLYardageHistory(cutoff, controller.signal) }
      : { hits: await service.loadNFLFireHits(cutoff, controller.signal) })
      .then(result => { if (!controller.signal.aborted) setHistory(result); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [open, guest, before, history, fixed]);
  const visible = open && !guest ? history : undefined;
  const { ready, leaders, onFire } = nflReceivingLeaders(games, forecasts, visible?.hits, visible?.yards);
  return <div className="nba-slate-tools">
  <details name="nfl-slate" className="nba-simulation-leaders">
    <summary className="nba-simulation-leaders-toggle">
      <span><span className="eyebrow">THE WEEKLY TRIPLE</span><strong>Top 3 projected NFL receiving performances</strong></span>
      <i className="nba-simulation-leaders-chevron" aria-hidden="true" />
    </summary>
    <div className="nba-simulation-leaders-content">
      <p>{ready}/{games.length} game simulations available. Ranking weighs average production and conservative stat projections equally; it is not a probability.</p>
      {leaders.length ? <ol>{leaders.map(player => <li key={player.id}>
        <strong>{player.name} · {player.team}</strong> <small>{player.matchup}</small>
        <p>{Math.round(player.receptions)} REC · {Math.round(player.yards)} REC YDS · {Math.round(player.touchdowns)} REC TD</p>
      </li>)}</ol> : <p>No complete receiving projections available yet.</p>}
    </div>
  </details>
  <details name="nfl-slate" className="nba-fire-list" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary aria-label="On Fire players" title={fixed ? 'On Fire: reached this week’s projected yards in at least 8 of 10 games' : 'On Fire: at least 80% over 5 to 10 graded games'}>
      <img src="/projection-flame.svg" width="32" height="38" alt="" />
    </summary>
    <section aria-label="NFL On Fire players">
      <header className="wire-box-group-title"><h3>On Fire</h3><small>NFL</small></header>
      <p>{fixed ? 'Reached this week’s projected passing, rushing or receiving yards in at least 8 of the last 10 games played.' : 'Matched or beat the projected stat in at least 80% of the last 10 graded games, with a minimum of 5 games.'}</p>
      {guest ? <p role="status">Sign in to view On Fire players.</p>
        : !games.length ? <p role="status">No games this week.</p>
        : failed ? <p role="alert">History unavailable. Close and reopen to retry.</p>
        : !history ? <p role="status">Loading projection history...</p> : <>
          {ready < games.length && <p role="status">Updating projections: {ready} of {games.length} games ready.</p>}
          {!onFire.length && ready === games.length && <p role="status">No qualifying players this week.</p>}
          {!!onFire.length && <ul aria-label="NFL player projections">{onFire.map(player => <li key={player.id}>
            <div><strong>{player.name}</strong><small>{player.team} · {player.matchup}</small></div>
            <small>Hits/Games</small><small>Proj.</small>
            {player.stats.map(stat => <div className="nfl-fire-stat" key={stat.label}>
              <span>{stat.label}</span><b>{stat.count}/{stat.games}{fixed && <small>{stat.count * 10}%</small>}</b><b>{stat.projected}</b>
            </div>)}
          </li>)}</ul>}
        </>}
    </section>
  </details>
  </div>;
}
type TheWireProps = {
  resultsWeek?: SimulationResultsWeek;
  teamPicks?: WireTeamPicks;
  games: Game[];
  /** Shown only while no games are available: loading placeholders or a retryable error instead of an empty board. */
  scoreboardStatus?: 'loading' | 'ready' | 'error';
  onRetryScoreboard?: () => void;
  query: string;
  favorites: FavoriteTarget[];
  featuredFavoriteTeamId: string | null;
  onToggleFavorite: (favorite: FavoriteTarget) => void;
  initialGameId?: string | null;
  /** Opens this game's stats directly instead of the game board (e.g. notification links). */
  openGameId?: string | null;
  openToBoxScore?: boolean;
  onSelectGame?: (gameId: string) => void;
  onOpenStatHub?: (game: Game) => void;
  onOpenTeamLog?: (team: Team, season: number) => void;
  onBackToGames?: () => void;
  onDetailOpenChange?: (open: boolean) => void;
  backLabel?: string;
  gameListLabel?: string;
  onOpenPlayer: (player: NFLSkillPlayer, team: Team) => void;
  /** Fixed current time in ms (tests); otherwise the board checks the clock every minute. */
  now?: number;
};

function formatGameTime(game: Game) {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(game.date));
}

function kickoffTime(game: Game) {
  const time = Date.parse(game.date);
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY;
}

function compareKickoff(first: Game, second: Game) {
  const a = kickoffTime(first);
  const b = kickoffTime(second);
  if (a !== b) return a < b ? -1 : 1;
  return first.id.localeCompare(second.id);
}

type SlotLabel = { tag: string; tagClass: string; title: string; country?: string };
type GameSlot = { key: string; time: string; label: SlotLabel | null; games: Game[] };
type GameDay = { key: string; title: string; slots: GameSlot[] };

function UnionJack() {
  return (
    <>
      <rect width="60" height="30" fill="#012169" />
      <path d="M0,0 L60,30 M60,0 L0,30" stroke="#fff" strokeWidth="6" />
      <path d="M0,0 L60,30 M60,0 L0,30" stroke="#C8102E" strokeWidth="2" />
      <path d="M30,0 V30 M0,15 H60" stroke="#fff" strokeWidth="10" />
      <path d="M30,0 V30 M0,15 H60" stroke="#C8102E" strokeWidth="6" />
    </>
  );
}

const flagArt: Record<string, { width: number; height: number; art: React.ReactNode }> = {
  england: { width: 30, height: 18, art: <><rect width="30" height="18" fill="#fff" /><path d="M15,0 V18 M0,9 H30" stroke="#CE1124" strokeWidth="4" /></> },
  'united kingdom': { width: 60, height: 30, art: <UnionJack /> },
  germany: { width: 30, height: 18, art: <><rect width="30" height="6" fill="#000" /><rect y="6" width="30" height="6" fill="#DD0000" /><rect y="12" width="30" height="6" fill="#FFCE00" /></> },
  mexico: { width: 28, height: 16, art: <><rect width="28" height="16" fill="#fff" /><rect width="9.33" height="16" fill="#006847" /><rect x="18.67" width="9.33" height="16" fill="#CE1126" /><circle cx="14" cy="8" r="2.4" fill="#8C5A2B" /></> },
  brazil: { width: 30, height: 21, art: <><rect width="30" height="21" fill="#009C3B" /><path d="M15,2.5 L27.5,10.5 L15,18.5 L2.5,10.5 Z" fill="#FFDF00" /><circle cx="15" cy="10.5" r="4.2" fill="#002776" /></> },
  ireland: { width: 30, height: 15, art: <><rect width="10" height="15" fill="#169B62" /><rect x="10" width="10" height="15" fill="#fff" /><rect x="20" width="10" height="15" fill="#FF883E" /></> },
  spain: { width: 30, height: 20, art: <><rect width="30" height="20" fill="#AA151B" /><rect y="5" width="30" height="10" fill="#F1BF00" /></> },
  france: { width: 30, height: 20, art: <><rect width="10" height="20" fill="#0055A4" /><rect x="10" width="10" height="20" fill="#fff" /><rect x="20" width="10" height="20" fill="#EF4135" /></> },
  australia: { width: 60, height: 30, art: <><rect width="60" height="30" fill="#012169" /><svg width="30" height="15" viewBox="0 0 60 30"><UnionJack /></svg><circle cx="15" cy="23" r="3" fill="#fff" /><circle cx="45" cy="6" r="1.6" fill="#fff" /><circle cx="39" cy="14" r="1.6" fill="#fff" /><circle cx="51" cy="12" r="1.6" fill="#fff" /><circle cx="45" cy="25" r="1.8" fill="#fff" /></> },
  canada: { width: 30, height: 15, art: <><rect width="30" height="15" fill="#fff" /><rect width="7.5" height="15" fill="#D80621" /><rect x="22.5" width="7.5" height="15" fill="#D80621" /><path d="M15,3 L17.5,7.5 L15,12 L12.5,7.5 Z" fill="#D80621" /></> },
};
const flagAliases: Record<string, string> = { uk: 'united kingdom', 'great britain': 'united kingdom', scotland: 'united kingdom', wales: 'united kingdom' };

function CountryFlag({ country }: { country: string }) {
  const normalized = country.trim().toLowerCase();
  const flag = flagArt[flagAliases[normalized] ?? normalized];
  if (!flag) return <span className="wire-flag wire-flag-generic" aria-hidden="true">🌍</span>;
  return (
    <svg className="wire-flag" viewBox={`0 0 ${flag.width} ${flag.height}`} style={{ aspectRatio: `${flag.width} / ${flag.height}` }} aria-hidden="true" focusable="false">
      {flag.art}
    </svg>
  );
}

function internationalVenue(game: Game): { country: string; city?: string } | null {
  const country = game.venueCountry?.trim();
  if (!country || /^(usa|us|united states( of america)?)$/i.test(country)) return null;
  return { country, city: game.venueCity };
}

function slotLabel(game: Game): SlotLabel | null {
  const international = internationalVenue(game);
  if (international) {
    return { tag: 'INTL', tagClass: 'tag-intl', title: `International Series · ${international.city ?? international.country}`, country: international.country };
  }
  const primetime = getPrimetimeLabel(game);
  return primetime ? { tag: primetime, tagClass: `tag-${primetime.toLowerCase()}`, title: getPrimetimeFullTitle(primetime) } : null;
}

const easternParts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});

function easternDay(time: number) {
  const parts = Object.fromEntries(easternParts.formatToParts(new Date(time)).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday, hour: Number(parts.hour) };
}

function spotlightPrimetimeGames(games: Game[], now: number): Game[] {
  // Keep the spotlight on the football day until 2 AM Eastern.
  const shifted = easternDay(now - 2 * 60 * 60 * 1000);
  const label = shifted.weekday === 'Mon' && shifted.hour >= 4 ? 'MNF'
    : shifted.weekday === 'Sun' && shifted.hour >= 14 ? 'SNF' : null;
  if (!label) return [];
  const sameDay = games.flatMap((game) => {
    const kickoff = kickoffTime(game);
    if (!Number.isFinite(kickoff)) return [];
    const start = easternDay(kickoff);
    return start.date === shifted.date ? [{ game, hour: start.hour }] : [];
  });
  if (label === 'SNF') {
    const afternoon = sameDay.filter(({ hour }) => hour >= 16 && hour < 19);
    if (afternoon.length === 0 || afternoon.some(({ game }) => game.status !== 'FINAL')) return [];
  }
  return sameDay.map(({ game }) => game).filter((game) => getPrimetimeLabel(game) === label);
}

function groupGamesByDay(games: Game[]): GameDay[] {
  const days: GameDay[] = [];
  for (const game of games) {
    const known = Number.isFinite(kickoffTime(game));
    const dayTitle = known
      ? new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric' }).format(new Date(game.date))
      : 'Kickoff TBD';
    let day = days[days.length - 1];
    if (day?.key !== dayTitle) {
      day = { key: dayTitle, title: dayTitle, slots: [] };
      days.push(day);
    }
    const label = known ? slotLabel(game) : null;
    const time = known ? formatGameTime(game) : '';
    const slotKey = `${time}:${label?.title ?? ''}`;
    const slot = day.slots[day.slots.length - 1];
    if (slot?.key === slotKey) slot.games.push(game);
    else day.slots.push({ key: slotKey, time, label, games: [game] });
  }
  return days;
}

function parseStatNumber(val: string): number | null {
  if (!val || val === '--') return null;
  if (val.includes('-')) {
    const parts = val.split('-');
    const first = Number.parseFloat(parts[0]);
    return Number.isFinite(first) ? first : null;
  }
  if (val.includes('/')) {
    const parts = val.split('/');
    const first = Number.parseFloat(parts[0]);
    return Number.isFinite(first) ? first : null;
  }
  if (val.includes(':')) {
    const [min, sec] = val.split(':').map(Number);
    return Number.isFinite(min) ? min * 60 + (sec || 0) : null;
  }
  const clean = Number.parseFloat(val.replace(/,/g, ''));
  return Number.isFinite(clean) ? clean : null;
}

function parseHex(hex?: string): { r: number; g: number; b: number } | null {
  if (!hex) return null;
  let c = hex.trim().replace(/^#/, '');
  if (c.length === 3) c = c.split('').map((x) => x + x).join('');
  if (c.length !== 6) return null;
  const num = Number.parseInt(c, 16);
  if (Number.isNaN(num)) return null;
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgbToHsl(r: number, g: number, b: number) {
  const normR = r / 255;
  const normG = g / 255;
  const normB = b / 255;
  const max = Math.max(normR, normG, normB);
  const min = Math.min(normR, normG, normB);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case normR: h = (normG - normB) / d + (normG < normB ? 6 : 0); break;
      case normG: h = (normB - normR) / d + 2; break;
      case normB: h = (normR - normG) / d + 4; break;
    }
    h *= 60;
  }
  return { h, s, l };
}

function isWhiteOrNearWhite(hex?: string): boolean {
  const rgb = parseHex(hex);
  if (!rgb) return false;
  return rgb.r > 220 && rgb.g > 220 && rgb.b > 220;
}

function areColorsSimilar(color1?: string, color2?: string): boolean {
  const rgb1 = parseHex(color1);
  const rgb2 = parseHex(color2);
  if (!rgb1 || !rgb2) return false;

  const dist = Math.hypot(rgb1.r - rgb2.r, rgb1.g - rgb2.g, rgb1.b - rgb2.b);
  if (dist < 75) return true;

  const hsl1 = rgbToHsl(rgb1.r, rgb1.g, rgb1.b);
  const hsl2 = rgbToHsl(rgb2.r, rgb2.g, rgb2.b);

  if (hsl1.l < 0.22 && hsl2.l < 0.22) return true;

  if (hsl1.s > 0.15 && hsl2.s > 0.15 && hsl1.l > 0.08 && hsl2.l > 0.08) {
    let diff = Math.abs(hsl1.h - hsl2.h);
    if (diff > 180) diff = 360 - diff;
    if (diff <= 40) return true;
    if ((hsl1.h >= 175 && hsl1.h <= 260) && (hsl2.h >= 175 && hsl2.h <= 260)) return true;
    const isRed1 = hsl1.h >= 340 || hsl1.h <= 25;
    const isRed2 = hsl2.h >= 340 || hsl2.h <= 25;
    if (isRed1 && isRed2) return true;
    if ((hsl1.h >= 75 && hsl1.h <= 165) && (hsl2.h >= 75 && hsl2.h <= 165)) return true;
  }
  return false;
}

function ScoringPlays({ game }: { game: Game }) {
  const [plays, setPlays] = useState<NFLScoringPlay[] | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    const load = async () => {
      try {
        const data = await fetchNFLScoringPlays(game, controller.signal);
        if (controller.signal.aborted) return;
        setPlays(data);
        setError('');
      } catch (cause) {
        if (controller.signal.aborted) return;
        console.error('Could not load NFL scoring plays', game.eventId, cause);
        setError('Scoring plays could not refresh. Previously loaded plays remain visible. Retry or wait for the next update.');
      }
      if (!controller.signal.aborted && game.status === 'LIVE') timer = window.setTimeout(() => { void load(); }, 30000);
    };
    void load();
    return () => { controller.abort(); if (timer !== undefined) window.clearTimeout(timer); };
  }, [game.eventId, game.feedPath, game.status, retry]);
  const periods = [...new Set(plays?.map(play => play.period) ?? [])].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
  const periodLabel = (period: number | undefined) => period ? period > 4 ? `Overtime${period > 5 ? ` ${period - 4}` : ''}` : `Quarter ${period}` : 'Quarter unavailable';
  return <section className="wire-scoring-plays" aria-label="Scoring plays">
    <header><h3>Scoring plays</h3><span>{game.status === 'LIVE' ? 'Updates every 30s' : 'Final scoring summary'}</span></header>
    {error && <p role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p>}
    {!plays && !error && <p role="status">Loading scoring plays…</p>}
    {plays?.length === 0 && <p>No scoring plays reported yet.</p>}
    {periods.map(period => <section className="wire-scoring-quarter" key={period ?? 'unknown'} aria-label={periodLabel(period)}>
      <h4><b>{periodLabel(period)}</b><small>{plays?.filter(play => play.period === period).length} scoring plays</small></h4>
      <ol>{plays?.filter(play => play.period === period).map(play => {
      const team = [game.away, game.home].find(side => side.id === play.teamId);
      return <li key={play.id}>
        <div className="wire-scoring-play-meta"><b>{play.type.toUpperCase()}</b><span><time>{play.clock || 'Clock unavailable'}</time>{team ? ` · ${team.abbr}` : ''}</span></div>
        <p>{play.text}</p>
        <small>{game.away.abbr} {play.awayScore ?? '—'} – {play.homeScore ?? '—'} {game.home.abbr}</small>
      </li>;
    })}</ol></section>)}
  </section>;
}

function LatestPlay({ play, game }: { play: NFLLastPlay; game: Game }) {
  const team = play.teamId === game.away.id ? game.away : play.teamId === game.home.id ? game.home : null;
  const text = play.text.replace(/^(\([^)]*\)\s*)+/, '').replace(/([.)])(?=[A-Z]{2,})/g, '$1 ');
  const scoring = play.scoreValue > 0 || /touchdown/i.test(play.type ?? '');
  const meta = [play.type, play.yards !== null && play.yards !== 0 && !/kickoff|punt|timeout|end /i.test(play.type ?? '') ? `${play.yards > 0 ? '+' : ''}${play.yards} yds` : null].filter(Boolean).join(' \u00b7 ');
  return (
    <section className={`wire-latest-play${scoring ? ' is-scoring' : ''}`} aria-label="Latest play" aria-live="polite">
      <div className="wire-latest-play-head">
        <span className="wire-latest-play-label"><i aria-hidden="true" />Latest play</span>
        {meta && <span className="wire-latest-play-type">{meta}</span>}
      </div>
      <div className="wire-latest-play-body" key={play.id ?? play.text}>
        {team && <TeamAbbrMark league="nfl" logo={team.logo} className="wire-latest-play-team" abbr={team.abbr} color={team.color} name={team.name} />}
        <p>{text}</p>
      </div>
      {play.drive && <small className="wire-latest-play-drive">{team ? `${team.abbr} drive` : 'Drive'}: {play.drive}</small>}
    </section>
  );
}

export default function TheWire({ games, resultsWeek, teamPicks = {}, scoreboardStatus = 'ready', onRetryScoreboard, query, favorites, featuredFavoriteTeamId, onToggleFavorite, initialGameId, openGameId, openToBoxScore = false, onSelectGame, onOpenStatHub, onOpenTeamLog, onBackToGames, onDetailOpenChange, backLabel = 'All games', gameListLabel = 'NFL GAMES · THIS WEEK', onOpenPlayer, now }: TheWireProps) {
  const nflGames = useMemo(() => games.filter((g) => g.sport === 'Football').sort(compareKickoff), [games]);
  const userSelectedRef = useRef(false);
  const openRequest = openGameId && nflGames.some((g) => g.id === openGameId) ? openGameId : null;

  // Auto-select: prioritize live primetime games (TNF, SNF, MNF), then any live game
  const initialAutoGame = findFeaturedNFLGame(nflGames, featuredFavoriteTeamId, initialGameId);

  const [selectedGameId, setSelectedGameId] = useState<string>(
    openRequest ?? (initialGameId && nflGames.some((g) => g.id === initialGameId) ? initialGameId : initialAutoGame?.id ?? nflGames[0]?.id ?? '')
  );
  const [detailOpen, setDetailOpen] = useState(!!openRequest);
  const boardRef = useRef<HTMLDivElement>(null);
  const returnToGameRef = useRef<string | null>(null);
  const [selectedTeamSide, setSelectedTeamSide] = useState<'away' | 'home'>('away');
  const [pregameView, setPregameView] = useState<'stats' | 'simulation' | 'touchdowns' | 'firstTouchdown'>(() => openToBoxScore || nflGames.some(game => game.status === 'LIVE') ? 'stats' : 'simulation');
  const hasLiveGames = nflGames.some(game => game.status === 'LIVE');
  const hadLiveGames = useRef(hasLiveGames);
  const [resultsOpen, setResultsOpen] = useState(false);
  const forecastGames = nflGames.map(game => {
    const kickoff = originalNFLKickoff(game);
    return kickoff ? { ...game, date: kickoff } : game;
  });
  const guest = typeof localStorage !== 'undefined' && localStorage.getItem('gamewire-guest-mode') === 'true';
  const [restrictedSimulationId, setRestrictedSimulationId] = useState<string>();
  const claimedSimulationId = guest ? readGuestSimulationClaim('NFL') : null;
  const isLockedSimulation = (eventId: string) => guest && (eventId === restrictedSimulationId || !!claimedSimulationId && eventId !== claimedSimulationId);
  const { simulations: boardSimulations, errors: simulationErrors, rememberSimulation } = useNFLBoardSimulations(forecastGames, !guest && (pregameView === 'simulation' || pregameView === 'touchdowns') && !detailOpen && !resultsOpen);
  const [subTab, setSubTab] = useState<'boxscore' | 'teamStats' | 'simulation' | 'firstTouchdown'>(() =>
    pregameView === 'simulation' && nflGames.find(game => game.id === selectedGameId)?.status !== 'LIVE' ? 'simulation' : 'boxscore'
  );
  useEffect(() => {
    if (hasLiveGames && !hadLiveGames.current) {
      setPregameView(view => view === 'touchdowns' || view === 'firstTouchdown' ? view : 'stats');
      setResultsOpen(false);
      setSubTab(tab => tab === 'firstTouchdown' ? tab : 'boxscore');
    }
    hadLiveGames.current = hasLiveGames;
  }, [hasLiveGames]);
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [playerStatMode, setPlayerStatMode] = useState<'total' | 'average'>('total');
  const [loadedBoxScore, setBoxScore] = useState<NFLBoxScoreData | null>(null);
  const [loadedPlayerAverages, setPlayerAverages] = useState<{ gameId: string; data: NFLPlayerSeasonBoxScore; players: NFLSkillPlayer[] } | null>(null);
  const [playerAveragesLoading, setPlayerAveragesLoading] = useState(false);
  const [playerAveragesFailed, setPlayerAveragesFailed] = useState(false);
  const [playerAveragesRetry, setPlayerAveragesRetry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [foregroundRevision, setForegroundRevision] = useState(0);
  useEffect(() => subscribeForegroundRefresh(() => setForegroundRevision((value) => value + 1)), []);
  const [failed, setFailed] = useState(false);
  const [loadedSeasonAverages, setSeasonAverages] = useState<{ gameId: string; teams: NFLTeamSeasonAverages[] } | null>(null);
  const [averagesLoading, setAveragesLoading] = useState(false);
  const [averagesFailed, setAveragesFailed] = useState(false);
  const [averagesRetry, setAveragesRetry] = useState(0);
  const [loadedRanks, setLoadedRanks] = useState<TeamComparisonRanks | null>(null);
  const [ranksLoading, setRanksLoading] = useState(false);
  const [ranksError, setRanksError] = useState('');
  const [ranksRetry, setRanksRetry] = useState(0);
  const savedRevision = usePublicDataRevision('sports');

  // Wheel drag ref
  const wheelRef = useRef<HTMLDivElement>(null);
  const dragState = useRef({ pointerId: null as number | null, startX: 0, startScrollLeft: 0, moved: false });

  // Select game helper
  const selectGame = (gameId: string) => {
    userSelectedRef.current = true;
    setSelectedGameId(gameId);
    if (nflGames.find(game => game.id === gameId)?.status === 'LIVE') setSubTab('boxscore');
    else if (pregameView === 'simulation') setSubTab('simulation');
    else if (nflGames.find(game => game.id === gameId)?.status === 'UPCOMING' || subTab === 'simulation' || subTab === 'firstTouchdown') setSubTab('boxscore');
    onSelectGame?.(gameId);
  };

  const openGame = (gameId: string) => {
    selectGame(gameId);
    setDetailOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const closeGame = () => {
    if (onBackToGames) { onBackToGames(); return; }
    returnToGameRef.current = selectedGameId;
    setDetailOpen(false);
  };
  const detailRef = useSwipeBack<HTMLDivElement>(closeGame, detailOpen);
  useEffect(() => { onDetailOpenChange?.(detailOpen); }, [detailOpen, onDetailOpenChange]);
  useEffect(() => {
    if (!detailOpen || !detailRef.current) return;
    const frame = requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [detailOpen, detailRef]);

  useEffect(() => {
    if (!openRequest) return;
    userSelectedRef.current = true;
    setSelectedGameId(openRequest);
    setResultsOpen(false);
    const showSimulation = !openToBoxScore && (window.location?.hash.endsWith('/simulation')
      || pregameView === 'simulation' && nflGames.find(game => game.id === openRequest)?.status !== 'LIVE');
    setSubTab(showSimulation ? 'simulation' : 'boxscore');
    setDetailOpen(true);
  }, [openRequest, openToBoxScore]);

  // Return the reader to the card they opened when they come back to the board
  useEffect(() => {
    const gameId = returnToGameRef.current;
    if (detailOpen || !gameId) return;
    returnToGameRef.current = null;
    boardRef.current?.querySelector(`[data-game-id="${CSS.escape(gameId)}"]`)?.scrollIntoView({ block: 'center' });
  }, [detailOpen]);

  // When initialGameId prop changes (e.g. user clicked on a specific game card)
  useEffect(() => {
    if (detailOpen) return;
    if (initialGameId && nflGames.some((g) => g.id === initialGameId)) {
      userSelectedRef.current = true;
      setSelectedGameId(initialGameId);
    }
  }, [initialGameId, nflGames, detailOpen]);

  // Update selectedGameId if list changes or live primetime game is active
  useEffect(() => {
    if (nflGames.length === 0) return;

    if (!userSelectedRef.current) {
      const bestGame = findFeaturedNFLGame(nflGames, featuredFavoriteTeamId);
      if (bestGame && (bestGame.status === 'LIVE' || !nflGames.some((g) => g.id === selectedGameId))) {
        setSelectedGameId(bestGame.id);
        return;
      }
    }

    if (!nflGames.some((g) => g.id === selectedGameId)) {
      const fallback = findFeaturedNFLGame(nflGames, featuredFavoriteTeamId) ?? nflGames[0];
      setSelectedGameId(fallback.id);
    }
  }, [games, nflGames, selectedGameId, featuredFavoriteTeamId]);

  const selectedGame = nflGames.find((g) => g.id === selectedGameId) ?? nflGames[0];
  const currentBoardForecast = selectedGame ? boardSimulations[selectedGame.eventId] : undefined;
  const selectedOriginalKickoff = selectedGame && (originalNFLKickoff(selectedGame)
    ?? (currentBoardForecast?.status === 'ready' && Date.parse(currentBoardForecast.kickoff) !== Date.parse(selectedGame.date)
      && Date.parse(currentBoardForecast.forecastAt ?? '') < Date.parse(selectedGame.date) ? currentBoardForecast.kickoff : undefined));
  useEffect(() => {
    if ((pregameView === 'touchdowns' || pregameView === 'firstTouchdown') && !detailOpen && !resultsOpen && resultsWeek?.selected === null
      && resultsWeek.current && resultsWeek.current < 18 && !resultsWeek.loading && !resultsWeek.error
      && nflGames.length && nflGames.every(game => game.status === 'FINAL')) {
      resultsWeek.onChange(resultsWeek.current + 1);
    }
  }, [pregameView, detailOpen, resultsOpen, resultsWeek, nflGames, now]);
  const changePregameView = (view: typeof pregameView) => {
    setResultsOpen(false);
    setPregameView(view);
    setSubTab(view === 'simulation' ? 'simulation' : 'boxscore');
  };
  const pregameToggle = <section className="wire-pregame-mode" aria-label="NFL pregame display">
    <div className="wire-nfl-pregame-views" role="group" aria-label="NFL pregame view">
      <button type="button" aria-pressed={!resultsOpen && pregameView === 'stats'} onClick={() => changePregameView('stats')}>Matchups</button>
      <button type="button" className="wire-simulation-toggle" aria-pressed={!resultsOpen && pregameView === 'simulation'} onClick={() => changePregameView('simulation')}>GamewAIre simulations</button>
      <button type="button" className="wire-td-toggle" aria-pressed={!resultsOpen && pregameView === 'touchdowns'} onClick={() => changePregameView('touchdowns')}>Top Projected TD Scorers</button>
      <button type="button" className="wire-first-td-toggle" aria-pressed={!resultsOpen && pregameView === 'firstTouchdown'} onClick={() => changePregameView('firstTouchdown')}>Top Projected 1st TD Scorers</button>
      <button type="button" aria-pressed={resultsOpen} onClick={() => { setResultsOpen(true); setDetailOpen(false); }}>Simulation Results</button>
    </div>
  </section>;
  const selectedPrimetime = selectedGame ? getPrimetimeLabel(selectedGame) : null;
  const selectedIntl = selectedGame ? internationalVenue(selectedGame) : null;
  const livePrimetimeGame = nflGames.find((g) => g.status === 'LIVE' && isPrimetimeGame(g))
    ?? nflGames.find((g) => g.status === 'LIVE');
  const searchQuery = query.trim().toLowerCase();

  const matchesSearch = (g: Game) => (
      g.away.name.toLowerCase().includes(searchQuery)
      || g.away.abbr.toLowerCase().includes(searchQuery)
      || g.home.name.toLowerCase().includes(searchQuery)
      || g.home.abbr.toLowerCase().includes(searchQuery)
  );
  const matchingGame = searchQuery ? nflGames.find(matchesSearch) : undefined;
  const matchingGameId = matchingGame?.id;
  const [clockNow, setClockNow] = useState(() => now ?? Date.now());
  useEffect(() => {
    if (now !== undefined) return;
    const timer = window.setInterval(() => setClockNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [now]);
  const boardNow = now ?? clockNow;
  const { spotlightGames, boardDays } = useMemo(() => {
    const visible = searchQuery ? nflGames.filter(matchesSearch) : nflGames;
    const spotlight = spotlightPrimetimeGames(nflGames, boardNow).filter((game) => visible.includes(game));
    return {
      spotlightGames: spotlight,
      boardDays: groupGamesByDay(visible.filter((game) => !spotlight.includes(game))),
    };
  }, [nflGames, searchQuery, boardNow]);
  const spotlightLabel = spotlightGames[0] && getPrimetimeLabel(spotlightGames[0]);
  useEffect(() => {
    if (!matchingGameId || !detailOpen) return;
    userSelectedRef.current = true;
    setSelectedGameId(matchingGameId);
    onSelectGame?.(matchingGameId);
  }, [searchQuery, matchingGameId, onSelectGame, detailOpen]);
  useEffect(() => {
    wheelRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedGameId, detailOpen]);

  const isLive = selectedGame?.status === 'LIVE';
  const eventId = selectedGame?.eventId;
  const feedPath = selectedGame?.feedPath;
  const seasonYear = selectedGame?.seasonYear;
  const selectedGameRef = useRef(selectedGame);
  selectedGameRef.current = selectedGame;
  const isUpcoming = selectedGame?.status === 'UPCOMING';
  const restrictedSimulation = subTab === 'simulation' && !!selectedGame && isLockedSimulation(selectedGame.eventId);
  const categoryFilters = ['All', 'Offense', 'Defense', 'Special Teams'];
  const activeCategoryFilter = isUpcoming ? 'All' : categoryFilter;
  const awayTeamId = selectedGame?.away.id;
  const homeTeamId = selectedGame?.home.id;
  const activeTeamId = selectedTeamSide === 'away' ? awayTeamId : homeTeamId;
  const activeTeamName = selectedTeamSide === 'away' ? selectedGame?.away.name : selectedGame?.home.name;
  const [boxSnapshotRevision, setBoxSnapshotRevision] = useState(0);
  useEffect(() => {
    if (!eventId || !feedPath) return;
    const saved = readRenderSnapshot('box', `${feedPath}:${eventId}`);
    if (saved) setBoxScore(saved);
    let previous = JSON.stringify(saved);
    return subscribeRenderSnapshots(() => {
      const snapshot = readRenderSnapshot('box', `${feedPath}:${eventId}`);
      const next = JSON.stringify(snapshot);
      if (next !== previous) {
        previous = next;
        if (snapshot) setBoxScore(snapshot);
        setBoxSnapshotRevision((value) => value + 1);
      }
    }, { kind: 'box', key: `${feedPath}:${eventId}` });
  }, [eventId, feedPath]);
  const savedDisplay = useMemo(() => {
    if (!eventId || !feedPath || !seasonYear || !activeTeamId || !awayTeamId || !homeTeamId) return null;
    const players = readRenderSnapshot('players', teamSnapshotKey(feedPath, activeTeamId, seasonYear));
    const teams = [awayTeamId, homeTeamId].flatMap((id) => {
      const team = readRenderSnapshot('team', teamSnapshotKey(feedPath, id, seasonYear));
      return team ? [team] : [];
    });
    return {
      box: readRenderSnapshot('box', `${feedPath}:${eventId}`),
      players: players ? { gameId: eventId, ...players } : null,
      teams: teams.length === 2 ? { gameId: eventId, teams } : null,
    };
  }, [eventId, feedPath, seasonYear, activeTeamId, awayTeamId, homeTeamId, savedRevision, boxSnapshotRevision, detailOpen]);
  const boxScore = loadedBoxScore?.eventId === eventId ? loadedBoxScore : savedDisplay?.box ?? null;
  const playerAverages = loadedPlayerAverages && loadedPlayerAverages.gameId === eventId && loadedPlayerAverages.data.teamId === activeTeamId
    ? loadedPlayerAverages : savedDisplay?.players ?? null;
  const seasonAverages = loadedSeasonAverages?.gameId === eventId ? loadedSeasonAverages : savedDisplay?.teams ?? null;
  const seasonRanks = loadedRanks?.season === seasonYear ? loadedRanks
    : feedPath && seasonYear ? readRenderSnapshot('teamRanks', `${feedPath}:${seasonYear}`) : null;

  useEffect(() => {
    if (!detailOpen || !isUpcoming || !feedPath || !seasonYear) return;
    let active = true;
    setRanksLoading(true); setRanksError('');
    void fetchTeamComparisonRanks(feedPath, seasonYear).then((data) => {
      if (!active) return;
      saveRenderSnapshot('teamRanks', `${feedPath}:${seasonYear}`, data);
      setLoadedRanks(data); setRanksLoading(false);
      if (data.teams.some((team) => teamComparisonMetrics.some(({ key }) => team.ranks[key] === null))) {
        setRanksError('Some NFL ranks are unavailable because league statistics are incomplete. Retry to check for updated data.');
      }
    }).catch((cause: unknown) => {
      if (!active) return;
      console.error('Could not load NFL team comparison ranks', cause);
      setRanksError('Could not refresh NFL ranks. Saved ranks remain visible when available.');
      setRanksLoading(false);
    });
    return () => { active = false; };
  }, [detailOpen, isUpcoming, feedPath, seasonYear, ranksRetry]);

  useEffect(() => {
    setAveragesFailed(false);
    if (!detailOpen || !isUpcoming || !eventId || !feedPath || !seasonYear || !awayTeamId || !homeTeamId) {
      setAveragesLoading(false);
      return;
    }
    const controller = new AbortController();
    setAveragesLoading(seasonAverages?.gameId !== eventId);
    void Promise.all([awayTeamId, homeTeamId].map((teamId) =>
      fetchNFLTeamSeasonAverages(feedPath, teamId, seasonYear, controller.signal)
    )).then((teams) => {
      if (!controller.signal.aborted) {
        setSeasonAverages({ gameId: eventId, teams });
        setAveragesLoading(false);
      }
    }).catch(() => {
      if (!controller.signal.aborted) {
        setAveragesFailed(true);
        setAveragesLoading(false);
      }
    });
    return () => controller.abort();
  }, [detailOpen, isUpcoming, eventId, feedPath, seasonYear, awayTeamId, homeTeamId, averagesRetry, savedRevision]);

  // Load box score for the selected game
  useEffect(() => {
    if (!detailOpen || !eventId || !feedPath) {
      setLoading(false);
      return undefined;
    }

    let current = true;
    const controller = new AbortController();

    const loadData = async (isPoll = false) => {
      if (!isPoll) {
        setLoading(!boxScore);
        setFailed(false);
      }
      try {
        const current_game = selectedGameRef.current;
        const data = await fetchNFLBoxScore(feedPath, eventId, controller.signal, current_game?.eventId === eventId ? current_game : undefined);
        if (current) {
          setBoxScore(data);
          setFailed(false);
          setLoading(false);
        }
      } catch {
        if (current && !controller.signal.aborted && !isPoll) {
          setFailed(true);
          setLoading(false);
        }
      }
    };

    void loadData();

    // Poll live games every 15s
    let intervalId: number | undefined;
    if (isLive) {
      intervalId = window.setInterval(() => {
        void loadData(true);
      }, 15_000);
    }

    return () => {
      current = false;
      controller.abort();
      if (intervalId) window.clearInterval(intervalId);
    };
  }, [detailOpen, eventId, feedPath, isLive, savedRevision, foregroundRevision]);

  useEffect(() => {
    setPlayerAveragesFailed(false);
    if (!detailOpen || !isUpcoming || subTab !== 'boxscore' || !eventId || !feedPath || !seasonYear || !activeTeamId || !activeTeamName) {
      setPlayerAveragesLoading(false);
      return;
    }
    const controller = new AbortController();
    setPlayerAveragesLoading(playerAverages?.gameId !== eventId || playerAverages.data.teamId !== activeTeamId);
    void fetchNFLGameDetails(feedPath, eventId, seasonYear, [{ id: activeTeamId, name: activeTeamName }], controller.signal)
      .then((details) => {
        controller.signal.throwIfAborted();
        const players = details.teamForms.find((team) => team.teamId === activeTeamId)?.skillPlayers ?? [];
        if (!players.length) throw new Error('Player roster is unavailable; retaining any saved totals.');
        return fetchNFLPlayerSeasonBoxScore(feedPath, activeTeamId, seasonYear, players, controller.signal)
          .then((data) => ({ data, players }));
      }).then(({ data, players }) => {
      if (!controller.signal.aborted) {
        if (playerAverages && (data.failedPlayers > 0 || !data.categories.length)) {
          throw new Error('Player totals refresh is incomplete; retaining saved totals.');
        }
        setPlayerAverages({ gameId: eventId, data, players });
        setPlayerAveragesLoading(false);
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        console.error('Could not refresh player season totals', error);
        setPlayerAveragesFailed(true);
        setPlayerAveragesLoading(false);
      }
    });
    return () => controller.abort();
  }, [detailOpen, isUpcoming, subTab, eventId, feedPath, seasonYear, activeTeamId, activeTeamName, playerAveragesRetry, savedRevision]);

  // Wheel horizontal drag handlers
  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragState.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: event.currentTarget.scrollLeft,
      moved: false,
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragState.current;
    if (drag.pointerId !== event.pointerId) return;
    const distance = event.clientX - drag.startX;
    if (Math.abs(distance) > 6) {
      if (!drag.moved) {
        drag.moved = true;
        event.currentTarget.classList.add('is-dragging');
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // ignore
        }
      }
      const strip = event.currentTarget;
      const scale = getInterfaceScale(strip);
      strip.scrollLeft = drag.startScrollLeft - distance / scale;
      event.preventDefault();
    }
  };

  const finishPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragState.current;
    if (drag.pointerId !== event.pointerId) return;
    drag.pointerId = null;
    event.currentTarget.classList.remove('is-dragging');
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // ignore
      }
    }
    window.setTimeout(() => {
      drag.moved = false;
    }, 50);
  };

  const awayBoxTeam: NFLBoxScoreTeam | undefined = boxScore?.teams.find((team) => team.id === awayTeamId);
  const homeBoxTeam: NFLBoxScoreTeam | undefined = boxScore?.teams.find((team) => team.id === homeTeamId);
  const finalScore = selectedGame?.status === 'FINAL' || boxScore?.isFinal === true;
  const awayScore = awayBoxTeam?.score ?? selectedGame?.away.score;
  const homeScore = homeBoxTeam?.score ?? selectedGame?.home.score;
  const selectedForecast = boardSimulations[selectedGame?.eventId ?? ''];
  const [detailForecast, setDetailForecast] = useState<NFLGameSimulation | null>(null);
  const originalKickoff = selectedGame && (originalNFLKickoff(selectedGame)
    ?? (selectedForecast?.status === 'ready' && Date.parse(selectedForecast.kickoff) !== Date.parse(selectedGame.date)
      && Date.parse(selectedForecast.forecastAt ?? '') < Date.parse(selectedGame.date) ? selectedForecast.kickoff : undefined));
  const matchingDetailForecast = detailForecast?.eventId === selectedGame?.eventId
    && Date.parse(detailForecast?.kickoff ?? '') === Date.parse(originalKickoff || selectedGame?.date || '') ? detailForecast : null;
  const headerForecast = matchingDetailForecast ?? (Date.parse(selectedForecast?.kickoff ?? '') === Date.parse(originalKickoff || selectedGame?.date || '') ? selectedForecast : undefined);
  const simulationScore = subTab === 'simulation' && headerForecast?.status === 'ready'
    ? projectedSimulationScore(selectedSimulationScenario(headerForecast)) : undefined;
  const awayLost = subTab !== 'simulation' && finalScore && awayScore !== undefined && homeScore !== undefined && awayScore < homeScore;
  const homeLost = subTab !== 'simulation' && finalScore && awayScore !== undefined && homeScore !== undefined && homeScore < awayScore;
  const activeBoxTeam = selectedTeamSide === 'away' ? awayBoxTeam : homeBoxTeam;
  const activeGameTeam: Team | undefined = selectedGame ? (selectedTeamSide === 'away' ? selectedGame.away : selectedGame.home) : undefined;

  // Periods calculation for linescore
  const periodCount = Math.max(
    4,
    awayBoxTeam?.linescores.length ?? 0,
    homeBoxTeam?.linescores.length ?? 0
  );
  const periods = Array.from({ length: periodCount }, (_, i) => i);

  // Filter categories
  const currentPlayerAverages = playerAverages && playerAverages.gameId === eventId && playerAverages.data.teamId === activeTeamId
    ? playerAverages.data : null;
  const categoriesToDisplay = (isUpcoming ? currentPlayerAverages?.categories ?? [] : activeBoxTeam?.categories ?? []).map((sourceCategory) => {
    const category = isUpcoming && playerStatMode === 'average' ? averageNFLPlayerSeasonCategory(sourceCategory) : sourceCategory;
    if (selectedGame?.status === 'FINAL' && ['passing', 'rushing', 'receiving'].includes(category.name)) {
      const yards = category.labels.indexOf('YDS');
      return yards < 0 ? category : { ...category, athletes: category.athletes.filter((athlete) => String(athlete.stats[yards] ?? '').trim() === '' || Number(athlete.stats[yards]) !== 0) };
    }
    if (!isUpcoming || !['passing', 'rushing', 'receiving'].includes(category.name)) return category;
    const slots = category.name === 'rushing' ? [0, 1, null, 2, 3, 4] : [0, 1, 2, 3, 4, 5];
    return {
      ...category,
      labels: slots.map((index) => index === null ? '' : category.labels[index]),
      athletes: category.athletes.map((athlete) => ({
        ...athlete,
        stats: slots.map((index) => index === null ? '' : athlete.stats[index]),
      })),
    };
  }).filter((cat) => {
    if (!cat.athletes.length) return false;
    if (activeCategoryFilter === 'All') return true;
    if (activeCategoryFilter === 'Offense') return ['passing', 'rushing', 'receiving'].includes(cat.name);
    if (activeCategoryFilter === 'Defense') return ['defensive', 'interceptions', 'fumbles'].includes(cat.name);
    if (activeCategoryFilter === 'Special Teams') return ['kicking', 'punting', 'kickReturns', 'puntReturns'].includes(cat.name);
    return cat.title.toLowerCase().includes(activeCategoryFilter.toLowerCase()) || cat.name.toLowerCase().includes(activeCategoryFilter.toLowerCase());
  });
  const boxStatCount = Math.max(1, ...categoriesToDisplay.map((category) => Math.max(
    category.labels.length,
    ...category.athletes.map((athlete) => athlete.stats.length),
  )));
  const alignedCategories = categoriesToDisplay.map((category) => ({
    ...category,
    labels: Array.from({ length: boxStatCount }, (_, index) => category.labels[index] ?? ''),
    athletes: category.athletes.map((athlete) => ({
      ...athlete,
      stats: Array.from({ length: boxStatCount }, (_, index) => athlete.stats[index] ?? ''),
    })),
  }));

  // Team comparison colors: if two teams are the same color (e.g. blue), make one of the lines white
  const rawAwayColor = awayBoxTeam?.color || selectedGame?.away.color || '#3b82f6';
  const rawHomeColor = homeBoxTeam?.color || selectedGame?.home.color || '#ef4444';
  let compAwayColor = rawAwayColor;
  let compHomeColor = rawHomeColor;

  if (areColorsSimilar(rawAwayColor, rawHomeColor)) {
    if (isWhiteOrNearWhite(rawAwayColor)) {
      compAwayColor = '#ffffff';
      compHomeColor = rawHomeColor;
    } else {
      compAwayColor = rawAwayColor;
      compHomeColor = '#ffffff';
    }
  }

  // Team comparison rows
  const comparisonStats: Array<{ label: string; awayVal: string; homeVal: string; percentAway?: number; awayRank?: TeamComparisonRank | null; homeRank?: TeamComparisonRank | null }> = [];
  if (isUpcoming) {
    const teams = seasonAverages?.gameId === eventId ? seasonAverages.teams : [];
    const away = teams.find((team) => team.teamId === awayTeamId);
    const home = teams.find((team) => team.teamId === homeTeamId);
    for (const { key, label } of teamComparisonMetrics) {
      const awayValue = away?.[key] ?? null;
      const homeValue = home?.[key] ?? null;
      const percentAway = awayValue !== null && homeValue !== null && awayValue + homeValue > 0
        ? Math.round(awayValue / (awayValue + homeValue) * 100)
        : undefined;
      comparisonStats.push({
        label,
        awayVal: awayValue === null ? 'Unavailable' : awayValue.toFixed(1),
        homeVal: homeValue === null ? 'Unavailable' : homeValue.toFixed(1),
        awayRank: awayValue === null ? null : seasonRanks?.teams.find((team) => team.teamId === awayTeamId)?.ranks[key],
        homeRank: homeValue === null ? null : seasonRanks?.teams.find((team) => team.teamId === homeTeamId)?.ranks[key],
        percentAway,
      });
    }
  } else if (awayBoxTeam && homeBoxTeam) {
    const awayMap = new Map(awayBoxTeam.teamStats.map((s) => [s.name, s]));
    const homeMap = new Map(homeBoxTeam.teamStats.map((s) => [s.name, s]));
    const keys = [
      'firstDowns',
      'firstDownsPassing',
      'firstDownsRushing',
      'firstDownsPenalty',
      'thirdDownEff',
      'fourthDownEff',
      'totalYards',
      'netPassingYards',
      'completionAttempts',
      'yardsPerPass',
      'rushingYards',
      'rushingAttempts',
      'yardsPerRushAttempt',
      'totalOffensivePlays',
      'yardsPerPlay',
      'turnovers',
      'fumblesLost',
      'interceptions',
      'sacksYardsLost',
      'totalPenaltiesYards',
      'redZoneAttempts',
      'possessionTime',
    ];

    for (const key of keys) {
      const awayStat = awayMap.get(key);
      const homeStat = homeMap.get(key);
      if (awayStat || homeStat) {
        const label = awayStat?.label ?? homeStat?.label ?? key;
        const awayVal = awayStat?.displayValue ?? '—';
        const homeVal = homeStat?.displayValue ?? '—';
        const numAway = parseStatNumber(awayVal);
        const numHome = parseStatNumber(homeVal);
        let percentAway: number | undefined;
        if (numAway !== null && numHome !== null && (numAway + numHome) > 0) {
          percentAway = Math.round((numAway / (numAway + numHome)) * 100);
        }
        comparisonStats.push({ label, awayVal, homeVal, percentAway });
      }
    }
  }

  // Helper for player favorites
  const isPlayerFavorite = (athleteId: string) => {
    return favorites.some((fav) => fav.type === 'player' && fav.id === athleteId);
  };

  const togglePlayerFavorite = (athlete: NFLBoxScoreAthlete, team: NFLBoxScoreTeam | Team) => {
    const target: FavoriteTarget = {
      key: `player:${athlete.id}`,
      type: 'player',
      id: athlete.id,
      name: athlete.name,
      shortName: athlete.shortName || athlete.name,
      feedPath: 'football/nfl',
      teamName: team.name,
      teamAbbr: 'abbr' in team ? team.abbr : team.abbreviation,
      teamId: team.id,
      position: athlete.position,
      headshot: athlete.headshot,
    };
    onToggleFavorite(target);
  };

  const isTeamFavorite = (teamId: string, feedPath: string) => {
    return favorites.some((fav) => fav.type === 'team' && fav.id === teamId && fav.feedPath === feedPath);
  };

  const toggleTeamFavorite = (team: NFLBoxScoreTeam | Team) => {
    const target: FavoriteTarget = {
      key: `team:${team.id}`,
      type: 'team',
      id: team.id,
      name: team.name,
      shortName: 'abbr' in team ? team.abbr : team.abbreviation,
      feedPath: 'football/nfl',
      teamAbbr: 'abbr' in team ? team.abbr : team.abbreviation,
    };
    onToggleFavorite(target);
  };

  const emptyBoard = scoreboardStatus === 'ready' ? (
    <p className="nfl-empty-note">No NFL games available this week.</p>
  ) : (
    <div className="wire-board-loading" role="status" aria-live="polite">
      <p className="wire-board-loading-note">
        {scoreboardStatus === 'error'
          ? <>Can’t reach live scores right now. Retrying automatically… {onRetryScoreboard && <button type="button" onClick={onRetryScoreboard}>Retry now</button>}</>
          : 'Loading this week’s games…'}
      </p>
      <ul className="wire-board-list" aria-hidden="true">
        {[0, 1, 2, 3].map((index) => <li key={index}><span className="wire-board-card wire-board-skeleton"><i /><i /><i /></span></li>)}
      </ul>
    </div>
  );

  if (resultsOpen) return <div className="the-wire-container">
    {pregameToggle}
    <NFLSimulationResults key={`${resultsWeek?.selected ?? 'current'}:${nflGames.map(game => `${game.eventId}:${game.date}`).sort().join(',')}`}
      games={nflGames} weekSelection={resultsWeek} />
  </div>;
  if (!detailOpen && (pregameView === 'touchdowns' || pregameView === 'firstTouchdown')) return <div className="the-wire-container">
    {pregameToggle}
    {resultsWeek?.loading || resultsWeek?.error || !nflGames.length
      ? <div role="status">{resultsWeek?.error ? <>NFL schedule unavailable. <button type="button" onClick={resultsWeek.onRetry}>Retry</button></> : resultsWeek?.loading ? 'Loading NFL schedule...' : emptyBoard}</div>
      : pregameView === 'firstTouchdown' ? <div ref={boardRef}>
        <NFLFirstTouchdown games={nflGames} guest={guest} week={resultsWeek?.selected ?? resultsWeek?.current}
          onOpenGame={gameId => { openGame(gameId); setSubTab('firstTouchdown'); }} />
      </div>
      : <NFLTouchdownLeaders games={nflGames} forecasts={boardSimulations} errors={simulationErrors} guest={guest}
          week={resultsWeek?.selected ?? resultsWeek?.current} now={now ?? Date.now()} />}
  </div>;
  if (!detailOpen) {
    const liveCount = nflGames.filter((g) => g.status === 'LIVE').length;
    const finalCount = nflGames.filter((g) => g.status === 'FINAL').length;
    const upcomingCount = nflGames.length - liveCount - finalCount;
    const renderBoardCard = (game: Game) => {
      const live = game.status === 'LIVE';
      const final = game.status === 'FINAL';
      const upcoming = game.status === 'UPCOMING';
      const simulationMode = pregameView === 'simulation';
      const savedSimulation = boardSimulations[game.eventId];
      const originalKickoff = originalNFLKickoff(game) ?? (savedSimulation?.status === 'ready'
        && Date.parse(savedSimulation.kickoff) !== Date.parse(game.date)
        && Date.parse(savedSimulation.forecastAt ?? '') < Date.parse(game.date) ? savedSimulation.kickoff : undefined);
      const simulation = simulationMode && savedSimulation?.status === 'ready' && Date.parse(savedSimulation.kickoff) === Date.parse(originalKickoff ?? game.date)
        ? selectedSimulationScenario(savedSimulation) : undefined;
      const intl = internationalVenue(game);
      const projectedScore = projectedSimulationScore(simulation);
      const savedPick = teamPicks[`${game.eventId}:${game.away.id}`] ?? teamPicks[`${game.eventId}:${game.home.id}`];
      const pick = simulationMode && originalKickoff ? undefined : savedPick?.market === 'h2h' && simulation?.away && simulation.home
        && (!projectedScore
          || teamPicks[`${game.eventId}:${projectedScore.away > projectedScore.home ? game.away.id : game.home.id}`] !== savedPick)
        ? undefined : savedPick;
      return (
        <li key={game.id} className={`notification-game-card${live ? ' is-live-game' : final ? ' is-final-game' : ''}${simulationMode ? ' is-simulation-game' : ''}`}>
          <NotificationBell />
          <GuestMatchupSignup game={game} locked={simulationMode && isLockedSimulation(game.eventId)}><button
            type="button"
            data-game-id={game.id}
            className={`wire-board-card${live ? ' is-live' : ''}${final ? ' is-final' : ''}`}
            onClick={() => openGame(game.id)}
          >
            <span className="wire-board-status">
              {live ? (
                <span className="live-pill"><i /> LIVE</span>
              ) : final ? (
                <span className="wire-board-final">FINAL</span>
              ) : (
                <span>{formatGameTime(game)}</span>
              )}
              {live && (game.period || game.clock) && <small className="wire-live-clock">{gameClockLabel(game.period, game.clock)}</small>}
              {simulationMode && <small>{simulation && originalKickoff ? 'Original pregame sim · kickoff moved' : projectedScore?.overtime ? 'PROJECTED F/OT' : simulation ? projectedScore ? 'SIM SCORE' : 'OT final unavailable' : upcoming ? 'Pending' : 'No saved forecast'}</small>}
            </span>
            <span className="wire-board-teams">
              {[game.away, game.home].map((team, index) => {
                const opponent = index === 0 ? game.home : game.away;
                const lost = !simulationMode && final && team.score < opponent.score;
                const simulatedScore = projectedScore ? team.id === game.away.id ? projectedScore.away : projectedScore.home : undefined;
                return (
                  <span className={`wire-board-team${lost ? ' is-loser' : ''}`} key={team.id}>
                    <TeamAbbrMark league="nfl" logo={team.logo} className="wire-board-mark" abbr={team.abbr} color={team.color} name={team.name} />
                    <span className="wire-board-team-name">
                      <b>
                        <span className="wire-board-team-label">{team.name}</span>
                        {pick && teamPicks[`${game.eventId}:${team.id}`] === pick && <span className="wire-team-pick-note">GamewAIre Pick</span>}
                        {isTeamFavorite(team.id, game.feedPath) && <span className="wire-board-favorite" role="img" aria-label="Favorite team"><Star size={12} fill="currentColor" aria-hidden="true" /></span>}
                        {!simulationMode && live && game.situation?.possessionTeamId === team.id && <span className="possession-football" role="img" aria-label={`${team.name} has possession`}>🏈</span>}
                      </b>
                      <small>{team.abbr}{team.record ? ` · ${team.record}` : ''}</small>
                    </span>
                    <strong className="wire-board-score" aria-label={simulationMode ? `${team.abbr} projected score${simulatedScore !== undefined ? ` ${simulatedScore}${projectedScore?.overtime ? ' F/OT' : ''}` : upcoming ? ' preparing' : ' unavailable'}` : undefined}>{simulationMode
                      ? simulatedScore ?? '—'
                      : upcoming ? '' : <ScoreTicker value={team.score} gameKey={`${game.id}:${team.id}`} />}</strong>
                  </span>
                );
              })}
            </span>
            <span className="wire-board-footer">
              <span className="wire-board-meta">
                {live ? nflFieldPosition(game.situation) : <><MapPin size={12} aria-hidden="true" /> {game.venue || 'Venue TBD'}{intl ? `, ${intl.city ?? intl.country}` : ''}</>}
              </span>
              <span className="wire-board-open">
                {live ? 'Live player stats' : simulationMode ? 'GamewAIre simulation' : upcoming ? 'Matchups' : 'Box score'} <ArrowRight size={13} aria-hidden="true" />
              </span>
            </span>
          </button></GuestMatchupSignup>
          {pick && <details className="wire-game-pick">
            <summary><span className="wire-team-pick-note">GamewAIre Pick</span> #{pick.rank} breakdown<b>{pick.team}</b></summary>
            <div><GamewaireBreakdown text={pick.reason} /></div>
          </details>}
        </li>
      );
    };
    return (
      <div className="the-wire-container">
        {pregameToggle}
        {pregameView === 'simulation' && Object.values(simulationErrors).some(issue => /sign in/i.test(issue)) && <div className="nfl-simulation-caption">
          <p role="status">Sign in to view GamewAIre simulation scores.</p>
        </div>}
        {pregameView === 'simulation' && Object.values(simulationErrors).some(issue => !/sign in/i.test(issue)) && <p className="nfl-simulation-caption" role="status">Some simulation updates could not connect. Saved scores remain visible; automatic retries continue.</p>}
        {pregameView === 'simulation' && <NFLReceivingLeaders key={nflGames.map(game => game.date).sort().join(',')} games={nflGames} forecasts={boardSimulations} guest={guest} />}
        {pregameView === 'simulation' && Object.values(boardSimulations).some(result => result.warnings?.some(warning => warning.startsWith('Device storage could not save'))) && <p className="nfl-simulation-caption" role="alert">Some simulations could not be saved on this device. Check available storage and keep the app open while it retries.</p>}
        <div className="wire-board nfl-wire-board" ref={boardRef}>
          <header className="wire-board-header">
            <h2 className="wire-board-league"><Shield size={22} aria-hidden="true" />NFL Games</h2>
            {nflGames.length > 0 && (
              <small className="wire-board-counts">
                {liveCount > 0 && <span className="wire-board-count-live">{liveCount} live</span>}
                {finalCount > 0 && <span>{finalCount} final</span>}
                {upcomingCount > 0 && <span>{upcomingCount} upcoming</span>}
              </small>
            )}
          </header>
          {nflGames.length === 0 ? (
            emptyBoard
          ) : boardDays.length === 0 && spotlightGames.length === 0 ? (
            <p className="nfl-empty-note" role="status">No games matched “{query}”.</p>
          ) : <>
          {spotlightLabel && (
            <section className="wire-board-spotlight" aria-labelledby="wire-spotlight-title">
              <h2 className="wire-board-spotlight-title" id="wire-spotlight-title">
                <span className={`wire-primetime-tag tag-${spotlightLabel.toLowerCase()}`}>{spotlightLabel}</span>
                <span>{spotlightGames.length > 1 ? 'Tonight’s ' : 'Tonight · '}{getPrimetimeFullTitle(spotlightLabel)}</span>
                <small>{formatGameTime(spotlightGames[0])}</small>
              </h2>
              <ol className="wire-board-list">
                {spotlightGames.map(renderBoardCard)}
              </ol>
            </section>
          )}
          {boardDays.map((day) => {
            const dayId = `wire-day-${day.key.replace(/[^a-z0-9]+/gi, '-')}`;
            return (
            <section className="wire-board-day" key={day.key} aria-labelledby={dayId}>
              <h2 className="wire-board-day-title" id={dayId}>{day.title}</h2>
              {day.slots.map((slot) => (
              <div className={`wire-board-slot${slot.label ? ` is-${slot.label.tagClass.slice(4)}` : ''}`} key={slot.key}>
                <h3 className="wire-board-slot-title">
                  {slot.label && (
                    <span className={`wire-primetime-tag ${slot.label.tagClass}`}>
                      {slot.label.country && <CountryFlag country={slot.label.country} />}
                      {slot.label.tag}
                    </span>
                  )}
                  {slot.label && <span>{slot.label.title}</span>}
                  {slot.time && <small>{slot.time}</small>}
                </h3>
              <ol className="wire-board-list">
                {slot.games.map(renderBoardCard)}
              </ol>
              </div>
              ))}
            </section>
            );
          })}
          </>}
        </div>
      </div>
    );
  }

  return (
    <div className="the-wire-container nfl-wire-detail" ref={detailRef}>
      {pregameToggle}
      <button type="button" className="wire-back-button" onClick={closeGame}>
        <ChevronLeft size={16} aria-hidden="true" /> {backLabel}
      </button>
      {/* Game Wheel */}
      <div className="wire-controls">
        {nflGames.length > 0 ? (
          <div className="wire-game-wheel" data-swipe-back-ignore>
            <span className="eyebrow">{gameListLabel}</span>
            <div
              ref={wheelRef}
              className="wire-wheel-strip"
              role="tablist"
              aria-label="NFL game selector"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={finishPointer}
              onPointerCancel={finishPointer}
            >
              {nflGames.map((game) => {
                const live = game.status === 'LIVE';
                const selected = game.id === selectedGame?.id;
                const primetime = getPrimetimeLabel(game);
                const intl = internationalVenue(game);
                return (
                  <button
                    key={game.id}
                    role="tab"
                    aria-selected={selected}
                    className={`wire-wheel-card${selected ? ' selected' : ''}${live ? ' is-live' : ''}${primetime ? ` is-primetime is-${primetime.toLowerCase()}` : ''}`}
                    onClick={() => selectGame(game.id)}
                  >
                    <div className="wire-wheel-status">
                      {intl ? (
                        <span className="wire-primetime-tag tag-intl" title={`International Series · ${intl.city ?? intl.country}`}>
                          <CountryFlag country={intl.country} />INTL
                        </span>
                      ) : primetime && (
                        <span className={`wire-primetime-tag tag-${primetime.toLowerCase()}`}>
                          {primetime}
                        </span>
                      )}
                      {live ? (
                        <span className="live-pill"><i /> LIVE</span>
                      ) : game.status === 'FINAL' ? (
                        <span>FINAL</span>
                      ) : (
                        <span>{formatGameTime(game)}</span>
                      )}
                      {live && <small className="wire-wheel-clock wire-live-clock">{gameClockLabel(game.period, game.clock)}</small>}
                    </div>
                    <div className="wire-wheel-teams">
                      <div className={`wire-wheel-row${game.status === 'FINAL' && game.away.score < game.home.score ? ' is-loser' : ''}`}>
                        <span className="wire-wheel-team-abbr">{game.away.abbr}{live && game.situation?.possessionTeamId === game.away.id && <span className="possession-football" role="img" aria-label={`${game.away.name} has possession`}>🏈</span>}</span>
                        <strong className="wire-wheel-score">{game.status === 'UPCOMING' ? '–' : <ScoreTicker value={game.away.score} gameKey={`${game.id}:away`} />}</strong>
                      </div>
                      <div className={`wire-wheel-row${game.status === 'FINAL' && game.home.score < game.away.score ? ' is-loser' : ''}`}>
                        <span className="wire-wheel-team-abbr">{game.home.abbr}{live && game.situation?.possessionTeamId === game.home.id && <span className="possession-football" role="img" aria-label={`${game.home.name} has possession`}>🏈</span>}</span>
                        <strong className="wire-wheel-score">{game.status === 'UPCOMING' ? '–' : <ScoreTicker value={game.home.score} gameKey={`${game.id}:home`} />}</strong>
                      </div>
                    </div>
                    {live && <small className="wire-wheel-field-position">{nflFieldPosition(game.situation)}</small>}
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          emptyBoard
        )}
        {searchQuery && !matchingGame && <p className="nfl-empty-note" role="status">No games matched “{query}”. All games remain available in the wheel.</p>}
      </div>

      {!selectedGame ? (
        <section className="panel empty-games">Select an NFL game above to view its live box score.</section>
      ) : (
        <div className="wire-content">
          {/* Quick-Jump to Live Primetime Game if user is viewing a different game */}
          {livePrimetimeGame && livePrimetimeGame.id !== selectedGame.id && (
            <aside className="wire-primetime-alert-banner">
              <div className="wire-primetime-alert-left">
                <span className="live-pill"><i /> LIVE NOW</span>
                <b>
                  {isPrimetimeGame(livePrimetimeGame)
                    ? getPrimetimeFullTitle(getPrimetimeLabel(livePrimetimeGame)!)
                    : 'Live Game'}
                  : {livePrimetimeGame.away.abbr} {livePrimetimeGame.away.score} @ {livePrimetimeGame.home.abbr} {livePrimetimeGame.home.score} ({livePrimetimeGame.clock})
                </b>
              </div>
              <button
                className="wire-primetime-jump-btn"
                onClick={() => selectGame(livePrimetimeGame.id)}
              >
                Watch Live Game <ChevronRight size={14} />
              </button>
            </aside>
          )}

          {/* Main Game Header Banner */}
          <section className="wire-hero-banner">
            <GuestMatchupSignup game={selectedGame} locked={restrictedSimulation}><div className={`wire-matchup-grid matchup-scoreboard${subTab === 'simulation' ? ' wire-simulation-scoreboard' : ''}`} style={subTab === 'simulation' ? {
              '--simulation-away-color': teamMarkColor(rawAwayColor, '#3b82f6'),
              '--simulation-home-color': teamMarkColor(rawHomeColor, '#ef4444'),
            } as React.CSSProperties : undefined}>
              {/* Away Team */}
              <div className={`wire-matchup-team wire-team-left${awayLost ? ' is-loser' : ''}`}>
                <div className="wire-matchup-mark-wrapper">
                  <TeamAbbrMark league="nfl" logo={selectedGame.away.logo} large abbr={selectedGame.away.abbr} color={selectedGame.away.color} name={selectedGame.away.name} />
                  <button
                    className={`favorite-star-button${isTeamFavorite(selectedGame.away.id, selectedGame.feedPath) ? ' is-favorite' : ''}`}
                    title={isTeamFavorite(selectedGame.away.id, selectedGame.feedPath) ? 'Remove favorite' : 'Add favorite'}
                    onClick={() => toggleTeamFavorite(selectedGame.away)}
                  >
                    <Star size={15} fill={isTeamFavorite(selectedGame.away.id, selectedGame.feedPath) ? 'currentColor' : 'none'} />
                  </button>
                </div>
                <div className="wire-matchup-team-details">
                  <b>{selectedGame.away.abbr}{isLive && selectedGame.situation?.possessionTeamId === selectedGame.away.id && <span className="possession-football" role="img" aria-label={`${selectedGame.away.name} has possession`}>🏈</span>}</b>
                  <h2>{onOpenTeamLog ? <button type="button" className="team-game-log-link" aria-label={`View ${selectedGame.away.name} game log`} onClick={() => onOpenTeamLog(selectedGame.away, selectedGame.seasonYear)}>{selectedGame.away.name}</button> : selectedGame.away.name}</h2>
                  <small>{selectedGame.away.record || 'Away'}</small>
                </div>
              </div>

              {/* Center Game State */}
              <div className="wire-matchup-center">
                <div className="wire-matchup-score" aria-live="polite">
                  {restrictedSimulation ? <span className="locked-simulation-value" aria-hidden="true">88 - 88</span> : subTab === 'simulation'
                    ? `${simulationScore?.away ?? '—'} – ${simulationScore?.home ?? '—'}` : selectedGame.status === 'UPCOMING' ? 'vs'
                    : <><span className={awayLost ? 'is-loser' : undefined}><ScoreTicker value={awayBoxTeam?.score ?? selectedGame.away.score} gameKey={`${selectedGame.id}:away`} /></span>{' – '}<span className={homeLost ? 'is-loser' : undefined}><ScoreTicker value={homeBoxTeam?.score ?? selectedGame.home.score} gameKey={`${selectedGame.id}:home`} /></span></>}
                </div>
                {subTab === 'simulation' && <small className="wire-simulation-score-label">{restrictedSimulation ? 'Projected score locked' : `${originalKickoff ? 'Original pregame projection' : 'Projected score'}${simulationScore?.overtime ? ' · F/OT' : ''}`}</small>}
                <span className={`wire-status-pill${isLive ? ' is-live wire-live-clock' : ''}`}>
                  {isLive && <i />}
                  {isLive
                    ? gameClockLabel(selectedGame.period, selectedGame.clock) === 'Halftime' ? 'Halftime' : gameClockLabel(selectedGame.period, boxScore?.clock || selectedGame.clock)
                    : selectedGame.status === 'FINAL'
                      ? 'FINAL'
                      : formatGameTime(selectedGame)}
                </span>
              </div>

              {/* Home Team */}
              <div className={`wire-matchup-team wire-team-right${homeLost ? ' is-loser' : ''}`}>
                <div className="wire-matchup-team-details text-right">
                  <b>{selectedGame.home.abbr}{isLive && selectedGame.situation?.possessionTeamId === selectedGame.home.id && <span className="possession-football" role="img" aria-label={`${selectedGame.home.name} has possession`}>🏈</span>}</b>
                  <h2>{onOpenTeamLog ? <button type="button" className="team-game-log-link" aria-label={`View ${selectedGame.home.name} game log`} onClick={() => onOpenTeamLog(selectedGame.home, selectedGame.seasonYear)}>{selectedGame.home.name}</button> : selectedGame.home.name}</h2>
                  <small>{selectedGame.home.record || 'Home'}</small>
                </div>
                <div className="wire-matchup-mark-wrapper">
                  <TeamAbbrMark league="nfl" logo={selectedGame.home.logo} large abbr={selectedGame.home.abbr} color={selectedGame.home.color} name={selectedGame.home.name} />
                  <button
                    className={`favorite-star-button${isTeamFavorite(selectedGame.home.id, selectedGame.feedPath) ? ' is-favorite' : ''}`}
                    title={isTeamFavorite(selectedGame.home.id, selectedGame.feedPath) ? 'Remove favorite' : 'Add favorite'}
                    onClick={() => toggleTeamFavorite(selectedGame.home)}
                  >
                    <Star size={15} fill={isTeamFavorite(selectedGame.home.id, selectedGame.feedPath) ? 'currentColor' : 'none'} />
                  </button>
                </div>
              </div>
            </div></GuestMatchupSignup>

            <div className="wire-matchup-meta">
              {selectedIntl ? <span className="wire-primetime-pill pill-intl"><CountryFlag country={selectedIntl.country} /> International Series · {selectedIntl.city ?? selectedIntl.country}</span>
                : selectedPrimetime && <span className={`wire-primetime-pill pill-${selectedPrimetime.toLowerCase()}`}><Tv size={12} /> {getPrimetimeFullTitle(selectedPrimetime)}</span>}
              <span className="wire-venue-line"><MapPin size={13} />{boxScore?.venue || selectedGame.venue || 'NFL Stadium'}</span>
              {isLive && gameClockLabel(selectedGame.period, selectedGame.clock) !== 'Halftime' && <span className="nfl-field-position">{nflFieldPosition(selectedGame.situation)}</span>}
              {isLive && <span className="wire-live-notice"><Activity size={12} /> Live box score · polls every 15s</span>}
              {selectedGame.status === 'UPCOMING' && selectedGame.nflMarket?.spread != null && <div className="wire-spread-badge"><span>Spread</span><b>{selectedGame.home.abbr} {selectedGame.nflMarket.spread > 0 ? `+${selectedGame.nflMarket.spread}` : selectedGame.nflMarket.spread}</b></div>}
              {subTab !== 'simulation' && onOpenStatHub && <button className="wire-stathub-link" onClick={() => onOpenStatHub(selectedGame)} title="Open in Stat Hub">Open in Stat Hub <ChevronRight size={14} /></button>}
            </div>
            {selectedGame.status === 'UPCOMING' && <PregameInjuries key={`${selectedGame.eventId}:${selectedGame.date}`} game={selectedGame} compact={subTab === 'simulation'} />}
            {isLive && selectedGame.situation?.lastPlay && (
              <LatestPlay play={selectedGame.situation.lastPlay} game={selectedGame} />
            )}
            {subTab !== 'simulation' && (isLive || selectedGame.status === 'FINAL') && (
              <ScoringPlays key={`${selectedGame.eventId}:${selectedGame.date}`} game={selectedGame} />
            )}

            {/* Quarter-by-Quarter Linescore */}
            {subTab !== 'simulation' && boxScore && boxScore.teams.length === 2 && (boxScore.isLive || boxScore.isFinal) && (
              <div className="wire-linescore-wrapper">
                <table className="wire-linescore-table">
                  <thead>
                    <tr>
                      <th className="wire-col-team">Team</th>
                      {periods.map((p) => (
                        <th key={p} className="wire-col-num">
                          {p >= 4 ? `OT${p > 4 ? p - 3 : ''}` : `Q${p + 1}`}
                        </th>
                      ))}
                      <th className="wire-col-total">T</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className={`${selectedTeamSide === 'away' ? 'active-team-row' : ''}${awayLost ? ' is-loser' : ''}`}>
                      <td className="wire-col-team">
                        <div className="wire-team-inline">
                          <TeamAbbrMark league="nfl" logo={selectedGame.away.logo} abbr={awayBoxTeam?.abbreviation ?? selectedGame.away.abbr} color={awayBoxTeam?.color || selectedGame.away.color} name={awayBoxTeam?.name ?? selectedGame.away.name} />
                          <span>{awayBoxTeam?.abbreviation ?? selectedGame.away.abbr}</span>
                        </div>
                      </td>
                      {periods.map((p) => (
                        <td key={p} className="wire-col-num">
                          {awayBoxTeam?.linescores[p] ?? '–'}
                        </td>
                      ))}
                      <td className="wire-col-total">
                        <strong>{awayBoxTeam?.score ?? selectedGame.away.score}</strong>
                      </td>
                    </tr>
                    <tr className={`${selectedTeamSide === 'home' ? 'active-team-row' : ''}${homeLost ? ' is-loser' : ''}`}>
                      <td className="wire-col-team">
                        <div className="wire-team-inline">
                          <TeamAbbrMark league="nfl" logo={selectedGame.home.logo} abbr={homeBoxTeam?.abbreviation ?? selectedGame.home.abbr} color={homeBoxTeam?.color || selectedGame.home.color} name={homeBoxTeam?.name ?? selectedGame.home.name} />
                          <span>{homeBoxTeam?.abbreviation ?? selectedGame.home.abbr}</span>
                        </div>
                      </td>
                      {periods.map((p) => (
                        <td key={p} className="wire-col-num">
                          {homeBoxTeam?.linescores[p] ?? '–'}
                        </td>
                      ))}
                      <td className="wire-col-total">
                        <strong>{homeBoxTeam?.score ?? selectedGame.home.score}</strong>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* THE HALF-AND-HALF TEAM BAR */}
          {(subTab === 'boxscore' || subTab === 'teamStats') && <section className="wire-team-toggle-section">
            <div className="sim-team-switch" role="group" aria-label="Select team to view box score">
              {(['away', 'home'] as const).map(side => {
                const team = selectedGame[side];
                const lost = side === 'away' ? awayLost : homeLost;
                return <button key={side} type="button" className={`team-${side}${lost ? ' is-loser' : ''}`}
                  title={team.name} aria-label={`${team.abbr} ${team.name}`}
                  aria-pressed={selectedTeamSide === side} onClick={() => setSelectedTeamSide(side)}>
                  <TeamAbbrMark league="nfl" logo={team.logo} abbr={team.abbr} />{team.name || team.abbr}
                </button>;
              })}
            </div>
          </section>}

          {/* Subtabs: Player Box Score vs Team Comparison */}
          <div className="wire-subtabs-bar">
            <div className="wire-subtabs">
              <button
                className={subTab === 'boxscore' ? 'active' : ''}
                onClick={() => setSubTab('boxscore')}
              >
                Player Box Score
              </button>
              <button
                className={subTab === 'teamStats' ? 'active' : ''}
                onClick={() => setSubTab('teamStats')}
              >
                Team Comparison
              </button>
              <button className={subTab === 'simulation' ? 'active' : ''} aria-pressed={subTab === 'simulation'} onClick={() => setSubTab('simulation')}>GamewAIre Simulation</button>
              <button type="button" className={subTab === 'firstTouchdown' ? 'active' : ''} aria-pressed={subTab === 'firstTouchdown'} onClick={() => setSubTab('firstTouchdown')}>First TD Scorers</button>
            </div>

            {subTab === 'boxscore' && !isUpcoming && (
              <div className="wire-category-filters" role="tablist" aria-label="Stat category filter">
                {categoryFilters.map((cat) => (
                  <button
                    key={cat}
                    role="tab"
                    aria-selected={activeCategoryFilter === cat}
                    className={activeCategoryFilter === cat ? 'active' : ''}
                    onClick={() => setCategoryFilter(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>
          {isUpcoming && subTab === 'boxscore' && (
            <div className="wire-stat-mode wire-subtabs" role="group" aria-label="Player season statistics display">
              <button aria-pressed={playerStatMode === 'total'} className={playerStatMode === 'total' ? 'active' : ''} onClick={() => setPlayerStatMode('total')}>Total stats</button>
              <button aria-pressed={playerStatMode === 'average'} className={playerStatMode === 'average' ? 'active' : ''} onClick={() => setPlayerStatMode('average')}>Avg stats</button>
            </div>
          )}

          {/* Main Body */}
          {subTab === 'firstTouchdown' ? (
            <NFLFirstTouchdown games={[selectedGame]} guest={guest} />
          ) : subTab === 'simulation' ? (
            <NFLGameSimulationPanel key={`${selectedGame.eventId}:${selectedGame.date}`} game={selectedGame} guest={guest}
              onGuestRestricted={setRestrictedSimulationId}
              onForecast={rememberSimulation}
              onDisplayedForecast={setDetailForecast}
              initialSimulation={!guest && currentBoardForecast?.status === 'ready'
                && Date.parse(currentBoardForecast.kickoff) === Date.parse(selectedOriginalKickoff ?? selectedGame.date) ? currentBoardForecast : undefined} />
          ) : loading && !boxScore && !isUpcoming ? (
            <div className="panel empty-games">Loading game box score and player stats…</div>
          ) : failed && !boxScore && !isUpcoming ? (
            <div className="panel feed-warning">
              Unable to load live box score from feed. The scoreboard will retry automatically.
            </div>
          ) : subTab === 'teamStats' ? (
            /* Team Comparison View */
            <div className="wire-team-comparison-view">
              <div className="wire-comparison-card">
                <header className="wire-comparison-header">
                  <div className="wire-comp-team">
                    <TeamAbbrMark league="nfl" logo={selectedGame.away.logo} abbr={selectedGame.away.abbr} color={compAwayColor} name={awayBoxTeam?.name ?? selectedGame.away.name} />
                    <b>{awayBoxTeam?.name ?? selectedGame.away.name}</b>
                    <span
                      className="wire-comp-swatch"
                      style={{ backgroundColor: compAwayColor }}
                      title={`${awayBoxTeam?.name ?? selectedGame.away.name} bar line`}
                    />
                  </div>
                  <span className="eyebrow">{isUpcoming ? `${seasonYear} REGULAR SEASON · PER GAME` : 'STATISTICAL COMPARISON'}</span>
                  <div className="wire-comp-team text-right">
                    <span
                      className="wire-comp-swatch"
                      style={{ backgroundColor: compHomeColor }}
                      title={`${homeBoxTeam?.name ?? selectedGame.home.name} bar line`}
                    />
                    <b>{homeBoxTeam?.name ?? selectedGame.home.name}</b>
                    <TeamAbbrMark league="nfl" logo={selectedGame.home.logo} abbr={selectedGame.home.abbr} color={compHomeColor} name={homeBoxTeam?.name ?? selectedGame.home.name} />
                  </div>
                </header>

                <div className="wire-comparison-list">
                  {isUpcoming && averagesLoading && !seasonAverages ? (
                    <p className="nfl-empty-note" role="status">Loading team season averages…</p>
                  ) : isUpcoming && averagesFailed && !seasonAverages ? (
                    <div className="wire-comparison-error" role="alert">
                      <p>Unable to load team season averages.</p>
                      <button className="wire-stathub-link" onClick={() => setAveragesRetry((retry) => retry + 1)}>Retry team averages</button>
                    </div>
                  ) : comparisonStats.map((item, index) => (
                    <div className="wire-comp-row" key={index}>
                      <span className="wire-comp-val wire-comp-away">{item.awayVal}{isUpcoming && <small className="wire-comp-rank">{item.awayRank ? `${item.awayRank.tied ? 'T-' : '#'}${item.awayRank.rank} NFL` : ranksLoading && !seasonRanks ? 'Loading rank…' : 'Rank unavailable'}</small>}</span>
                      <div className="wire-comp-center">
                        <span className="wire-comp-label">{item.label}</span>
                        {item.percentAway !== undefined && (
                          <div className="wire-comp-bar-track">
                            <div
                              className="wire-comp-bar-fill-away"
                              style={{
                                width: `${item.percentAway}%`,
                                backgroundColor: compAwayColor,
                              }}
                            />
                            <div
                              className="wire-comp-bar-fill-home"
                              style={{
                                width: `${100 - item.percentAway}%`,
                                backgroundColor: compHomeColor,
                              }}
                            />
                          </div>
                        )}
                      </div>
                      <span className="wire-comp-val wire-comp-home">{item.homeVal}{isUpcoming && <small className="wire-comp-rank">{item.homeRank ? `${item.homeRank.tied ? 'T-' : '#'}${item.homeRank.rank} NFL` : ranksLoading && !seasonRanks ? 'Loading rank…' : 'Rank unavailable'}</small>}</span>
                    </div>
                  ))}
                  {comparisonStats.length === 0 && (
                    <p className="nfl-empty-note">Detailed team stats will populate once the game begins.</p>
                  )}
                </div>
                {isUpcoming && ranksError && <div className="wire-comparison-error" role="alert"><p>{ranksError}</p><button className="wire-stathub-link" onClick={() => setRanksRetry((value) => value + 1)}>Retry NFL ranks</button></div>}
                {isUpcoming && <p className="nfl-data-note wire-comparison-note">Season-to-date regular-season averages, not projections. NFL ranks compare all 32 teams: higher offense and lower allowed values rank better; T- denotes a tie. Missing values or incomplete league coverage leave ranks unavailable.</p>}
              </div>
            </div>
          ) : (
            /* Player Box Score View */
            <div className={`wire-player-boxscore-view${!isUpcoming ? ' wire-game-boxscore' : ''}`} style={{ '--wire-stat-count': boxStatCount } as React.CSSProperties}>
              {!isUpcoming && <h2 className="wire-box-title"><Shield size={22} aria-hidden="true" />Box Score</h2>}
              {!isUpcoming && alignedCategories.length > 0 && <p className="wire-boxscore-hint">Swipe or scroll for more stats. Player names stay visible.</p>}
              {isUpcoming && currentPlayerAverages && currentPlayerAverages.failedPlayers > 0 && (
                <div className="wire-comparison-error" role="alert">
                  <p>Season statistics could not be loaded for {currentPlayerAverages.failedPlayers} players. The remaining player statistics are shown below.</p>
                  <button className="wire-stathub-link" onClick={() => setPlayerAveragesRetry((retry) => retry + 1)}>Retry player totals</button>
                </div>
              )}
              {isUpcoming && playerAveragesLoading && !currentPlayerAverages ? (
                <div className="panel empty-games" role="status">Loading player season totals…</div>
              ) : isUpcoming && playerAveragesFailed && !currentPlayerAverages ? (
                <div className="wire-comparison-error" role="alert">
                  <p>Unable to load player season totals.</p>
                  <button className="wire-stathub-link" onClick={() => setPlayerAveragesRetry((retry) => retry + 1)}>Retry player totals</button>
                </div>
              ) : alignedCategories.length > 0 ? (
                alignedCategories.map((category) => (
                  <section className="wire-category-card wire-box-group" key={category.name}
                    style={!isUpcoming ? { '--wire-game-stat-count': category.labels.filter(Boolean).length } as React.CSSProperties : undefined}>
                    <header className="wire-category-header wire-box-group-title">
                      <div className="wire-category-title-wrap">
                        <h3>{category.title}</h3>
                        <span className="wire-team-tag">{activeBoxTeam?.abbreviation}</span>
                      </div>
                      <span className="wire-category-count">
                        {category.athletes.length} {category.athletes.length === 1 ? 'player' : 'players'}
                      </span>
                    </header>

                    <div className="wire-table-scroll-container" role="region" aria-label={`${category.title} statistics, scroll for more columns`} tabIndex={0}>
                      <table className={`wire-stat-table${isUpcoming ? ' wire-season-table' : ''}`} role="table" aria-label={`${activeGameTeam?.name ?? 'Team'} ${category.title}${isUpcoming ? playerStatMode === 'total' ? ' season totals' : ' season per-game averages' : ''}`}>
                        {isUpcoming && <colgroup><col className="wire-season-athlete-column" />{Array.from({ length: boxStatCount }, (_, index) => <col key={index} />)}</colgroup>}
                        <thead role="rowgroup">
                          <tr role="row">
                            <th className="wire-col-athlete" scope="col" role="columnheader">Player</th>
                            {category.labels.map((lbl, idx) => (
                              <th key={idx} className={`wire-col-data${!lbl ? ' wire-empty-stat' : ''}`} aria-hidden={!lbl || undefined} scope="col" role="columnheader">{lbl}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody role="rowgroup">
                          {category.athletes.map((athlete) => {
                            const player = isUpcoming ? playerAverages?.players.find((item) => item.id === athlete.id) : undefined;
                            return (
                            <tr key={athlete.id} role="row">
                              <td className="wire-col-athlete" role="cell">
                                <div className="wire-athlete-cell">
                                  {!isUpcoming && activeGameTeam && <span className="wire-box-player-mark" aria-hidden="true"><TeamAbbrMark league="nfl" logo={activeGameTeam.logo} abbr={activeGameTeam.abbr} color={activeGameTeam.color} /></span>}
                                  {player && currentPlayerAverages && activeGameTeam ? (
                                    <button
                                      className="wire-athlete-meta wire-player-card-button"
                                      aria-label={`View ${athlete.name} stats`}
                                      onClick={() => onOpenPlayer(player, activeGameTeam)}
                                    >
                                      <span className="wire-athlete-name">{athlete.name}</span>
                                      <small className="wire-athlete-sub">{athlete.position || ''}{athlete.jersey ? ` · #${athlete.jersey}` : ''}</small>
                                    </button>
                                  ) : (
                                    <div className="wire-athlete-meta">
                                      <span className="wire-athlete-name">{athlete.name}</span>
                                      <small className="wire-athlete-sub">{athlete.position || ''}{athlete.jersey ? ` · #${athlete.jersey}` : ''}</small>
                                    </div>
                                  )}
                                  {activeGameTeam && (
                                    <button
                                      className={`favorite-star-button wire-star${isPlayerFavorite(athlete.id) ? ' is-favorite' : ''}`}
                                      title={isPlayerFavorite(athlete.id) ? 'Remove favorite' : 'Add favorite'}
                                      aria-label={`${isPlayerFavorite(athlete.id) ? 'Remove' : 'Add'} ${athlete.name} ${isPlayerFavorite(athlete.id) ? 'from' : 'to'} favorites`}
                                      aria-pressed={isPlayerFavorite(athlete.id)}
                                      onClick={() => togglePlayerFavorite(athlete, activeGameTeam)}
                                    >
                                      <Star size={13} fill={isPlayerFavorite(athlete.id) ? 'currentColor' : 'none'} />
                                    </button>
                                  )}
                                </div>
                              </td>
                              {athlete.stats.map((statVal, sIdx) => (
                                <td key={sIdx} className={`wire-col-data${!category.labels[sIdx] ? ' wire-empty-stat' : ''}`} aria-hidden={!category.labels[sIdx] || undefined} role="cell">
                                  <span className="wire-mobile-stat-label" aria-hidden="true">{category.labels[sIdx]}</span>
                                  <span className={statVal === 'Unavailable' ? 'wire-stat-unavailable' : undefined}>{statVal}</span>
                                </td>
                              ))}
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ))
              ) : (
                <div className="panel empty-games">
                  No {activeCategoryFilter !== 'All' ? activeCategoryFilter.toLowerCase() : ''} {isUpcoming ? 'regular-season player totals available' : 'player statistics recorded'} for {activeGameTeam?.name ?? 'this team'} yet.
                </div>
              )}
            </div>
          )}

          {(subTab === 'boxscore' || subTab === 'teamStats') && <p className="nfl-data-note">
            {isUpcoming ? `${subTab === 'teamStats' ? 'Team averages' : playerStatMode === 'total' ? 'Player totals' : 'Player per-game averages'} use regular-season statistics. Missing values are shown as unavailable.` : 'Box scores and individual statistics update live from public game feeds.'}
          </p>}
        </div>
      )}
    </div>
  );
}
import NotificationBell from './NotificationBell';
import GamewaireBreakdown from './GamewaireBreakdown';
