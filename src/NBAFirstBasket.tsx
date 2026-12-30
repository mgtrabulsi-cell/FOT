import { useEffect, useState } from 'react';
import type { BasketMarket, FirstBasketPlayer, FirstBasketReport } from '../supabase/functions/_shared/nbaFirstBasket';
import { loadFirstBasketProjections } from './services/gamewireBot';
import type { Game } from './services/sportsData';
import TeamAbbrMark from './TeamAbbrMark';

const markets = { fieldGoal: 'First Made Field Goal', points: 'First Points' } as const;
const methods: Record<FirstBasketPlayer['expectedMethod'], string> = {
  rim: 'At the rim', paint: 'Paint shot', midrange: 'Midrange shot', three: 'Three-pointer',
  layup: 'Layup', dunk: 'Dunk', putback: 'Putback', freeThrow: 'Free throw',
};
const percent = (value: number) => value > 0 && value < 0.001 ? '<0.1%' : `${(value * 100).toFixed(1)}%`;
type LoadState = { report: FirstBasketReport | null } | { error: string };

export default function NBAFirstBasket({ game, guest }: { game: Game; guest: boolean }) {
  const [market, setMarket] = useState<BasketMarket>('fieldGoal');
  const [state, setState] = useState<LoadState>();
  const [retry, setRetry] = useState(0);
  const { eventId, date: kickoff, home, away } = game;
  const homeTeamId = home.id, awayTeamId = away.id;
  useEffect(() => {
    if (guest) return;
    const controller = new AbortController();
    void loadFirstBasketProjections({ eventId, kickoff, homeTeamId, awayTeamId }, controller.signal).then(report => {
      if (!controller.signal.aborted) setState({ report });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ error: error instanceof Error ? error.message : 'NBA first-basket projections could not load.' });
    });
    return () => controller.abort();
  }, [guest, retry, eventId, kickoff, homeTeamId, awayTeamId]);

  const error = state && 'error' in state ? state.error : undefined;
  const report = !guest && state && 'report' in state ? state.report : undefined;
  const rankings = report?.markets[market];
  return <section className="nba-first-basket" aria-label="NBA first-basket projections">
    <header>
      <span className="eyebrow">{away.abbr} at {home.abbr} / Pregame model</span>
      <h2>First Basket Projections</h2>
      <p>Up to eight players ranked by their estimated chance to score first.</p>
    </header>
    {guest || (error && /sign in/i.test(error)) ? <p className="nba-note" role="status">Sign in to view NBA first-basket projections.</p>
      : error ? <p className="nba-note" role="status">{error} <button type="button" onClick={() => { setState(undefined); setRetry(value => value + 1); }}>Retry</button></p>
      : !state ? <p className="nba-note" role="status">Loading NBA first-basket projections...</p>
      : !report || !rankings?.players.length ? <p className="nba-note" role="status">No verified pregame first-basket projections are available for this matchup.</p>
      : <>
        <div className="nba-segments nba-basket-market" role="group" aria-label="Opening scoring market">
          <button type="button" aria-pressed={market === 'fieldGoal'} onClick={() => setMarket('fieldGoal')}>{markets.fieldGoal}</button>
          <button type="button" aria-pressed={market === 'points'} onClick={() => setMarket('points')}>{markets.points}</button>
        </div>
        <p className="nba-note" role="status">{market === 'fieldGoal' ? 'Free throws do not count toward the first made field goal.'
          : 'A made free throw counts as first points if it puts the first points on the board.'}</p>
        <div className="nba-basket-tips" aria-label="Team projections and opening tip">
          {([['away', away, report.awayJumper, 1 - report.homeTip], ['home', home, report.homeJumper, report.homeTip]] as const).map(([side, team, jumper, tip]) =>
            <section key={side} aria-label={`${team.name} opening projection`}>
              <h3><TeamAbbrMark league="nba" abbr={team.abbr} color={team.color} name={team.name} />{team.name}</h3>
              <dl className="nba-basket-facts">
                <div><dt>Team to score first</dt><dd>{percent(rankings[side])}</dd></div>
                <div><dt>Win opening tip</dt><dd>{percent(tip)}</dd></div>
                <div><dt>Expected jumper</dt><dd>{jumper ?? 'Not verified'}</dd></div>
              </dl>
            </section>)}
        </div>
        <h3 className="nba-basket-ranking-heading">{markets[market]} rankings</h3>
        <ol className="nba-basket-list" role="list">
          {rankings.players.map((player, index) => {
            const team = player.teamId === homeTeamId ? home : away;
            return <li key={player.id}>
              <div className="nba-basket-player">
                <span className="nba-basket-rank" aria-label={`Rank ${index + 1}`}>#{index + 1}</span>
                <div><strong>{player.name}</strong><small>{team.abbr} / {player.role}{player.inferredRole ? ' (estimated role)' : ''}</small></div>
                <strong className="nba-basket-chance">{percent(player.probability)}</strong>
              </div>
              <dl className="nba-basket-facts">
                <div><dt>Took team&apos;s first shot</dt><dd>{player.firstShot === null ? 'No starting sample' : `${percent(player.firstShot)} of ${player.starts} starts`}</dd></div>
                <div><dt>Team to score first</dt><dd>{percent(player.teamProbability)}</dd></div>
                <div><dt>Likeliest scoring method</dt><dd>{methods[player.expectedMethod]}</dd></div>
              </dl>
              <p>{player.reason}</p>
            </li>;
          })}
        </ol>
        <p className="nba-note">Other players and unlisted scorers: {percent(rankings.other)}. Unresolved probability: {percent(rankings.noScore)}. The rankings are not rescaled to 100%.</p>
        <p className="nba-note">Pregame snapshot: <time dateTime={report.capturedAt}>{new Date(report.capturedAt).toLocaleString()}</time>. Box scores and recorded play-by-play through {report.through}. Expected lineups and jumpers may change; untracked touches and individual defensive assignments are not included.</p>
      </>}
  </section>;
}
