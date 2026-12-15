import { array, object, text } from './gamewaire.ts';
import { publicJSON } from './gamewaireSources.ts';
import { simulateNHLGame, type NHLGameSample, type NHLPlayerSample } from './nhlSimulation.ts';

const east = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const previous = (date: string) => new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
const completed = (state: string) => state === 'OFF' || state === 'FINAL';
const number = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const label = (value: unknown) => text(object(value).default);
const team = (value: unknown) => {
  const row = object(value);
  return { id: String(row.id ?? ''), name: label(row.name) || label(row.commonName), abbr: text(row.abbrev), score: number(row.score) ? String(row.score) : '', rawScore: row.score as number };
};
const game = (value: unknown) => {
  const row = object(value);
  return { id: String(row.id ?? ''), date: text(row.startTimeUTC), day: text(row.gameDate), state: text(row.gameState), schedule: text(row.gameScheduleState),
    type: row.gameType, season: Number(row.season), away: team(row.awayTeam), home: team(row.homeTeam),
    clock: text(object(row.clock).timeRemaining), period: object(row.periodDescriptor).number };
};
const load = async (path: string, fetcher: typeof fetch) => object(await publicJSON(`https://api-web.nhle.com/v1/${path}`, fetcher));

export async function nhlScoreboard(date: string, fetcher: typeof fetch) {
  return array((await load(`score/${date}`, fetcher)).games).map(game).filter(row => row.day === date && row.home.id && row.away.id).map(row => {
    const live = row.state === 'LIVE' || row.state === 'CRIT';
    const pregame = ['FUT', 'PRE'].includes(row.state) && row.schedule === 'OK' && [2, 3].includes(Number(row.type));
    return { ...row, sides: [row.away, row.home], live, pregame, status: completed(row.state) ? 'Final' : live ? `P${row.period ?? ''} ${row.clock}` : row.schedule !== 'OK' ? row.schedule : new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(row.date)) };
  });
}

export async function nhlProjection(target: Awaited<ReturnType<typeof nhlScoreboard>>[number], fetcher: typeof fetch, now = Date.now()) {
  if (!target.pregame || !/^\d{8}$/.test(String(target.season)) || now >= Date.parse(target.date) - 30 * 60000) return null;
  const sides = [target.home, target.away];
  if (!sides.every(side => /^[A-Z]{3}$/.test(side.abbr))) return null;
  const pools = await Promise.all(sides.map(async side => {
    const [current, prior, lineup] = await Promise.all([
      load(`club-schedule-season/${side.abbr}/${target.season}`, fetcher),
      load(`club-schedule-season/${side.abbr}/${target.season - 10001}`, fetcher).catch(() => ({} as Awaited<ReturnType<typeof load>>)),
      load(`roster/${side.abbr}/current`, fetcher),
    ]);
    const rows = [...new Map([...array(current.games), ...array(prior.games)].map(game).map(row => [row.id, row])).values()]
      .filter(row => completed(row.state) && [2, 3].includes(Number(row.type)) && Date.parse(row.date) + 6 * 3600000 < now
        && (row.home.id === side.id || row.away.id === side.id));
    const days = new Set(rows.map(row => row.day));
    const history: NHLGameSample[] = rows.sort((first, second) => Date.parse(second.date) - Date.parse(first.date)).flatMap(row => {
      const home = row.home.id === side.id;
      const [own, opponent] = home ? [row.home, row.away] : [row.away, row.home];
      return number(own.rawScore) && number(opponent.rawScore) ? [{ eventId: row.id, date: row.date, teamId: side.id, opponentId: opponent.id,
        home, backToBack: days.has(previous(row.day)), goals: own.rawScore, allowed: opponent.rawScore }] : [];
    }).slice(0, 100);
    const roster = [...array(lineup.forwards), ...array(lineup.defensemen)].map(object).map(player => ({ id: String(player.id), teamId: side.id,
      name: `${label(player.firstName)} ${label(player.lastName)}`.trim() })).filter(player => /^\d+$/.test(player.id) && player.name);
    return { history, roster, backToBack: days.has(previous(east.format(new Date(target.date)))) };
  }));
  const samples = pools.flatMap(pool => pool.history.slice(0, 10));
  const appearances: NHLPlayerSample[] = [];
  const boxes = new Map<string, ReturnType<typeof load>>();
  for (let offset = 0; offset < samples.length; offset += 5) {
    await Promise.all(samples.slice(offset, offset + 5).map(async row => {
      if (!/^\d+$/.test(row.eventId)) return;
      const pending = boxes.get(row.eventId) ?? load(`gamecenter/${row.eventId}/boxscore`, fetcher).catch(() => ({} as Awaited<ReturnType<typeof load>>));
      boxes.set(row.eventId, pending);
      const box = await pending;
      const skaters = object(object(box.playerByGameStats)[row.home ? 'homeTeam' : 'awayTeam']);
      for (const player of [...array(skaters.forwards), ...array(skaters.defense)].map(object)) {
        if (number(player.goals) && number(player.assists) && /^\d+$/.test(String(player.playerId)))
          appearances.push({ ...row, playerId: String(player.playerId), playerGoals: player.goals as number, assists: player.assists as number });
      }
    }));
  }
  return simulateNHLGame({ eventId: target.id, kickoff: target.date, homeId: target.home.id, awayId: target.away.id,
    homeBackToBack: pools[0].backToBack, awayBackToBack: pools[1].backToBack }, pools.flatMap(pool => pool.history), pools.flatMap(pool => pool.roster), appearances, now);
}