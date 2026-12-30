import { mapEvent, readTeam } from './sportsData.ts';
import type { Game, Team } from './sportsData.ts';
import { readRenderSnapshot, saveRenderSnapshot } from './renderSnapshots.ts';
import { espnWebSportsBase, fetchStaticSports, readSportsDatabase } from './sportsDatabase.ts';

export type TeamLogLeague = 'NBA' | 'NFL';
export type TeamLogEntry = { game: Game; seasonType: 1 | 2 | 3 };
export type TeamLogDirectory = { teams: Team[]; season: number };
export function teamLogGameColors(game: Game, teams: Team[]): Game {
  const colored = (team: Team) => {
    const color = teams.find(item => item.id === team.id)?.color;
    return color && /^#?[a-f\d]{6}$/i.test(color) ? { ...team, color } : team;
  };
  return { ...game, away: colored(game.away), home: colored(game.home) };
}
const base = 'https://site.api.espn.com/apis/site/v2/sports';
const path = (league: TeamLogLeague) => league === 'NBA' ? 'basketball/nba' : 'football/nfl';
const leagueSize = { NBA: 30, NFL: 32 } as const;
export const teamStandingsUrl = (league: TeamLogLeague, season?: number) =>
  `https://site.web.api.espn.com/apis/v2/sports/${path(league)}/standings?${season === undefined ? '' : `season=${season}&`}type=0&level=2`;
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
export const teamLogKey = (league: TeamLogLeague, teamId: string, season: number) => `${league}:${teamId}:${season}`;
export const teamSeasonLabel = (league: TeamLogLeague, season: number) => league === 'NBA' ? `${season - 1}-${String(season).slice(-2)}` : String(season);
export const teamLogResult = (game: Game, teamId: string) => {
  const own = game.home.id === teamId ? game.home : game.away;
  const opponent = game.home.id === teamId ? game.away : game.home;
  return own.score > opponent.score ? 'W' : own.score < opponent.score ? 'L' : 'T';
};

function readDirectoryEntries(entries: unknown, year: unknown): TeamLogDirectory {
  const season = Number(year);
  if (!Array.isArray(entries) || !Number.isInteger(season) || season < 2002)
    throw new Error('Team directory or current season is unavailable.');
  if (entries.some(entry => !text(object(object(entry).team).displayName) || !text(object(object(entry).team).abbreviation)))
    throw new Error('Team directory returned incomplete team identities.');
  const teams = entries.map(entry => {
    const team = readTeam(entry);
    return /^#?[a-f\d]{6}$/i.test(text(object(object(entry).team).color)) ? team : { ...team, color: '' };
  });
  if (!teams.length || teams.some(team => !/^\d+$/.test(team.id) || !team.name || !team.abbr))
    throw new Error('Team directory returned incomplete teams.');
  return { teams: [...new Map(teams.map(team => [team.id, team])).values()].sort((a, b) => a.name.localeCompare(b.name)), season };
}

export function parseTeamLogDirectory(payload: unknown): TeamLogDirectory {
  const league = object(list(object(list(object(payload).sports)[0]).leagues)[0]);
  return readDirectoryEntries(league.teams, object(league.season).year ?? league.year);
}

function readStandingsDirectory(payload: unknown, league: TeamLogLeague): TeamLogDirectory {
  const standings = object(payload);
  if (standings.abbreviation !== league) throw new Error('Team standings returned the wrong league.');
  const entries = (group: unknown): unknown[] => {
    const section = object(group);
    return [...list(object(section.standings).entries), ...list(section.children).flatMap(entries)];
  };
  return readDirectoryEntries(entries(standings), object(standings.season).year);
}

export function parseTeamGameLog(payload: unknown, league: TeamLogLeague, teamId: string, season: number, seasonType: 1 | 2 | 3, now = Date.now()): TeamLogEntry[] {
  const data = object(payload), seasonData = object(data.requestedSeason ?? data.season);
  if (!Array.isArray(data.events) || text(object(data.team).id) !== teamId)
    throw new Error('Team schedule returned a different team, season, or malformed game list.');
  const reportedYear = Number(seasonData.year);
  // An empty historical phase can report only the feed's current season.
  if (!data.events.length && data.requestedSeason === undefined && Number.isInteger(reportedYear) && reportedYear >= 2002) return [];
  if (reportedYear !== season) throw new Error('Team schedule returned a different season.');
  if (data.events.length && Number(seasonData.type) !== seasonType)
    throw new Error('Team schedule returned the wrong season phase.');
  const games: TeamLogEntry[] = [];
  for (const raw of data.events) {
    const event = object(raw), competition = object(list(event.competitions)[0]);
    if ((event.season !== undefined && Number(object(event.season).year) !== season)
      || (event.seasonType !== undefined && Number(object(event.seasonType).type) !== seasonType))
      throw new Error('A scheduled game belongs to a different season or phase.');
    const status = object(competition.status ?? event.status), statusType = object(status.type);
    if (statusType.completed !== true || statusType.state !== 'post' || /cancel|postpon|suspend|abandon/i.test(text(statusType.name))) continue;
    const date = text(event.date ?? competition.date);
    if (!Number.isFinite(Date.parse(date))) throw new Error('A completed game has no valid date.');
    if (Date.parse(date) > now) continue;
    const competitors = list(competition.competitors).map(object);
    if (competitors.length !== 2 || !competitors.some(row => text(object(row.team).id) === teamId))
      throw new Error('Completed game does not match the selected team.');
    const normalized = competitors.map(row => {
      if (!/^\d+$/.test(text(object(row.team).id)) || !text(object(row.team).displayName) || !text(object(row.team).abbreviation))
        throw new Error('A completed game has no verified team identity.');
      const score = typeof row.score === 'object' ? object(row.score).value ?? object(row.score).displayValue : row.score;
      if (score === '' || score === undefined || score === null || !Number.isInteger(Number(score)) || Number(score) < 0)
        throw new Error('A completed game is missing a verified final score.');
      return { ...row, score: Number(score) };
    });
    const game = mapEvent({ ...event, date, season: { year: season }, competitions: [{ ...competition, competitors: normalized }] }, {
      league, path: path(league), sport: league === 'NBA' ? 'Basketball' : 'Football',
    });
    if (!game || !/^\d+$/.test(game.eventId) || game.away.id === game.home.id || !game.away.name || !game.home.name)
      throw new Error('A completed matchup is incomplete.');
    games.push({ game, seasonType });
  }
  return [...new Map(games.map(entry => [entry.game.id, entry])).values()]
    .sort((a, b) => Date.parse(b.game.date) - Date.parse(a.game.date) || a.game.id.localeCompare(b.game.id));
}

