export type NHLGameSample = {
  eventId: string; date: string; teamId: string; opponentId: string; home: boolean; backToBack: boolean;
  goals: number; allowed: number;
};
export type NHLPlayerSample = NHLGameSample & { playerId: string; playerGoals: number; assists: number };

export function simulateNHLGame(game: { eventId: string; kickoff: string; homeId: string; awayId: string; homeBackToBack: boolean; awayBackToBack: boolean },
  history: NHLGameSample[], roster: { id: string; teamId: string; name: string }[], appearances: NHLPlayerSample[], now: number,
  calibration = { goals: 1, assists: 1 }) {
  const cutoff = Math.min(now, Date.parse(game.kickoff));
  if (!Number.isFinite(cutoff) || now >= Date.parse(game.kickoff) || game.homeId === game.awayId) return null;
  let state = 2166136261;
  for (const char of `${game.eventId}:${game.kickoff}`) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) | 0; return (state >>> 0) / 4294967296; };
  const valid = (row: NHLGameSample) => Date.parse(row.date) < cutoff && [row.goals, row.allowed].every(value => Number.isInteger(value) && value >= 0);
  const recent = <Sample extends NHLGameSample>(rows: Sample[]) => [...new Map(rows.filter(valid)
    .sort((first, second) => Date.parse(second.date) - Date.parse(first.date)).map(row => [row.eventId, row])).values()].slice(0, 100);
  const weights = (rows: NHLGameSample[], opponent: string, home: boolean, backToBack: boolean) => rows.map((row, index) =>
    (index < 10 ? 2 : 1) * (row.opponentId === opponent ? 1.4 : 1) * (row.home === home ? 1.25 : 1)
    * (row.backToBack === backToBack ? 1.2 : 1));
  const home = recent(history.filter(row => row.teamId === game.homeId));
  const away = recent(history.filter(row => row.teamId === game.awayId));
  if (home.length < 10 || away.length < 10) return null;
  const prepare = (rows: NHLGameSample[], teamId: string, opponent: string, homeSide: boolean, backToBack: boolean) => {
    const players = roster.filter(player => player.teamId === teamId).flatMap(player => {
      const samples = recent(appearances.filter(row => row.playerId === player.id && [row.playerGoals, row.assists]
        .every(value => Number.isInteger(value) && value >= 0) && row.playerGoals + row.assists <= row.goals));
      const sampleWeights = weights(samples, opponent, homeSide, backToBack);
      const total = sampleWeights.reduce((sum, weight) => sum + weight, 0) || 1;
      return [{ ...player, games: samples.length,
        goals: samples.reduce((sum, row, index) => sum + row.playerGoals * sampleWeights[index], 0) / total,
        assists: samples.reduce((sum, row, index) => sum + row.assists * sampleWeights[index], 0) / total }];
    });
    return { rows, weights: weights(rows, opponent, homeSide, backToBack), players };
  };
  const homePool = prepare(home, game.homeId, game.awayId, true, game.homeBackToBack);
  const awayPool = prepare(away, game.awayId, game.homeId, false, game.awayBackToBack);
  const pick = (pool: typeof homePool) => {
    let target = random() * pool.weights.reduce((sum, weight) => sum + weight, 0);
    return pool.rows[pool.weights.findIndex(weight => (target -= weight) < 0)] ?? pool.rows[pool.rows.length - 1];
  };
  const runs = 1000;
  const scorelines = new Map<string, { home: number; away: number; count: number; overtime: number }>();
  let homeWins = 0, overtime = 0;
  for (let run = 0; run < runs; run++) {
    const host = pick(homePool), visitor = pick(awayPool);
    let homeGoals = Math.floor((host.goals + visitor.allowed) / 2 * calibration.goals + random());
    let awayGoals = Math.floor((visitor.goals + host.allowed) / 2 * calibration.goals + random());
    const wentToOvertime = homeGoals === awayGoals;
    if (wentToOvertime) {
      overtime++;
      if (random() < .5) homeGoals++; else awayGoals++;
    }
    homeWins += Number(homeGoals > awayGoals);
    const key = `${homeGoals}:${awayGoals}`;
    const scoreline = scorelines.get(key) ?? { home: homeGoals, away: awayGoals, count: 0, overtime: 0 };
    scoreline.count++;
    scoreline.overtime += Number(wentToOvertime);
    scorelines.set(key, scoreline);
  }
  const projectedHomeWin = homeWins >= runs / 2;
  const scoreline = [...scorelines.values()].filter(score => (score.home > score.away) === projectedHomeWin)
    .sort((first, second) => second.count - first.count)[0];
  const { home: homeScore, away: awayScore } = scoreline;
  const projectedOvertime = scoreline.overtime > scoreline.count / 2;
  const assign = (pool: typeof homePool, score: number) => {
    const lines = pool.players.map(player => ({ id: player.id, teamId: player.teamId, name: player.name, games: player.games, goals: 0, assists: 0, points: 0 }));
    const choose = (metric: 'goals' | 'assists', excluded: number[]) => {
      const weights = pool.players.map((player, index) => excluded.includes(index) ? 0 : player[metric] + (metric === 'goals' ? 0.01 : 0));
      let target = random() * weights.reduce((sum, weight) => sum + weight, 0);
      return weights.findIndex(weight => (target -= weight) < 0);
    };
    for (let goal = 0; goal < score; goal++) {
      const scorer = choose('goals', []);
      if (scorer < 0) break;
      lines[scorer].goals++;
      lines[scorer].points++;
      const credited = [scorer];
      for (let assist = 0; assist < 2; assist++) {
        if (random() >= Math.min(1, (assist === 0 ? 0.85 : 0.65) * calibration.assists)) break;
        const helper = choose('assists', credited);
        if (helper < 0) break;
        credited.push(helper);
        lines[helper].assists++;
        lines[helper].points++;
      }
    }
    return lines;
  };
  const players = [...assign(homePool, homeScore), ...assign(awayPool, awayScore)];
  return { scorelineVersion: 2, runs, homeScore, awayScore, projectedOvertime, overtimeProbability: overtime / runs, homeWinProbability: homeWins / runs,
    history: { home: home.length, away: away.length }, players };
}