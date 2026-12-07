import { useEffect, useState } from 'react';
import { loadBotDirectory, loadBotReport, readDirectorySnapshot } from './services/gamewireBot';
import type { BotReport } from './services/gamewireBot';
import { distributionAtLine } from '../supabase/functions/_shared/gamewireBotIntelligence';

const markets = [
  ['player_reception_yds', 'Receiving yards'], ['player_receptions', 'Receptions'],
  ['player_rush_yds', 'Rushing yards'], ['player_pass_yds', 'Passing yards'],
] as const;
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

export default function PropPercentage() {
  const [directory, setDirectory] = useState(readDirectorySnapshot);
  const [query, setQuery] = useState(''), [team, setTeam] = useState(''), [player, setPlayer] = useState('');
  const [market, setMarket] = useState<string>(markets[0][0]), [line, setLine] = useState('');
  const [side, setSide] = useState('atLeast'), [retry, setRetry] = useState(0);
  const [rosterError, setRosterError] = useState('');
  const [report, setReport] = useState<{ id: string; data?: BotReport; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    setRosterError('');
    loadBotDirectory(AbortSignal.any([controller.signal, AbortSignal.timeout(70000)])).then(data => {
      if (!controller.signal.aborted) setDirectory(data);
    }).catch(() => { if (!controller.signal.aborted) setRosterError('Could not refresh NFL players.'); });
    return () => controller.abort();
  }, [retry]);
  useEffect(() => {
    if (!player) return;
    const controller = new AbortController();
    setReport(undefined);
    loadBotReport(player, 'ppr', AbortSignal.any([controller.signal, AbortSignal.timeout(60000)])).then(data => {
      if (!controller.signal.aborted) setReport({ id: player, data });
    }).catch(() => { if (!controller.signal.aborted) setReport({ id: player, error: 'Player projections could not load.' }); });
    return () => controller.abort();
  }, [player, retry]);
  const players = directory?.players ?? [];
  const teams = [...new Map(players.map(row => [row.teamId, row.team])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const matches = players.filter(row => (!team || row.teamId === team) && normalize(row.name).includes(normalize(query)));
  const current = report?.id === player ? report : undefined;
  const projection = current?.data?.projections.find(row => row.market === market);
  const validLine = line.trim() !== '' && Number.isFinite(Number(line)) && Number(line) >= 0;
  const distribution = validLine && current?.data?.eligibleForGuidance && projection?.distribution
    ? distributionAtLine(projection.distribution, Number(line)) : null;
  const chance = distribution ? side === 'under' ? distribution.under : side === 'over' ? distribution.over : distribution.over + distribution.push : null;
  return <section className="gai-prop-calculator" aria-label="NFL prop percentage calculator">
    <h2>Prop Percentage</h2>
    <p className="gai-note">Explore modeled NFL player prop chances at your own threshold.</p>
    <div className="gai-prop-fields">
      <label>Search players<input type="search" value={query} placeholder="e.g. CeeDee Lamb" onChange={event => { setQuery(event.target.value); setPlayer(''); }} /></label>
      <label>Team<select value={team} onChange={event => { setTeam(event.target.value); setPlayer(''); }}>
        <option value="">All NFL teams</option>{teams.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>Player<select value={player} onChange={event => setPlayer(event.target.value)}>
        <option value="">{matches.length ? 'Select a player' : directory ? 'No matching players' : 'Loading players'}</option>
        {matches.map(row => <option key={row.id} value={row.id}>{row.name} · {row.teamAbbr}</option>)}
      </select></label>
      <label>Prop<select value={market} onChange={event => setMarket(event.target.value)}>
        {markets.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Outcome<select value={side} onChange={event => setSide(event.target.value)}>
        <option value="atLeast">At least</option><option value="over">Over</option><option value="under">Under</option>
      </select></label>
      <label>Threshold<input type="number" min="0" step="any" value={line} onChange={event => setLine(event.target.value)} /></label>
    </div>
    {(rosterError || current?.error) && <p role="status">{[rosterError, current?.error].filter(Boolean).join(' ')} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p>}
    <div className="gai-prop-result" aria-live="polite">
      {chance !== null && distribution && current?.data ? <>
        <span className="eyebrow">MODELED HIT CHANCE</span>
        <strong>{percent(chance)}</strong>
        <p>{current.data.player.name} · {side === 'atLeast' ? 'At least' : side === 'over' ? 'Over' : 'Under'} {Number(line)} {projection?.label.toLowerCase()}</p>
        {side !== 'atLeast' && <p>Push: {percent(distribution.push)}</p>}
        <small>{projection?.simulation ? 'Game simulation-aligned player distribution' : 'GameWire player model, not direct game-simulation draws'}. Experimental; conditional on playing.</small>
      </> : <p>{!player ? 'Choose a player to begin.' : !current ? 'Loading player projections…' : current.error ? 'No estimate loaded.' : !validLine ? 'Enter a nonnegative threshold.' : 'No supported pregame distribution is available for this prop.'}</p>}
    </div>
  </section>;
}