async function get(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetchStaticSports(url, AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15000)]));
  if (!response.ok) throw new Error(`Team game-log feed returned HTTP ${response.status}.`);
  return response.json();
}
export async function fetchTeamLogDirectory(league: TeamLogLeague, signal?: AbortSignal, refresh = false) {
  const fresh = !refresh && readRenderSnapshot('teamDirectory', league, 300000);
  if (fresh && fresh.teams.length === leagueSize[league]) return fresh;
  const saved = readRenderSnapshot('teamDirectory', league);
  const validate = (data: TeamLogDirectory) => {
    if (data.teams.length !== leagueSize[league]) throw new Error(`The ${league} directory did not return all ${leagueSize[league]} teams.`);
    if (saved && data.season < saved.season) throw new Error(`The ${league} directory returned an older season than the saved copy.`);
    return data;
  };
  let directory: TeamLogDirectory | undefined;
  try {
    const shared = await readSportsDatabase(`${base}/${path(league)}/teams?limit=100`, signal);
    if (shared) directory = validate(parseTeamLogDirectory(await shared.json()));
  } catch (error) {
    signal?.throwIfAborted();
    console.warn(`Shared ${league} team directory unavailable; trying ESPN standings`, error);
  }
  directory ??= validate(readStandingsDirectory(await get(teamStandingsUrl(league), signal), league));
  signal?.throwIfAborted();
  const colors = new Map(saved?.teams.filter(team => team.color).map(team => [`${team.id}:${team.abbr}`, team.color]));
  const data = { ...directory, teams: directory.teams.map(team => ({ ...team, color: team.color || colors.get(`${team.id}:${team.abbr}`) || '' })) };
  saveRenderSnapshot('teamDirectory', league, data);
  return data;
}
export async function fetchTeamGameLog(league: TeamLogLeague, teamId: string, season: number, signal?: AbortSignal, refresh = false) {
  if (!/^\d+$/.test(teamId) || !Number.isInteger(season) || season < 2002 || season > new Date().getFullYear() + 1)
    throw new Error('Choose a valid team and season.');
  const key = teamLogKey(league, teamId, season);
  const saved = !refresh && readRenderSnapshot('teamGameLog', key, 300000);
  if (saved) return saved.entries;
  const entries = (await Promise.all(([1, 2, 3] as const).map(async type =>
    parseTeamGameLog(await get(`${espnWebSportsBase}/${path(league)}/teams/${teamId}/schedule?season=${season}&seasontype=${type}&limit=1000`, signal), league, teamId, season, type))))
    .flat();
  const unique = [...new Map(entries.map(entry => [entry.game.id, entry])).values()]
    .sort((a, b) => Date.parse(b.game.date) - Date.parse(a.game.date) || a.game.id.localeCompare(b.game.id));
  signal?.throwIfAborted();
  saveRenderSnapshot('teamGameLog', key, { entries: unique });
  return unique;
}

export async function fetchTeamRegularGameLog(league: TeamLogLeague, teamId: string, season: number, signal?: AbortSignal) {
  if (!/^\d+$/.test(teamId) || !Number.isInteger(season) || season < 2002 || season > new Date().getFullYear() + 1)
    throw new Error('Choose a valid team and season.');
  const key = `${teamLogKey(league, teamId, season)}:regular`;
  const saved = readRenderSnapshot('teamGameLog', key, 300000) ?? readRenderSnapshot('teamGameLog', teamLogKey(league, teamId, season), 300000);
  if (saved) return saved.entries.filter(row => row.seasonType === 2);
  const entries = parseTeamGameLog(await get(`${espnWebSportsBase}/${path(league)}/teams/${teamId}/schedule?season=${season}&seasontype=2&limit=1000`, signal),
    league, teamId, season, 2);
  signal?.throwIfAborted();
  saveRenderSnapshot('teamGameLog', key, { entries });
  return entries;
}
