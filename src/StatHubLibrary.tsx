import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { ArrowRight, BarChart3, ChevronRight, Search, Star, Trophy, Zap } from 'lucide-react';
import { PlayerProfile } from './NBAExperience';
import StatHubHeader from './StatHubHeader';
import TeamAbbrMark from './TeamAbbrMark';
import { readStatHubGroups, statHubLeagues, statHubWeek, warmStatHubLibrary } from './services/statHubLibrary';
import type { StatHubLeague } from './services/statHubLibrary';
import { restoreStatSnapshots, subscribeRenderSnapshots } from './services/renderSnapshots';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';
import type { FavoriteTarget, Game, NFLSkillPlayer, Team } from './services/sportsData';
import type { NBAPlayer } from './services/nbaData';

const feedPaths = { NFL: 'football/nfl', NBA: 'basketball/nba' } as const;
const teamKey = (league: StatHubLeague, id: string) => `team:${feedPaths[league]}:${id}`;
const incompleteRefreshNotice = 'Some stats could not update. Previously saved stats remain available.';

export default function StatHubLibrary({ query, onQueryChange, favorites, toggle, openNFL, nbaGames,
  onOpenTeam, onOpenTeamLogs, onOpenMatchups, searchInput, profileOpen = false }: {
  query: string; favorites: FavoriteTarget[];
  onQueryChange: (query: string) => void; toggle: (favorite: FavoriteTarget) => void;
  openNFL: (player: NFLSkillPlayer, team: Team) => void; nbaGames: Game[];
  onOpenTeam: (league: StatHubLeague, team: Team, season: number) => void;
  onOpenTeamLogs: () => void; onOpenMatchups: () => void;
  searchInput: RefObject<HTMLInputElement>;
  profileOpen?: boolean;
}) {
  const [groups, setGroups] = useState(readStatHubGroups);
  const [teamFilter, setTeamFilter] = useState('All'), [position, setPosition] = useState('All');
  const [favoritesOnly, setFavoritesOnly] = useState(false), [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false), [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const [profile, setProfile] = useState<{ player: NBAPlayer; team: Team; season: number } | null>(null);
  const profileWasOpen = useRef(false);
  useEffect(() => {
    const isOpen = !!profile || profileOpen;
    if (profileWasOpen.current && !isOpen) searchInput.current?.focus({ preventScroll: true });
    profileWasOpen.current = isOpen;
  }, [profile, profileOpen, searchInput]);
  useEffect(() => {
    const update = () => setGroups(readStatHubGroups());
    const subscriptions = ['teamDirectory', 'nflStatHubTeam', 'nbaRoster', 'nbaLeague', 'nbaStatHub'] as const;
    const stops = subscriptions.map(kind => subscribeRenderSnapshots(update, { kind }));
    void restoreStatSnapshots().then(update);
    update();
    return () => stops.forEach(stop => stop());
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false, force = retry > 0;
    const refresh = async () => {
      if (pending || controller.signal.aborted) return;
      if (!navigator.onLine) { setNotice('Offline: saved players and logs remain available. Connect to download missing stats.'); return; }
      pending = true; setLoading(true); setNotice(''); setProgress('');
      const forceThisRun = force; force = false;
      let incomplete = false;
      try {
        await warmStatHubLibrary(controller.signal, (label, failures) => {
          incomplete = failures.length > 0;
          if (!controller.signal.aborted) setProgress(label);
        }, forceThisRun);
        if (!controller.signal.aborted && incomplete) setNotice(incompleteRefreshNotice);
      } catch (cause) {
        if (!controller.signal.aborted) {
          console.error('Stat Hub library refresh failed', cause);
          setNotice(incompleteRefreshNotice);
        }
      } finally { pending = false; if (!controller.signal.aborted) setLoading(false); }
    };
    void refresh();
    const stop = subscribeForegroundRefresh(() => void refresh());
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(); }, statHubWeek);
    return () => { controller.abort(); stop(); window.clearInterval(timer); };
  }, [retry]);
  const favoriteKeys = new Set(favorites.map(favorite => favorite.key));
  const target = (player: { id: string; name: string; position: string }, team: Team, league: StatHubLeague): FavoriteTarget => ({
    key: `player:${feedPaths[league]}:${player.id}`, type: 'player',
    id: player.id, name: player.name, shortName: player.name, position: player.position, teamId: team.id, teamName: team.name,
    teamAbbr: team.abbr, feedPath: feedPaths[league],
  });
  const teamTarget = (team: Team, league: StatHubLeague): FavoriteTarget => ({
    key: teamKey(league, team.id), type: 'team',
    id: team.id, name: team.name, shortName: team.abbr, feedPath: feedPaths[league],
  });
  const positions = [...new Set(groups.flatMap(group => group.players.map(player => player.position)))].sort();
  const search = query.trim().toLowerCase();
  const searching = search.length >= 2;
  const showResults = searching || favoritesOnly || teamFilter !== 'All' || position !== 'All';
  const visible = (showResults ? groups : []).filter(group => teamFilter === 'All' || teamFilter === teamKey(group.league, group.team.id)).map(group => {
    const teamMatchesSearch = searching && `${group.team.name} ${group.team.abbr}`.toLowerCase().includes(search);
    const teamFavorite = teamTarget(group.team, group.league);
    const isTeamFavorite = favoriteKeys.has(teamFavorite.key);
    const teamResult = (teamMatchesSearch || favoritesOnly && !searching) && (!favoritesOnly || isTeamFavorite);
    const players = group.players.filter(player => {
      const matchesSearch = !searching || `${player.name} ${player.position}`.toLowerCase().includes(search);
      return matchesSearch && (position === 'All' || player.position === position)
        && (!favoritesOnly || favoriteKeys.has(target(player, group.team, group.league).key));
    }).sort((a, b) => a.name.localeCompare(b.name));
    return { ...group, players, teamResult, teamFavorite, isTeamFavorite };
  }).filter(group => group.players.length > 0 || group.teamResult);
  const visibleCount = visible.reduce((count, group) => count + group.players.length + Number(group.teamResult), 0);
  if (profile) {
    const upcoming = nbaGames.filter(game => game.status === 'UPCOMING'
      && (game.home.id === profile.team.id || game.away.id === profile.team.id))
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))[0];
    return <PlayerProfile embedded player={profile.player} team={profile.team} season={profile.season}
      upcoming={upcoming} favorites={favorites} toggle={toggle} cacheAge={statHubWeek} close={() => setProfile(null)} />;
  }
  return <section className="nfl-players-directory stat-hub-workspace" aria-label="NFL and NBA player library" hidden={profileOpen}>
    <StatHubHeader variant="search" />
    <form className="stat-hub-search" role="search" onSubmit={event => { event.preventDefault(); onQueryChange(searchInput.current?.value ?? query); }}>
      <label htmlFor="stat-hub-search-input">Search any NFL or NBA player or team</label>
      <div className="stat-hub-search-field"><Search size={20} aria-hidden="true" />
        <input id="stat-hub-search-input" ref={searchInput} type="search" autoComplete="off"
          placeholder="Search any player or team..." value={query} onChange={event => onQueryChange(event.target.value)} />
        <button type="submit" aria-label="Search players and teams"><ArrowRight size={20} aria-hidden="true" /></button>
      </div>
    </form>
    <div className="stat-hub-filters">
      <label>Team<select value={teamFilter} onChange={event => setTeamFilter(event.target.value)}><option value="All">All teams</option>
        {statHubLeagues.map(league => <optgroup key={league} label={league}>{groups.filter(group => group.league === league).map(group => {
          const key = teamKey(league, group.team.id);
          return <option key={key} value={key}>{group.team.name}</option>;
        })}</optgroup>)}</select></label>
      <label>Position<select value={position} onChange={event => setPosition(event.target.value)}><option value="All">All positions</option>
        {positions.map(item => <option key={item}>{item}</option>)}</select></label>
      <button type="button" className={`stat-hub-favorites-filter${favoritesOnly ? ' active' : ''}`} aria-pressed={favoritesOnly}
        onClick={() => setFavoritesOnly(value => !value)}><Star size={14} aria-hidden="true" />Favorites</button>
      <button type="button" className="stat-hub-refresh" disabled={loading || !navigator.onLine}
        onClick={() => setRetry(value => value + 1)}>Refresh saved stats</button>
    </div>
    {notice && <p className="stat-hub-refresh-note" role="status">{notice}</p>}
    {query.trim().length === 1 && !showResults && <p className="stat-hub-empty" role="status">Enter one more character to search NFL and NBA.</p>}
    {showResults ? <>
      <div className="stat-hub-library-status"><b>{visibleCount} matching {visibleCount === 1 ? 'result' : 'results'}</b>
        <span role="status">{loading ? `Updating saved data: ${progress || 'team directory'}` : 'Select a player for their profile, or a team for its game logs.'}</span></div>
      <div className="stat-hub-results">{visible.map(group =>
        <section className="stat-hub-result-group" key={group.teamFavorite.key}>
          <header className="stat-hub-result-heading">
            <TeamAbbrMark abbr={group.team.abbr} color={group.team.color} name={group.team.name} />
            <span><b>{group.team.name}</b><small>{group.league} · {group.players.length} matching {group.players.length === 1 ? 'player' : 'players'}</small></span>
            {group.teamResult && <button type="button" className="stat-hub-team-open" aria-label={`View ${group.team.name} ${group.league} team profile`} onClick={() => onOpenTeam(group.league, group.team, group.season)}>
              Team profile <ChevronRight size={15} aria-hidden="true" />
            </button>}
            <button type="button" className="favorite-star-button" aria-label={`${group.isTeamFavorite ? 'Unfavorite' : 'Favorite'} ${group.team.name}`}
              aria-pressed={group.isTeamFavorite} onClick={() => toggle(group.teamFavorite)}><Star size={15} aria-hidden="true" /></button>
          </header>
          <div className="nfl-directory-player-list">{group.players.map(player => {
            const playerFavorite = target(player, group.team, group.league);
            const isFavorite = favoriteKeys.has(playerFavorite.key);
            return <div className="nfl-directory-player" key={player.id}>
              <button type="button" className="nfl-directory-player-main" aria-label={`View ${player.name} stats`} onClick={() => {
                if ('recentGames' in player) openNFL(player, group.team); else setProfile({ player, team: group.team, season: group.season });
              }}><span><b>{player.name}</b><small>{player.position}{player.jersey && ` · #${player.jersey}`}</small></span>
                <span className="stat-hub-open">View stats <ChevronRight size={14} aria-hidden="true" /></span></button>
              <button type="button" className="favorite-star-button" aria-label={`${isFavorite ? 'Unfavorite' : 'Favorite'} ${player.name}`}
                aria-pressed={isFavorite} onClick={() => toggle(playerFavorite)}><Star size={15} aria-hidden="true" /></button>
            </div>;
          })}</div>
        </section>)}</div>
      {!visible.length && <p className="stat-hub-empty" role="status">{loading
        ? 'No matches yet. Search results update as rosters are saved.'
        : groups.some(group => group.players.length) ? 'No players or teams match these filters.'
          : 'No saved players yet. Connect and refresh to download NFL and NBA rosters.'}</p>}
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
      <div className="stat-hub-library-status"><b>{loading ? 'Updating player library' : 'NFL and NBA player library'}</b>
        <span role="status">{loading ? `Saved data: ${progress || 'team directory'}` : 'Search to find a player or team.'}</span></div>
    </>}
  </section>;
}
