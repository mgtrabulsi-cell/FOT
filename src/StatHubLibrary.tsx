import { useEffect, useRef, useState } from 'react';
import { ArrowRight, BarChart3, ChevronRight, Search, Star, Trophy, Zap } from 'lucide-react';
import { PlayerProfile } from './NBAExperience';
import StatHubHeader from './StatHubHeader';
import TeamAbbrMark from './TeamAbbrMark';
import { readStatHubDirectory, readStatHubGroups, statHubWeek, warmStatHubLibrary } from './services/statHubLibrary';
import { restoreStatSnapshots, subscribeRenderSnapshots } from './services/renderSnapshots';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';
import type { FavoriteTarget, NFLSkillPlayer, Team } from './services/sportsData';
import type { NBAPlayer } from './services/nbaData';
import type { Game } from './services/sportsData';

export default function StatHubLibrary({ league, query, onQueryChange, favorites, toggle, openNFL, games = [],
  onLeagueChange, onOpenTeam, onOpenTeamLogs, onOpenMatchups, profileOpen = false }: {
  league: 'NFL' | 'NBA'; query: string; favorites: FavoriteTarget[];
  onQueryChange: (query: string) => void; toggle: (favorite: FavoriteTarget) => void;
  openNFL: (player: NFLSkillPlayer, team: Team) => void; games?: Game[];
  onLeagueChange: (league: 'NFL' | 'NBA') => void;
  onOpenTeam: (team: Team, season?: number) => void;
  onOpenTeamLogs: () => void; onOpenMatchups: () => void;
  profileOpen?: boolean;
}) {
  const [groups, setGroups] = useState(() => readStatHubGroups(league));
  const [season, setSeason] = useState(() => readStatHubDirectory(league)?.season);
  const [teamId, setTeamId] = useState('All'), [position, setPosition] = useState('All');
  const [favoritesOnly, setFavoritesOnly] = useState(false), [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false), [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [profile, setProfile] = useState<{ player: NBAPlayer; team: Team } | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const profileWasOpen = useRef(false);
  useEffect(() => {
    const isOpen = !!profile || profileOpen;
    if (profileWasOpen.current && !isOpen) searchInput.current?.focus({ preventScroll: true });
    profileWasOpen.current = isOpen;
  }, [profile, profileOpen]);
  useEffect(() => {
    const update = () => { setGroups(readStatHubGroups(league)); setSeason(readStatHubDirectory(league)?.season); };
    const subscriptions = ['teamDirectory', 'nflStatHubTeam', 'nbaRoster'] as const;
    const stops = subscriptions.map(kind => subscribeRenderSnapshots(update, { kind }));
    void restoreStatSnapshots().then(update);
    update();
    return () => stops.forEach(stop => stop());
  }, [league]);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false, force = retry > 0;
    const refresh = async () => {
      if (pending || controller.signal.aborted) return;
      if (!navigator.onLine) { setError('Offline: saved players and logs remain available. Connect to download missing stats.'); return; }
      pending = true; setLoading(true); setError('');
      const forceThisRun = force; force = false;
      try {
        await warmStatHubLibrary(league, controller.signal, (label, failures) => {
          if (!controller.signal.aborted) { setProgress(label); setError(failures.length ? `${failures.length} downloads could not refresh. ${failures.at(-1)}` : ''); }
        }, forceThisRun);
      } catch (cause) {
        if (!controller.signal.aborted) {
          console.error('Stat Hub library refresh failed', cause);
          setError(cause instanceof Error ? cause.message : 'Player library could not refresh. Saved players remain available.');
        }
      } finally { pending = false; if (!controller.signal.aborted) setLoading(false); }
    };
    void refresh();
    const stop = subscribeForegroundRefresh(() => void refresh());
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(); }, statHubWeek);
    return () => { controller.abort(); stop(); window.clearInterval(timer); };
  }, [league, retry]);
  const target = (player: { id: string; name: string; position: string }, team: Team): FavoriteTarget => ({
    key: `player:${league === 'NFL' ? 'football/nfl' : 'basketball/nba'}:${player.id}`, type: 'player',
    id: player.id, name: player.name, shortName: player.name, position: player.position, teamId: team.id, teamName: team.name,
    teamAbbr: team.abbr, feedPath: league === 'NFL' ? 'football/nfl' : 'basketball/nba',
  });
  const teamTarget = (team: Team): FavoriteTarget => ({
    key: `team:${league === 'NFL' ? 'football/nfl' : 'basketball/nba'}:${team.id}`, type: 'team',
    id: team.id, name: team.name, shortName: team.abbr, feedPath: league === 'NFL' ? 'football/nfl' : 'basketball/nba',
  });
  const positions = [...new Set(groups.flatMap(group => group.players.map(player => player.position)))].sort();
  const search = query.trim().toLowerCase();
  const searching = search.length >= 2;
  const showResults = searching || favoritesOnly || teamId !== 'All' || position !== 'All';
  const visible = groups.filter(group => teamId === 'All' || group.team.id === teamId).map(group => {
    const teamMatchesSearch = searching && `${group.team.name} ${group.team.abbr}`.toLowerCase().includes(search);
    const isTeamFavorite = favorites.some(favorite => favorite.key === teamTarget(group.team).key);
    const players = group.players.filter(player => {
      const isPlayerFavorite = favorites.some(favorite => favorite.key === target(player, group.team).key);
      const matchesSearch = !searching || `${player.name} ${player.position}`.toLowerCase().includes(search);
      return matchesSearch && (position === 'All' || player.position === position)
        && (!favoritesOnly || isPlayerFavorite);
    }).sort((a, b) => a.name.localeCompare(b.name));
    return { ...group, players, teamMatchesSearch, isTeamFavorite };
  }).filter(group => group.players.length > 0 || (group.teamMatchesSearch && (!favoritesOnly || group.isTeamFavorite))
    || (favoritesOnly && group.isTeamFavorite));
  const visibleCount = visible.reduce((count, group) => count + group.players.length
    + ((group.teamMatchesSearch && (!favoritesOnly || group.isTeamFavorite)) || favoritesOnly && group.isTeamFavorite ? 1 : 0), 0);
  const upcomingFor = (team: Team) => games.filter(game => game.status === 'UPCOMING'
    && (game.home.id === team.id || game.away.id === team.id))
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))[0];
  if (profile && season) return <PlayerProfile embedded player={profile.player} team={profile.team} season={season}
    upcoming={upcomingFor(profile.team)} favorites={favorites} toggle={toggle} cacheAge={statHubWeek} close={() => setProfile(null)} />;
  return <section className="nfl-players-directory stat-hub-workspace" aria-label={`${league} saved player library`} hidden={profileOpen}>
    <StatHubHeader sport={league} variant="search" />
    <form className="stat-hub-search" role="search" onSubmit={event => { event.preventDefault(); onQueryChange(searchInput.current?.value ?? query); }}>
      <label htmlFor="stat-hub-search-input">Search any NFL or NBA player or team</label>
      <div className="stat-hub-search-field"><Search size={20} aria-hidden="true" />
        <input id="stat-hub-search-input" ref={searchInput} type="search" autoComplete="off"
          placeholder="Search any player or team..." value={query} onChange={event => onQueryChange(event.target.value)} />
        <button type="submit" aria-label="Search players and teams"><ArrowRight size={20} aria-hidden="true" /></button>
      </div>
    </form>
    <div className="stat-hub-filters">
      <div className="stat-hub-leagues" role="group" aria-label="Choose a league">
        {(['NFL', 'NBA'] as const).map(item => <button type="button" key={item} aria-pressed={league === item}
          onClick={() => { if (league !== item) { setTeamId('All'); setPosition('All'); onLeagueChange(item); } }}>{item}</button>)}
      </div>
      <label>Team<select value={teamId} onChange={event => setTeamId(event.target.value)}><option value="All">All teams</option>
        {groups.map(group => <option key={group.team.id} value={group.team.id}>{group.team.name}</option>)}</select></label>
      <label>Position<select value={position} onChange={event => setPosition(event.target.value)}><option value="All">All positions</option>
        {positions.map(item => <option key={item}>{item}</option>)}</select></label>
      <button type="button" className={`stat-hub-favorites-filter${favoritesOnly ? ' active' : ''}`} aria-pressed={favoritesOnly}
        onClick={() => setFavoritesOnly(value => !value)}><Star size={14} aria-hidden="true" />Favorites</button>
      <button type="button" className="stat-hub-refresh" disabled={loading || !navigator.onLine}
        onClick={() => setRetry(value => value + 1)}>Refresh saved stats</button>
    </div>
    {error && <p className="feed-warning" role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p>}
    {query.trim().length === 1 && teamId === 'All' && position === 'All' && !favoritesOnly && <p className="stat-hub-empty" role="status">Enter one more character to search the league.</p>}
    {showResults ? <>
      <div className="stat-hub-library-status"><b>{visibleCount} matching {visibleCount === 1 ? 'result' : 'results'}</b>
        <span role="status">{loading ? `Updating saved data: ${progress || 'team directory'}` : 'Select a player for their profile, or a team for its game logs.'}</span></div>
      <div className="stat-hub-results">{visible.map(group => {
        const teamResult = group.teamMatchesSearch || favoritesOnly && group.isTeamFavorite;
        const teamFavorite = teamTarget(group.team);
        return <section className="stat-hub-result-group" key={group.team.id}>
          <header className="stat-hub-result-heading">
            <TeamAbbrMark abbr={group.team.abbr} color={group.team.color} name={group.team.name} />
            <span><b>{group.team.name}</b><small>{group.players.length} matching {group.players.length === 1 ? 'player' : 'players'}</small></span>
            {teamResult && <button type="button" className="stat-hub-team-open" onClick={() => onOpenTeam(group.team, season)}>
              Team game logs <ChevronRight size={15} aria-hidden="true" />
            </button>}
            <button type="button" className="favorite-star-button" aria-label={`${group.isTeamFavorite ? 'Unfavorite' : 'Favorite'} ${group.team.name}`}
              aria-pressed={group.isTeamFavorite} onClick={() => toggle(teamFavorite)}><Star size={15} aria-hidden="true" /></button>
          </header>
          <div className="nfl-directory-player-list">{group.players.map(player => {
            const playerFavorite = target(player, group.team);
            const isFavorite = favorites.some(favorite => favorite.key === playerFavorite.key);
            return <div className="nfl-directory-player" key={player.id}>
              <button type="button" className="nfl-directory-player-main" aria-label={`View ${player.name} stats`} onClick={() => {
                if ('recentGames' in player) openNFL(player, group.team); else setProfile({ player, team: group.team });
              }}><span><b>{player.name}</b><small>{player.position}{player.jersey && ` · #${player.jersey}`}</small></span>
                <span className="stat-hub-open">View stats <ChevronRight size={14} aria-hidden="true" /></span></button>
              <button type="button" className="favorite-star-button" aria-label={`${isFavorite ? 'Unfavorite' : 'Favorite'} ${player.name}`}
                aria-pressed={isFavorite} onClick={() => toggle(playerFavorite)}><Star size={15} aria-hidden="true" /></button>
            </div>;
          })}</div>
        </section>;
      })}</div>
      {!visible.length && <p className="stat-hub-empty" role="status">{groups.some(group => group.players.length)
        ? 'No players or teams match these filters.'
        : loading ? 'Downloading rosters. Search results appear as teams are saved.' : 'No saved players yet. Connect and refresh to download the league rosters.'}</p>}
    </> : <>
      <div className="stat-hub-welcome-cards" aria-label="How Stat Hub works">
        <article><Zap size={22} aria-hidden="true" /><b>1. Find a player</b><p>Search an NFL or NBA player or team instantly.</p></article>
        <article><BarChart3 size={22} aria-hidden="true" /><b>2. View stats</b><p>Explore real game logs, stat splits, and trends.</p></article>
        <article><Trophy size={22} aria-hidden="true" /><b>3. Get the edge</b><p>Review saved projections alongside actual results.</p></article>
      </div>
      <nav className="stat-hub-quick-links" aria-label="More Stat Hub tools">
        <span>More tools</span>
        <button type="button" onClick={onOpenTeamLogs}>Team Game Logs <ChevronRight size={14} aria-hidden="true" /></button>
        <button type="button" onClick={onOpenMatchups}>Matchup players <ChevronRight size={14} aria-hidden="true" /></button>
      </nav>
      <div className="stat-hub-library-status"><b>{loading ? 'Updating player library' : `${league} player library`}</b>
        <span role="status">{loading ? `Saved data: ${progress || 'team directory'}` : 'Search to find a player or team.'}</span></div>
    </>}
  </section>;
}
