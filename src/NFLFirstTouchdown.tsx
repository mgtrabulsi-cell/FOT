import { Activity, ChevronRight, Trophy } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FirstTDReport } from '../supabase/functions/_shared/nflFirstTouchdown';
import { loadFirstTouchdownProjections } from './services/gamewireBot';
import { originalNFLKickoff } from './services/nflOriginalKickoff';
import type { Game } from './services/sportsData';
import './nflTouchdownLeaders.css';

const percent = (probability: number | null) => probability === null ? 'Unavailable'
  : probability > 0 && probability < 0.001 ? '<0.1%' : `${(probability * 100).toFixed(1)}%`;
type LoadState = { scope: string; reports: FirstTDReport[] } | { scope: string; error: string };

export default function NFLFirstTouchdown({ games, guest, week, onOpenGame }: {
  games: Game[]; guest: boolean; week?: number | null; onOpenGame?: (gameId: string) => void;
}) {
  const weekly = !!onOpenGame;
  const scope = JSON.stringify(games.map(game => ({
    eventId: game.eventId, kickoff: originalNFLKickoff(game) ?? game.date, home: game.home.abbr, away: game.away.abbr,
  })));
  const [state, setState] = useState<LoadState>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (guest || scope === '[]') return;
    const controller = new AbortController();
    void loadFirstTouchdownProjections(JSON.parse(scope), controller.signal).then(reports => {
      if (!controller.signal.aborted) setState({ scope, reports });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ scope, error: error instanceof Error ? error.message : 'First-touchdown projections could not load.' });
    });
    return () => controller.abort();
  }, [scope, guest, retry]);

  const current = !guest && state?.scope === scope ? state : undefined;
  const reports = current && 'reports' in current ? current.reports : [];
  const error = current && 'error' in current ? current.error : undefined;
  const signIn = guest || !!error && /sign in/i.test(error);
  const rows = reports.flatMap(report => {
    const game = games.find(game => game.eventId === report.eventId);
    return game ? (weekly ? report.players.slice(0, 1) : report.players).map(player => ({ player, game, report })) : [];
  }).sort((a, b) => b.player.probability - a.player.probability);
  const report = !weekly ? reports[0] : undefined;
  const title = weekly ? 'Top Projected 1st TD Scorers' : 'First Touchdown Projections';
  return <section className="nfl-td nfl-first-td" aria-label={title}>
    <header className="nfl-td-hero">
      <div><Activity aria-hidden="true" /> Simulation Center <span>{weekly ? `NFL${week ? ` · Week ${week}` : ''}` : `${games[0]?.away.abbr} at ${games[0]?.home.abbr}`}</span></div>
      <h2>{title}</h2>
      <p>{weekly ? 'The highest-ranked player from each game, ordered by estimated first-touchdown probability.'
        : 'Up to eight players ranked by their estimated chance to score the first touchdown of the game.'}</p>
    </header>
    {signIn ? <p role="status">Sign in to view first-touchdown projections.</p>
      : error ? <p role="status">First-touchdown projections could not load. <button className="nfl-first-td-button" type="button" onClick={() => { setState(undefined); setRetry(value => value + 1); }}>Retry</button></p>
      : !current && games.length ? <p role="status">Loading first-touchdown projections…</p>
      : !rows.length ? <p role="status">No verified pregame first-touchdown projections are available {weekly ? 'for this slate' : 'for this matchup'}.</p>
      : <>
        {weekly && <p role="status">Projections available for {rows.length} of {games.length} games.</p>}
        <div className="nfl-td-board">
          <h3><Trophy aria-hidden="true" />{weekly ? 'Weekly Leaders' : 'Matchup Rankings'} <span>First-TD Probability</span></h3>
          <ol className="nfl-first-td-list">{rows.map(({ player, game, report }, index) => {
            const matchup = `${game.away.abbr} at ${game.home.abbr}`;
            return <li key={`${report.eventId}:${player.id}`} data-game-id={game.id}>
              <div className="nfl-first-td-row">
                <i aria-hidden="true">{index + 1}</i>
                <div><strong>{player.name}</strong><small>{player.position} · {player.team}{weekly ? ` · ${matchup}` : ''}</small></div>
                <div className="nfl-first-td-probability"><b>{percent(player.probability)}</b><progress aria-hidden="true" value={player.probability} max={1} /></div>
                {onOpenGame && <button className="nfl-first-td-button" type="button" onClick={() => onOpenGame(game.id)}
                  aria-label={`View first-touchdown rankings for ${matchup}`}>Game rankings <ChevronRight aria-hidden="true" size={16} /></button>}
              </div>
              {!weekly && <dl className="nfl-first-td-evidence">
                <div><dt>Early touches</dt><dd>{player.earlyTouches.toFixed(1)}</dd></div>
                <div><dt>Early targets</dt><dd>{player.earlyTargets.toFixed(1)}</dd></div>
                <div><dt>Goal-line share</dt><dd>{percent(player.goalShare)}</dd></div>
                <div><dt>Red-zone share</dt><dd>{percent(player.redShare)}</dd></div>
                <div><dt>Team first offensive TD</dt><dd>{percent(player.teamProbability)}</dd></div>
                <div><dt>Model confidence</dt><dd>{player.confidence}</dd></div>
              </dl>}
            </li>;
          })}</ol>
        </div>
        {report && <>
          <p>Other outcomes: {percent(report.otherOffense)} another offensive player, {percent(report.defensive)} defense, {percent(report.specialTeams)} special teams, {percent(report.noTD)} no touchdown.</p>
          <p>Early usage estimates cover the first 15 offensive plays. Goal-line share is based on carries inside the 5; red-zone share includes carries and targets inside the 20. Confidence describes the quality of the evidence, not the chance of scoring.</p>
          <p>Pregame snapshot: <time dateTime={report.forecastAt}>{new Date(report.forecastAt).toLocaleString()}</time>. {report.marketIncluded ? 'Pregame spread and total included.' : 'Verified pregame spread and total unavailable.'} {!report.openingReceiverKnown && 'Opening possession was unknown.'}</p>
        </>}
      </>}
  </section>;
}
