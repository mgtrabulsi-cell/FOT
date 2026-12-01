import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function backtest(slates) {
  const history = new Map(), results = [];
  let previousCutoff = -Infinity;
  for (const { cutoff, settledAt, candidates } of slates) {
    if (!Number.isFinite(cutoff) || !Number.isFinite(settledAt) || cutoff <= previousCutoff || settledAt <= cutoff
      || new Set(candidates.map(row => row.playerId)).size !== candidates.length
      || candidates.some(row => !row.playerId || typeof row.name !== 'string' || !row.name || !Number.isInteger(row.publishedTDs) || row.publishedTDs < 1
        || ![true, false, null].includes(row.scored))) throw new Error('Invalid chronological slate or published scorer data.');
    previousCutoff = cutoff;
    const baseline = [...candidates].sort((a, b) => b.publishedTDs - a.publishedTDs || a.name.localeCompare(b.name));
    const rate = row => {
      const prior = (history.get(row.playerId) ?? []).filter(entry => entry.settledAt < cutoff);
      return (prior.filter(entry => entry.scored).length + 5) / (prior.length + 10);
    };
    const learned = [...baseline].sort((a, b) => b.publishedTDs - a.publishedTDs || rate(b) - rate(a));
    const grade = rows => {
      const picks = rows.slice(0, 10);
      return { picks: picks.length, hits: picks.filter(row => row.scored === true).length,
        unknown: picks.filter(row => row.scored === null).length };
    };
    results.push({ cutoff, baseline: grade(baseline), learned: grade(learned) });
    for (const row of candidates) {
      if (row.scored === null) continue;
      const entries = history.get(row.playerId) ?? [];
      entries.push({ settledAt, scored: row.scored });
      history.set(row.playerId, entries);
    }
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('Usage: node scripts/nfl-td-ranking-backtest.mjs <settled-slates.json>');
  console.log(JSON.stringify(backtest(JSON.parse(readFileSync(process.argv[2], 'utf8'))), null, 2));
}
