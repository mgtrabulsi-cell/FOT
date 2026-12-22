import { useEffect, useRef } from 'react';
import { ResultsGraphicDownload } from './GamewaireResultsDownload';
import { useSimulationGraphicAccess } from './useSimulationGraphicAccess';
import { loadNFLSimulationRecap } from './services/loadNFLSimulationRecap';
import { renderSimulationRecapGraphic } from './services/nflSimulationRecapGraphic';
import type { Game } from './services/sportsData';

export default function NFLSimulationRecapDownloads({ games }: { games: Game[] }) {
  const access = useSimulationGraphicAccess(), requests = useRef(new Set<AbortController>());
  useEffect(() => () => { for (const controller of requests.current) controller.abort(); }, [access.allowed]);
  const generate = async (game: Game) => {
    if (!access.allowed) throw new Error('Simulation recap graphics are restricted to the owner.');
    const controller = new AbortController();
    requests.current.add(controller);
    try {
      const snapshot = await loadNFLSimulationRecap(game, controller.signal);
      if (controller.signal.aborted) throw new Error('The sim recap download was cancelled.');
      const blob = await renderSimulationRecapGraphic(snapshot, { away: game.away.color, home: game.home.color });
      if (controller.signal.aborted) throw new Error('The sim recap download was cancelled.');
      return blob;
    } finally { requests.current.delete(controller); }
  };
  if (!access.allowed) return access.error ? <p role="alert">{access.error}</p> : null;
  const finals = games.filter(game => game.league === 'NFL' && game.status === 'FINAL');
  if (!finals.length) return null;
  return <section className="nfl-simulation-results-downloads" aria-label="Per-game NFL sim recap graphics">
    <h4>NFL sim recap</h4>
    {finals.map(game => <ResultsGraphicDownload key={`${game.eventId}:${game.date}`} disabled={false}
      generate={() => generate(game)} label={`Download sim recap · ${game.away.abbr} at ${game.home.abbr}`}
      filename={`GameWire-NFL-Sim-Recap-${game.away.abbr}-${game.home.abbr}-${game.date.slice(0, 10)}.png`}
      description="1080px-wide portrait PNG with final scores and saved simulation highlights"
      alt={`${game.away.name} at ${game.home.name} NFL recap comparing the pregame simulation with the final results`}
      snapshotNote="Uses saved pregame projections and verified final results." />)}
  </section>;
}
