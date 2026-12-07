import { useEffect, useState } from 'react';
import { Activity, ArrowRight, Bot, Layers } from 'lucide-react';
import { isSavedGamePastReview, loadCompletedSavedGames, savedGameKey } from './services/gamewaireGames';
import { defaultSettings, fullAnalysisSettings, isAllowedPickSide, engineRequest, gamewaireGrade, loadEngineHistory, markets, modelVersion, performance, performanceGroups, probabilityGrade, rankTopPicks, isSoccer, soccerSports, soccerModelVersion } from './services/gamewaire';
import { pickBreakdown } from '../supabase/functions/_shared/gamewaireNarrative.ts';
import GamewaireBreakdown from './GamewaireBreakdown';
import type { AnalysisRun, Candidate, EngineStatus, GameLean, OddsEvent, PublishedGame, ScheduleBatch, ScheduleJob, Settings, Sport, StoredPick, StretchPick } from './services/gamewaire';
import { nbaCalendarDate } from './services/sportsData';
import { loadPublishedNFLWeek } from './services/gamewairePublishedWeek';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';
import './gamewaire.css';
import GamewairePickOrder from './GamewairePickOrder';
import { subscribePickOrderRefresh } from './services/gamewaireOrderRefresh';
import { bestBetLabels, orderedTopPicks, publishedSelections } from './services/gamewaireOrder';
import type { PickOrder } from './services/gamewaireOrder';
import GamewaireResultsDownload from './GamewaireResultsDownload';
import GamewaireBestBetsDownload from './GamewaireBestBetsDownload';
import GamewireBot from './GamewireBot';
import PropPercentage from './PropPercentage';
import GamewireRankings from './GamewireRankings';
import { gamewaireMarketLabels as marketLabels, gamewairePickTitle as pickTitle } from './services/gamewairePresentation';
const currentModel = (pick: Candidate) => pick.modelVersion.startsWith(isSoccer(pick.sport) ? soccerModelVersion : modelVersion);
const requestedMarkets = (settings: Settings, sport: Sport) => new Set([...fullAnalysisSettings(settings, sport).markets, 'h2h', ...(isSoccer(sport) ? [] : ['spreads'])]);

const percent = (value: number | null) => value === null ? 'Unavailable' : `${(value * 100).toFixed(1)}%`;
const odds = (value: number) => value > 0 ? `+${value}` : String(value);
const stamp = (value: string) => new Date(value).toLocaleString();
const errorMessage = (cause: unknown) => cause instanceof Error ? cause.message : 'GamewAIre could not be refreshed.';
const statusLabels = {
  in_progress: 'Analysis in progress', completed: 'Analysis completed', no_qualifying: 'No qualifying value bets',
  insufficient_data: 'Insufficient data', stale_odds: 'Stale odds', provider_error: 'Provider error', setup_required: 'Provider setup required',
};
const resultLabels = { pending: 'Pending', win: 'Won', loss: 'Lost', push: 'Push', void: 'Void' };
export function PickCard({ pick, record, rank, selection, technical = false, stretch = false, lean = false, bestBet }: { pick: Candidate; record?: StoredPick; rank: number; technical?: boolean; stretch?: boolean; lean?: boolean; bestBet?: string;
  selection?: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void } }) {
  const valueScore = gamewaireGrade(pick).score;
  const grade = probabilityGrade(pick.probability);
  const marketLabel = isSoccer(pick.sport) && pick.market === 'totals' ? 'Total goals' : marketLabels[pick.market] ?? pick.market.replace(/_/g, ' ');
  const title = pickTitle(pick);
  return <article className={`gai-pick angle-card${bestBet ? ' gai-best-bet' : ''}`} data-selectable={!!selection}>
    {selection && <label className="gai-select-pick"><input type="checkbox" checked={selection.checked} disabled={selection.disabled}
      aria-label={`Select ${title}`} onChange={(event) => selection.onChange(event.target.checked)} /></label>}
    <details className="gai-pick-details">
    <summary className="gai-pick-summary" aria-label={`Why this pick: ${title}`}>
    {bestBet && <div className="gai-best-bet-banner"><span className="gamewaire-name">Gamew<strong>AI</strong>re</span><b>BEST BET</b><span>#1 {bestBet}</span></div>}
    <div className="gai-pick-top">
      <div className="gai-pick-identity gai-history-pick">
        <div><span className="eyebrow"><span aria-label={`Rank ${rank}`}>#{String(rank).padStart(2, '0')}</span> · {pick.sport} · {marketLabel}</span>
          <h3>{title}</h3>
          <small>{pick.away} @ {pick.home} · {stamp(pick.start)}</small></div>
      </div>
      <div className="gai-history-price"><b>{percent(pick.probability)}</b><small>Model win probability</small><small>{odds(pick.american)} · {pick.book}</small></div>
      <span className={`gai-grade ${pick.probability >= 0.5 ? 'gai-grade-positive' : 'gai-grade-neutral'}`}>Probability grade {grade}</span>
    </div>
    <div className="gai-pick-footer">
      {pick.valueClass && <span className="gai-tag">{pick.valueClass} · Experimental</span>}
      {lean && <span className="gai-tag">Game Lean · Not a Top Pick</span>}
      {lean && pick.probability < .6 && <span className="gai-tag">Low-confidence lean</span>}
      {stretch && <span className="gai-stretch">Stretch · only you</span>}
      {record?.withdrawn && <span className="gai-tag">Withdrawn · not an active selection</span>}
      {record && <span className={`gai-result gai-result-${record.result}`}>{resultLabels[record.result]}</span>}
      {Date.now() - Date.parse(pick.updatedAt) > 600_000 && <span className="gai-note">Saved price</span>}
      <span className="gai-open-cue">Why this pick <span aria-hidden="true">↓</span></span>
    </div>
    </summary>
    <div className="gai-pick-context">
    {stretch && <p className="gai-note">Stretch: misses at least one edge, EV or conservative uncertainty screen. Included as an additional verified selection, not because it passed the normal value checks. You may publish it; this label stays private to your account.</p>}
    {technical && <dl className="gai-metrics gai-row-metrics">
      <div className="gai-hit"><dt>Estimated hit %</dt><dd>{percent(pick.probability)}</dd></div>
      <div><dt>Market implied</dt><dd>{percent(pick.implied)}</dd></div>
      <div><dt>Edge</dt><dd>{pick.edge >= 0 ? '+' : ''}{(pick.edge * 100).toFixed(1)} pp</dd></div>
      <div><dt>Est. EV</dt><dd>{pick.ev >= 0 ? '+' : ''}{percent(pick.ev)}</dd></div>
    </dl>}
    <p className="gai-note gai-estimate-note">Model hit chance {percent(pick.probability)} · Sportsbook implied {percent(pick.implied)}. Unvalidated estimate, not a guarantee of profit.</p>
    {pick.sport === 'Champions League' && (pick.effectiveSample < 8 || pick.risks.some(risk => risk.startsWith('Limited evidence:'))) &&
      <p className="feed-warning">Limited evidence · fewer than eight verified team/player games. Not a high-confidence selection.</p>}
    {pick.sequence && <p className="gai-note">Exact-line form, pushes excluded: last 5 {pick.sequence.last5.hits}/{pick.sequence.last5.games}, last 10 {pick.sequence.last10.hits}/{pick.sequence.last10.games}.
      {' '}{pick.sequence.streak ? `${pick.sequence.streak.games} consecutive ${pick.sequence.streak.outcome === 'hit' ? 'hits' : 'misses'}. ` : ''}
      {pick.sequence.active ? `Sequence adjustment ${(pick.sequence.adjustment * 100).toFixed(1)} pp passed chronological validation (${pick.sequence.validationGames} appearances).` : 'No validated sequence adjustment.'}
      {' '}A player is not automatically due after a cold streak.</p>}
    {pick.learning && <p className="gai-note">Settled-result learning: {pick.learning.active
      ? `validated correction active (${pick.learning.trainingGames} training / ${pick.learning.validationGames} validation games).`
      : `no correction activated (${pick.learning.trainingGames} training / ${pick.learning.validationGames} validation games). At least 30 training and 10 later validation games, with improved held-out error, are required.`}</p>}
    {record && record.result !== 'pending' && <p className="gai-note">Saved analysis, not a new live selection.</p>}
    {Date.now() - Date.parse(pick.updatedAt) > 600_000 && <p className="gai-note">Saved price · refresh analysis before using a changed line.</p>}
    </div>
    <section className="gai-reason" aria-label={`Analysis behind ${title}`}>
      <GamewaireBreakdown text={pickBreakdown(pick)} />
    </section>
    {technical && <details className="gai-evidence"><summary>Admin stats &amp; source observations</summary>
    {pick.baseline && <p>{pick.baseline} Previous full-season average: {pick.previousSeasonAverage?.toFixed(1) ?? 'Unavailable'}.</p>}
    <dl className="gai-metrics">
      <div><dt>Value/quality score (not probability)</dt><dd>{valueScore}/100</dd></div>
      <div><dt>Estimated win probability (unvalidated)</dt><dd>{percent(pick.probability)}</dd></div>
      <div><dt>Projection</dt><dd>{pick.projection.toFixed(1)}</dd></div>
      <div><dt>Push probability</dt><dd>{percent(pick.pushProbability)}</dd></div>
      <div><dt>Raw market implied</dt><dd>{percent(pick.implied)}</dd></div>
      <div><dt>No-vig market</dt><dd>{percent(pick.noVig)}</dd></div>
      <div><dt>Decisive-outcome edge</dt><dd>{(pick.edge * 100).toFixed(1)} pp</dd></div>
      <div><dt>Estimated EV / 1 unit</dt><dd>{percent(pick.ev)}</dd></div>
      <div><dt>Conservative EV</dt><dd>{percent(pick.conservativeEV)}</dd></div>
      <div><dt>Fair odds (unvalidated model)</dt><dd>{pick.fairAmerican == null ? 'Unavailable' : odds(pick.fairAmerican)}</dd></div>
      <div><dt>No-vig edge</dt><dd>{pick.noVigEdge == null ? 'Unavailable' : `${(pick.noVigEdge * 100).toFixed(1)} pp`}</dd></div>
    </dl>
    <p>Saved model explanation: {pick.explanation}</p>
    <small>Odds: {stamp(pick.updatedAt)} · Data retrieved: {stamp(pick.dataAt)}</small>
      <p>{pick.sampleSize} underlying games · Current-season last 5: {pick.last5.toFixed(1)} · Last 10: {pick.last10.toFixed(1)} · Current-season average: {pick.seasonAverage.toFixed(1)}</p>
      <p>Data-completeness rubric: {percent(pick.quality)}. This is not a calibrated confidence or win probability.</p>
      {pick.median !== undefined && <p>Adjusted empirical outcomes: median {pick.median.toFixed(1)} · 25th–75th percentile {pick.lowerQuartile?.toFixed(1)}–{pick.upperQuartile?.toFixed(1)} · Last 20 recorded average {pick.last20?.toFixed(1)}. Empirical sample summaries, not calibrated prediction intervals.</p>}
      <ul>{pick.risks.map((risk) => <li key={risk}>{risk}</li>)}</ul>
      <div className="gai-table"><table><caption>Underlying prior observations</caption><thead><tr><th>Date</th><th>Season ending</th><th>Opponent</th><th>Location</th><th>Value</th><th>Minutes</th></tr></thead><tbody>
        {pick.samples.map((row, i) => <tr key={`${row.date}:${i}`}><td>{stamp(row.date)}</td><td>{row.season ?? 'Unavailable'}</td><td>{row.opponent || 'Unavailable'}</td><td>{row.location || 'Unavailable'}</td><td>{row.value}</td><td>{row.minutes ?? 'Unavailable'}</td></tr>)}
      </tbody></table></div>
    </details>}
    </details>
  </article>;
}
function PublishPicks({ report, refresh, onFreshReport }: { report: AnalysisRun; refresh: () => void; onFreshReport: (run: AnalysisRun) => void }) {
  const candidates = rankTopPicks((report.payload.picks ?? []).filter((pick) => isAllowedPickSide(pick) && (pick.market.startsWith('player_') || pick.market === 'totals')));
  const [selected, setSelected] = useState<string[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const stale = candidates.some((pick) => Date.now() - Date.parse(pick.updatedAt) > 600_000) || Date.parse(report.event_start) <= Date.now();
  const legacy = candidates.some((pick) => !currentModel(pick));
  return <section className="gai-publish" aria-label="Choose member picks"><h4>Choose up to four props / totals</h4>
    <p className="gai-note">Player props publish as Top Picks; full-game totals publish as Game Leans. Moneylines and spreads belong in Game Leans. Tap for reasoning, then select up to four picks.</p>
    <div className="gai-picks">{candidates.map((pick, index) => <PickCard key={pick.key} pick={pick} rank={index + 1} technical stretch={report.payload.stretchKeys?.includes(pick.key)}
      selection={{ checked: selected.includes(pick.key), disabled: busy || (!selected.includes(pick.key) && selected.length >= 4),
        onChange: (checked) => setSelected((previous) => checked ? [...previous, pick.key] : previous.filter((key) => key !== pick.key)) }} />)}</div>
    {stale && <p className="gai-note">{Date.parse(report.event_start) <= Date.now() ? 'This game has started; this report cannot be published.'
      : 'Saved shortlist: prices must be refreshed before publishing. Refresh once, review the new candidates, then select your picks.'}</p>}
    {legacy && <p className="gai-note">Saved under an older model. Generate fresh candidates to apply the current model and ranking before publishing.</p>}
    {(stale || legacy) && Date.parse(report.event_start) > Date.now() && <button disabled={busy} onClick={() => {
      setBusy(true); setError(''); setNotice('');
      void engineRequest<{ run: AnalysisRun; cached?: boolean }>({ action: 'analyze', sport: report.sport, eventId: report.event_id, settings: fullAnalysisSettings(report.settings, report.sport), fullAnalysis: true })
        .then(({ run, cached }) => { setSelected([]); setNotice(cached ? 'Reused a fresh report; no additional Odds API credits used.' : 'Prices refreshed. Review the candidates before publishing.'); onFreshReport(run); refresh(); })
        .catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(false));
    }}>{busy ? 'Refreshing…' : `Refresh prices & review picks · up to ${requestedMarkets(report.settings, report.sport).size} credits`}</button>}
    <button disabled={busy || stale || legacy || !selected.length} onClick={() => {
      setBusy(true); setError(''); setNotice('');
      void engineRequest({ action: 'publish', runId: report.id, keys: selected })
        .then(() => { setNotice(`${selected.length} picks published for this game.`); refresh(); })
        .catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(false));
    }}>{busy ? 'Publishing…' : `Publish ${selected.length}/4 picks`}</button>
    {error && <p role="alert" className="feed-warning">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
function ReviewGameLean({ report, refresh, onFreshReport }: { report: AnalysisRun; refresh: () => void; onFreshReport: (run: AnalysisRun) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const lean = report.payload.teamLean;
  const started = Date.parse(report.event_start) <= Date.now();
  const invalid = !lean || !Number.isFinite(Date.parse(lean.pick.updatedAt)) || !Number.isFinite(Date.parse(lean.pick.dataAt))
    || Date.parse(lean.pick.updatedAt) > Date.now() + 60_000 || Date.parse(lean.pick.dataAt) > Date.now() + 60_000
    || !currentModel(lean.pick);
  const analyze = async (players: boolean) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const { run } = await engineRequest<{ run: AnalysisRun }>({ action: 'analyze', sport: report.sport, eventId: report.event_id,
        settings: { ...report.settings, player: '', markets: players ? [...markets[report.sport]] : isSoccer(report.sport) ? ['h2h'] : ['h2h', 'spreads'] } });
      onFreshReport(run); refresh();
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  };
  return <section aria-label="Review game lean">
    <h4>Game lean · review before publishing</h4>
    <p className="gai-note">All analyses stay private until you review and publish. Soccer match winner includes Draw, settled over 90 minutes plus stoppage time. Full-game totals count in Game Leans; verified player props count in Top Picks.</p>
    {lean ? <><p className="gai-note">{lean.reason}</p><PickCard pick={lean.pick} rank={1} technical /></>
      : <p>No verified game lean is available in this report. Missing data is not replaced with a forced pick.</p>}
    {lean && <p className="gai-note">Publish this saved pregame snapshot without another odds request. Saved odds: {stamp(lean.pick.updatedAt)} · Data: {stamp(lean.pick.dataAt)}. These are not live prices; current lines and availability may differ.</p>}
    {invalid && !started && <p className="gai-note">A verified game lean from the current model is required before publishing.</p>}
    <div className="gai-actions">
      <button disabled={busy || started || invalid} onClick={() => {
        setBusy(true); setError(''); setNotice('');
        void engineRequest({ action: 'publishLean', runId: report.id })
          .then(() => { setNotice('Game lean published · 0 additional credits.'); refresh(); })
          .catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(false));
      }}>Publish game lean · 0 credits</button>
    </div>
    <details className="gai-review-tools"><summary>Optional: refresh prices or analyze players</summary>
      <button disabled={busy || started} onClick={() => void analyze(false)}>Refresh game lean only · up to {isSoccer(report.sport) ? 1 : 2} credits</button>
      <button disabled={busy || started} onClick={() => void analyze(true)}>Analyze players &amp; full game · up to {requestedMarkets({ ...report.settings, markets: [...markets[report.sport]] }, report.sport).size} credits</button>
    </details>
    {started && <p className="gai-note">This game has started; it can no longer be analyzed or published.</p>}
    {error && <p role="alert" className="feed-warning">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
function Settlement({ pick, refresh }: { pick: StoredPick; refresh: () => void }) {
  const [result, setResult] = useState<StoredPick['result']>(pick.result);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { setResult(pick.result); setSaved(false); }, [pick.result, pick.revision]);
  return <details><summary>Log result · {pick.subject}</summary><form className="gai-form" onSubmit={(event) => {
    event.preventDefault(); setBusy(true); setError('');
    setSaved(false);
    void engineRequest({ action: 'settle', id: pick.id, revision: pick.revision, result })
      .then(() => { setSaved(true); refresh(); }).catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(false));
  }}>
    <fieldset disabled={busy}><legend>Result</legend>
      {(['win', 'loss', 'push', 'void', 'pending'] as const).map((value) => <label key={value}><input type="radio" name={`result-${pick.id}`} value={value}
        checked={result === value} onChange={() => { setResult(value); setSaved(false); }} required />{value === 'win' ? 'Hit' : value === 'loss' ? 'Missed' : resultLabels[value]}</label>)}
    </fieldset>
    <button disabled={busy || !result}>{busy ? 'Saving…' : 'Save result'}</button>
    {pick.is_game_lean && <div>
      {!confirmDelete ? <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete game lean</button> : <>
        <p>Delete this Game Lean from published picks and results? It will no longer count in the record. Its saved analysis and audited outcome will remain.</p>
        <button type="button" disabled={busy} onClick={() => {
          setBusy(true); setError(''); setSaved(false);
          void engineRequest({ action: 'deleteLean', id: pick.id, revision: pick.revision })
            .then(() => { refresh(); }).catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(false));
        }}>{busy ? 'Deleting…' : 'Confirm delete game lean'}</button>
        <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</button>
      </>}
    </div>}
    {saved && <p role="status">Result saved.</p>}
    {error && <p role="alert" className="feed-warning">{error}</p>}
  </form></details>;
}
function CreateAnglePost({ picks, disabled, onCreate }: { picks: ReturnType<typeof publishedSelections>; disabled: boolean;
  onCreate: (picks: ReturnType<typeof publishedSelections>) => void | Promise<void> }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <div><button type="button" disabled={disabled || busy || !picks.length} onClick={() => {
    setBusy(true); setError('');
    void Promise.resolve().then(() => onCreate(picks)).catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setBusy(false));
  }}>{busy ? 'Creating draft...' : 'Create Angle post'}</button>
    <p className="gai-note">Opens a draft with the first {picks.length} published selections in the current saved order and filters, plus pick-card PNGs with full reasoning. Review and publish in The Angle to send the notification. No automatic post or alert.</p>
    {error && <p role="alert" className="feed-warning">{error}</p>}
  </div>;
}
export default function Gamewaire({ onCreatePost }: { onCreatePost?: (picks: ReturnType<typeof publishedSelections>) => void | Promise<void> } = {}) {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [runs, setRuns] = useState<AnalysisRun[]>([]), [picks, setPicks] = useState<StoredPick[]>([]);
  const [loaded, setLoaded] = useState(false), [error, setError] = useState(''), [refresh, setRefresh] = useState(0);
  const [sport, setSport] = useState<Sport>('NBA'), [date, setDate] = useState(nbaCalendarDate);
  const [events, setEvents] = useState<OddsEvent[]>([]), [eventId, setEventId] = useState('');
  const [settings, setSettings] = useState<Settings>({ ...defaultSettings, markets: [...markets.NBA] });
  const [busy, setBusy] = useState(false), [actionError, setActionError] = useState(''), [notice, setNotice] = useState('');
  const [selectedRun, setSelectedRun] = useState(''), [market, setMarket] = useState('all'), [pickStatus, setPickStatus] = useState('all');
  const [minEV, setMinEV] = useState(''), [minOdds, setMinOdds] = useState(''), [maxOdds, setMaxOdds] = useState('');
  const [historySport, setHistorySport] = useState('all'), [historyDate, setHistoryDate] = useState('');
  const [published, setPublished] = useState<PublishedGame[]>([]), [memberGame, setMemberGame] = useState('');
  const [memberSport, setMemberSport] = useState<Sport | 'all'>('NBA'), [memberDate, setMemberDate] = useState(nbaCalendarDate);
  const [pickView, setPickView] = useState<'published' | 'candidates'>('candidates');
  const [leans, setLeans] = useState<GameLean[]>([]);
  const [batches, setBatches] = useState<ScheduleBatch[]>([]), [jobs, setJobs] = useState<ScheduleJob[]>([]);
  const [completion, setCompletion] = useState<{ completed: string[]; completionWarning: string }>({ completed: [], completionWarning: '' });
  const [orders, setOrders] = useState<PickOrder[]>([]);
  const [stretches, setStretches] = useState<StretchPick[]>([]);
  const [resultsView, setResultsView] = useState<'top' | 'leans' | 'automatic' | 'all'>('all');
  const [section, setSection] = useState<'bot' | 'bets' | 'percentage'>('percentage');
  const [memberWeek, setMemberWeek] = useState<number | null>(null);
  const [weekSchedule, setWeekSchedule] = useState<Awaited<ReturnType<typeof loadPublishedNFLWeek>> | null>(null);
  const [weekError, setWeekError] = useState(''), [weekLoading, setWeekLoading] = useState(false);
  const [weekRetry, setWeekRetry] = useState(0);
  useEffect(() => subscribeForegroundRefresh(() => setRefresh((value) => value + 1)), []);
  useEffect(() => subscribePickOrderRefresh(() => setRefresh((value) => value + 1)), []);
  useEffect(() => {
    if (memberSport !== 'NFL') return;
    const controller = new AbortController();
    setWeekLoading(true); setWeekError('');
    void loadPublishedNFLWeek(memberWeek, controller.signal).then((schedule) => {
      if (!controller.signal.aborted) setWeekSchedule(schedule);
    }).catch((cause: unknown) => { if (!controller.signal.aborted) setWeekError(errorMessage(cause)); })
      .finally(() => { if (!controller.signal.aborted) setWeekLoading(false); });
    return () => controller.abort();
  }, [memberSport, memberWeek, weekRetry]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController(), timeout = window.setTimeout(() => controller.abort(), 20_000);
    void engineRequest<EngineStatus>({ action: 'status' }, controller.signal)
      .then(async (nextStatus) => ({ nextStatus, history: await loadEngineHistory(controller.signal, nextStatus.canAnalyze) }))
      .then(({ nextStatus, history }) => { if (!controller.signal.aborted) { setStatus(nextStatus); setRuns(history.runs); setPicks(history.picks); setPublished(history.published); setLeans(history.leans); setBatches(history.batches); setJobs(history.jobs); setOrders(history.orders); setStretches(history.stretches); setLoaded(true); setError(''); } })
      .catch((cause: unknown) => { if (active) setError(controller.signal.aborted ? 'GamewAIre refresh timed out. Retry to update saved reports.' : errorMessage(cause)); })
      .finally(() => window.clearTimeout(timeout));
    const poll = window.setInterval(() => { if (document.visibilityState !== 'hidden' && navigator.onLine) setRefresh((value) => value + 1); }, 60_000);
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); window.clearInterval(poll); };
  }, [refresh]);
  useEffect(() => {
    if (!status?.canAnalyze) return;
    const controller = new AbortController();
    void loadCompletedSavedGames([...runs, ...jobs], controller.signal).then((next) => {
      if (!controller.signal.aborted) setCompletion((previous) => ({
        completed: [...new Set([...previous.completed, ...next.completed])], completionWarning: next.completionWarning,
      }));
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        console.error('Could not update saved game statuses', cause);
        setCompletion((previous) => ({ ...previous, completionWarning: 'Game statuses could not update. Unconfirmed games remain in saved review; reconnect or retry.' }));
      }
    });
    return () => controller.abort();
  }, [runs, jobs, status?.canAnalyze]);
  const reviewRuns = runs.filter((run) => !completion.completed.includes(savedGameKey(run)) && !isSavedGamePastReview(run));
  const reviewJobs = jobs.filter((job) => !completion.completed.includes(savedGameKey(job)) && !isSavedGamePastReview(job));
  const matchingRuns = reviewRuns.filter((run) => run.sport === sport && nbaCalendarDate(new Date(run.event_start)) === date
    && (!eventId || run.event_id === eventId));
  const report = matchingRuns.find((run) => run.id === selectedRun) ?? matchingRuns[0];
  const matchesPublishedPeriod = (game: { sport: Sport; event_id: string; event_start: string }) => memberSport === 'NFL'
    ? !weekLoading && !weekError && !!weekSchedule && (memberWeek === null || weekSchedule.week === memberWeek) && game.sport === 'NFL' && weekSchedule.eventIds.includes(game.event_id)
    : nbaCalendarDate(new Date(game.event_start)) === memberDate;
  const memberGames = published.filter((game) => (memberSport === 'all' || game.sport === memberSport) && matchesPublishedPeriod(game));
  const memberReport = memberGames.find((game) => game.event_id === memberGame);
  const candidateView = !!status?.canAnalyze && pickView === 'candidates';
  const visibleLeans = leans.filter((game) => (memberSport === 'all' || game.sport === memberSport) && matchesPublishedPeriod(game)
    && (!memberGame || game.event_id === memberGame));
  const matchingSelections = publishedSelections(memberGame ? (memberReport ? [memberReport] : []) : memberGames, visibleLeans);
  const dateSelections = publishedSelections(
    published.filter((game) => nbaCalendarDate(new Date(game.event_start)) === memberDate),
    leans.filter((game) => nbaCalendarDate(new Date(game.event_start)) === memberDate));
  const orderDates = memberSport === 'NFL'
    ? [...new Set(matchingSelections.map((pick) => nbaCalendarDate(new Date(pick.start))))].sort() : [memberDate];
  const publishedPicks = orderedTopPicks(matchingSelections, orders).slice(0, 5);
  const publishedBestBets = bestBetLabels(publishedPicks);
  const gameOptions = [...memberGames, ...leans.filter((game) => (memberSport === 'all' || game.sport === memberSport)
    && matchesPublishedPeriod(game) && !memberGames.some((publishedGame) => publishedGame.event_id === game.event_id))];
  const refreshHistory = () => setRefresh((value) => value + 1);
  const openReport = (run: AnalysisRun) => {
    setSport(run.sport); setDate(nbaCalendarDate(new Date(run.event_start))); setEventId(run.event_id); setSettings(fullAnalysisSettings(run.settings, run.sport));
    setSelectedRun(run.id); setRuns((previous) => [run, ...previous.filter((saved) => saved.id !== run.id)]); setPickView('candidates');
    setNotice('Opened saved analysis · 0 additional credits. Prices are the saved snapshot; refreshing prices is optional and may use credits.');
    window.requestAnimationFrame(() => document.getElementById('gai-top-picks')?.scrollIntoView({
      block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    }));
  };
  const savedGames = reviewRuns.filter((run, index) => run.status !== 'in_progress'
    && reviewRuns.findIndex((other) => other.sport === run.sport && other.event_id === run.event_id && other.status !== 'in_progress') === index);
  const resultPicks = picks.filter((pick) => resultsView === 'all' || (resultsView === 'automatic' ? pick.is_automatic : resultsView === 'leans' ? pick.is_game_lean : pick.is_top_pick));
  const historyPicks = resultPicks.filter((pick) => historySport === 'all' || pick.sport === historySport);
  const record = performance(historyPicks.map((pick) => ({ probability: pick.probability, pushProbability: pick.push_probability,
    american: pick.american, result: pick.result, closingAmerican: pick.closing_american, withdrawn: pick.withdrawn })));
  const breakdowns = performanceGroups(historyPicks.map((pick) => ({ probability: pick.probability, pushProbability: pick.push_probability,
    american: pick.american, result: pick.result, closingAmerican: pick.closing_american, withdrawn: pick.withdrawn,
    sport: pick.sport, market: pick.market, createdAt: pick.created_at, edge: pick.data.edge })));
  const visible = resultPicks.filter((pick) => (historySport === 'all' || pick.sport === historySport) && (!historyDate || nbaCalendarDate(new Date(pick.event_start)) === historyDate)
    && (market === 'all' || pick.market === market) && (pickStatus === 'all' || (pickStatus === 'withdrawn' ? pick.withdrawn : pick.result === pickStatus))
    && (!minEV || pick.data.ev * 100 >= Number(minEV)) && (!minOdds || pick.american >= Number(minOdds)) && (!maxOdds || pick.american <= Number(maxOdds)))
    .sort((a, b) => Date.parse(b.event_start) - Date.parse(a.event_start) || a.id.localeCompare(b.id));
  const request = async (action: 'events' | 'analyze') => {
    setBusy(true); setActionError(''); setNotice('');
    try {
      if (action === 'events') {
        const result = await engineRequest<{ events: OddsEvent[] }>({ action, sport, date });
        setEvents(result.events); setEventId(result.events[0]?.id ?? '');
        if (!result.events.length) setNotice(sport === 'NFL' ? 'No upcoming NFL games are currently listed by the provider.' : 'No upcoming provider-listed games on this Eastern date.');
      } else {
        const result = await engineRequest<{ run: AnalysisRun; cached?: boolean }>({ action, sport, eventId, settings: fullAnalysisSettings(settings, sport), fullAnalysis: true });
        setSelectedRun(result.run.id); setRuns((previous) => [result.run, ...previous.filter((run) => run.id !== result.run.id)]);
        setNotice(result.cached ? 'Reused a fresh report; no additional Odds API credits used.' : statusLabels[result.run.status]); refreshHistory();
        if (window.matchMedia('(max-width: 760px)').matches) window.requestAnimationFrame(() =>
          document.getElementById('gai-top-picks')?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
      }
    } catch (cause) { setActionError(errorMessage(cause)); }
    finally { setBusy(false); }
  };
  const changeSport = (value: Sport) => { setSport(value); setEvents([]); setEventId(''); setSettings((previous) => ({ ...previous, markets: [...markets[value]] })); };
  const openResults = (view: typeof resultsView) => {
    setResultsView(view); setHistorySport('all'); setHistoryDate(''); setPickStatus('all');
    setMarket('all'); setMinEV(''); setMinOdds(''); setMaxOdds('');
    const history = document.querySelector<HTMLDetailsElement>('#gai-results');
    if (history) {
      history.open = true;
      history.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      history.querySelector('summary')?.focus({ preventScroll: true });
    }
  };
  const openPublishedPicks = () => {
    setPickView('published');
    window.requestAnimationFrame(() => document.getElementById('gai-top-picks')?.scrollIntoView({
      block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    }));
  };
  const openSoccerGames = (league: typeof soccerSports[number] = 'EPL') => {
    setSection('bets'); setMemberSport(league); setMemberGame('');
    if (!status?.canAnalyze) { openPublishedPicks(); return; }
    changeSport(league); setPickView('candidates'); setSelectedRun('');
    setSettings((previous) => ({ ...previous, player: '' }));
    setActionError(''); setNotice('');
    window.requestAnimationFrame(() => {
      const workspace = document.getElementById('gai-analysis-workspace') as HTMLDetailsElement | null;
      if (!workspace) return;
      workspace.open = true;
      workspace.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      workspace.querySelector<HTMLSelectElement>('select')?.focus({ preventScroll: true });
    });
  };
  return <section className="gai-panel" aria-label="GamewAIre">
    <div className="gai-section-tabs" role="tablist" aria-label="GamewAIre sections"
      onKeyDown={(event) => {
        const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
        const current = tabs.findIndex((tab) => tab === event.target);
        if (current < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
          : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        tabs[next].focus();
        tabs[next].click();
      }}>
      {([['percentage', 'Prop Percentage'], ['bets', 'GamewAIre Best Bets and Leans'], ['bot', 'GamewAIre Bot']] as const).map(([key, label]) =>
        <button key={key} type="button" id={`gai-${key}-tab`} role="tab" aria-selected={section === key}
          aria-controls={`gai-${key}-panel`} tabIndex={section === key ? 0 : -1}
          onClick={() => setSection(key)}>{label}</button>)}
    </div>
    <div id="gai-bot-panel" className="gai-section-panel" role="tabpanel" aria-labelledby="gai-bot-tab"
      hidden={section !== 'bot'} tabIndex={0}>
      <GamewireBot />
      <GamewireRankings />
    </div>
    <div id="gai-percentage-panel" className="gai-section-panel" role="tabpanel" aria-labelledby="gai-percentage-tab" hidden={section !== 'percentage'} tabIndex={0}>
      {section === 'percentage' && <PropPercentage />}
    </div>
    <div id="gai-bets-panel" className="gai-section-panel" role="tabpanel" aria-labelledby="gai-bets-tab"
      hidden={section !== 'bets'} tabIndex={0}>
    <header className="gai-hero gai-home-hero">
      <div className="gai-hero-copy"><span className="eyebrow">NFL + NBA + SOCCER · MODEL-DRIVEN INSIGHTS</span>
        <h2>THE <em>ANALYSIS ENGINE</em></h2>
        <small>All-time results · All sports · Verified finals</small>
    <section className="gai-engine-record" aria-label="GamewAIre results">
      {!loaded ? <p className="gai-note">{error ? 'Record unavailable until saved results reload.' : 'Loading recorded results…'}</p> :
        <div className="gai-record-cards">
          {([['top', 'Top Picks'], ['leans', 'Game Leans'], ['automatic', 'Wire Picks'], ['all', 'All Picks']] as const).map(([view, label]) => {
            const rows = picks.filter((pick) => view === 'all' || (view === 'automatic' ? pick.is_automatic : view === 'top' ? pick.is_top_pick : pick.is_game_lean));
            const summary = performance(rows.map((pick) => ({ probability: pick.probability, pushProbability: pick.push_probability,
              american: pick.american, result: pick.result, withdrawn: pick.withdrawn })));
            return <button key={view} className="gai-engine-stat" onClick={() => openResults(view)} aria-label={`View ${label} results`}>
              <span className="gai-record-label">{label}</span>
              <strong>{summary.wins} W · {rows.filter((pick) => pick.result === 'loss').length} L</strong>
              <span>{percent(summary.winRate)} hit · {summary.pending} pending</span>
            </button>;
          })}
        </div>}
      <small>Pushes / voids excluded. Shared selections counted once.</small>
    </section></div>
    <section className="gai-engine-featured" aria-label="Featured published admin pick">
      <span className="eyebrow">TOP PUBLISHED ADMIN PICK</span>
      {!loaded || weekLoading ? <p role="status">Loading published picks...</p>
        : error || (memberSport === 'NFL' && weekError) ? <p className="gai-note">Published picks could not be verified. Retry the feed below.</p>
        : publishedPicks.length ? <>
          <h3>{pickTitle(publishedPicks[0])}</h3>
          <p>{publishedPicks[0].away} @ {publishedPicks[0].home}</p>
          <strong>{percent(publishedPicks[0].probability)} estimated hit</strong>
          <small>{odds(publishedPicks[0].american)} · {publishedPicks[0].book} · Saved price</small>
          <button type="button" onClick={openPublishedPicks}>View published picks <ArrowRight size={17} aria-hidden="true" /></button>
        </>
        : <p className="gai-note">No published picks for these filters yet. Choose another league, week or date below.</p>}
    </section>
    </header>
    <nav className="gai-quick-access" aria-label="GamewAIre quick access">
      <h3>Quick access</h3>
      <div>
        <button type="button" onClick={openPublishedPicks}><Layers size={27} aria-hidden="true" /><b>Top Picks &amp; Game Leans</b><ArrowRight size={18} aria-hidden="true" /></button>
        <button type="button" onClick={() => {
          setSection('bot');
          window.requestAnimationFrame(() => {
            document.getElementById('gai-bot-tab')?.focus();
            document.getElementById('gwb-player-search')?.focus();
          });
        }}><Bot size={27} aria-hidden="true" /><b>Player Lab &amp; Props</b><ArrowRight size={18} aria-hidden="true" /></button>
        <button type="button" onClick={() => openResults('all')}><Activity size={27} aria-hidden="true" /><b>Results &amp; History</b><ArrowRight size={18} aria-hidden="true" /></button>
        <button type="button" onClick={() => openSoccerGames()}><Layers size={27} aria-hidden="true" /><b>{status?.canAnalyze ? 'Soccer games & picks' : 'Published soccer picks'}</b><ArrowRight size={18} aria-hidden="true" /></button>
      </div>
    </nav>
    {error && <p role="alert" className="feed-warning">{error} <button onClick={refreshHistory}>Retry</button></p>}
    {!loaded && !error && <p role="status">Loading saved GamewAIre reports…</p>}
    {status?.canAnalyze && <details className="gai-admin-workspace"><summary>Analysis tools &amp; saved games</summary>
    {status?.canAnalyze && <section className="gai-scheduled" aria-label="Soccer game analysis">
      <h3>Pull picks from soccer games</h3>
      <p className="gai-note">Choose a league below and load upcoming games. NFL includes all upcoming provider-listed games, not just one date; other leagues use the selected Eastern date. Totals and player props are Over-only; spreads and moneylines remain eligible. Select a matchup, then run analysis to pull its supported picks. Review the saved report before publishing. Opening this section or loading games uses no odds credits; running analysis may use the displayed credits.</p>
      <div className="gai-view-switch" role="group" aria-label="Soccer leagues">
        {soccerSports.map((league) => <button type="button" key={league} disabled={busy}
          aria-pressed={candidateView && sport === league} onClick={() => openSoccerGames(league)}>{league === 'EPL' ? 'Premier League' : league}</button>)}
      </div>
    </section>}
    {status?.canAnalyze && <section id="gai-saved-games" className="gai-scheduled" aria-label="Saved analyses">
      <h3>Saved analyses · 0 credits to open</h3>
      <p className="gai-note">Choose a game to review. Finished games leave this list; published results stay saved.</p>
      {completion.completionWarning && <p role="status" className="feed-warning">{completion.completionWarning} <button onClick={refreshHistory}>Retry status check</button></p>}
      {!savedGames.length && <p className="gai-note">No saved games awaiting review.</p>}
      <label className="gai-saved-chooser">Saved game
        <select value={report && savedGames.some((run) => run.id === report.id) ? report.id : ''} disabled={busy || !savedGames.length}
          onChange={(event) => {
            const run = savedGames.find((saved) => saved.id === event.target.value);
            if (run) openReport(run);
          }}>
          <option value="">Select a saved analysis · 0 credits</option>
          {savedGames.map((run) => <option key={run.id} value={run.id}>{run.sport} · {run.matchup} · {stamp(run.event_start)} · {statusLabels[run.status]}</option>)}
        </select>
      </label>
      <details className="gai-schedule-details"><summary>Scheduled shortlists &amp; job status</summary>
      <details><summary>Schedule &amp; analysis costs · 1 AM Eastern</summary>
      <p className="gai-note">NBA: every upcoming game today. NFL: every upcoming game Thursday through Wednesday, with next-week catch-up from Tuesday noon. Planning starts at 1 AM Eastern and checks for newly listed games hourly. Full NBA/NFL analyses target four distinct-player props plus a supported game lean, initially and once 60 minutes before tipoff/kickoff. An initial run inside that window serves as the refresh. Up to 7 credits per run; all analyses share a conservative 20,000-credit rolling 31-day reservation limit.
        Jobs run one at a time, prioritizing games starting within an hour. NBA/NFL failures get at most one retry per phase after 15 minutes; uncertain paid attempts keep their credit reservation. All four soccer leagues: daily at 1 AM Eastern, match result/totals only, up to 2 credits/game, with a separate 40-attempt / 80-credit Eastern daily cap and no automatic retries. Opening saved reports costs 0. No game lean or Top Pick publishes automatically.</p></details>
      {!batches.length && <p>No scheduled batches yet. The next batch starts at 1 AM Eastern.</p>}
      {batches.filter((batch) => batch.status !== 'ready' || reviewJobs.some((job) => job.batch_id === batch.id)).map((batch) => <section key={batch.id} className="gai-scheduled-batch"><h3>{batch.sport} · {batch.game_date}</h3>
        <p className="gai-note">{batch.note} {batch.status === 'no_games' ? 'No upcoming games in this window.' : ''}</p>
        {batch.error && <p role="alert" className="feed-warning">{batch.error}</p>}
        <ul className="gai-history-list">{reviewJobs.filter((job) => job.batch_id === batch.id).map((job) => <li key={job.id} className="gai-scheduled-row">
          <div className="gai-history-pick"><h4>{job.matchup}</h4><small>{stamp(job.event_start)} · {job.status}</small>
            {job.error && <p className="feed-warning">{job.error}</p>}</div>
          {job.run_id && <button disabled={busy} onClick={() => {
            setBusy(true); setActionError('');
            void engineRequest<{ run: AnalysisRun }>({ action: 'report', runId: job.run_id })
              .then(({ run }) => openReport(run)).catch((cause: unknown) => setActionError(errorMessage(cause))).finally(() => setBusy(false));
          }}>Review saved report · 0 credits</button>}
        </li>)}</ul>
      </section>)}
      </details>
      {actionError && <p role="alert" className="feed-warning">{actionError}</p>}
    </section>}
    </details>}
    <div className="gai-dashboard">
    <aside className="gai-filters gai-outline" aria-label="Game filters">
    <h3>Game filters</h3>
    {status?.canAnalyze && <div className="gai-view-switch" role="group" aria-label="Pick view">
      <button aria-pressed={!candidateView} onClick={() => setPickView('published')}>Published</button>
      <button aria-pressed={candidateView} onClick={() => setPickView('candidates')}>Admin review</button>
    </div>}
    {!candidateView && <section aria-label="Game picks">
      <div className="gai-form">
        {memberSport === 'NFL' ? <label>NFL regular-season week{weekSchedule ? ` · ${weekSchedule.season}` : ''}
          <select value={memberWeek ?? weekSchedule?.week ?? ''} disabled={weekLoading} onChange={(event) => { setMemberWeek(Number(event.target.value)); setMemberGame(''); }}>
            {!memberWeek && !weekSchedule && <option value="">Current week</option>}
            {Array.from({ length: 18 }, (_, index) => <option key={index + 1} value={index + 1}>Week {index + 1}</option>)}
          </select></label>
        : <label>Game date (Eastern)<input className="gai-published-date" type="date" value={memberDate} onChange={(event) => { setMemberDate(event.target.value); setMemberGame(''); }} /></label>}
        {memberSport === 'NFL' && weekLoading && <p role="status">Loading NFL week…</p>}
        {memberSport === 'NFL' && weekError && <p role="alert" className="feed-warning">{weekError} <button type="button" onClick={() => setWeekRetry((value) => value + 1)}>Retry week</button></p>}
        <label>Game<select value={memberGame} onChange={(event) => setMemberGame(event.target.value)}>
          <option value="">All analyzed games</option>
          {gameOptions.map((game) => <option key={game.event_id} value={game.event_id}>{game.matchup} · {stamp(game.event_start)}</option>)}
        </select></label>
      </div>
      <p className="gai-note">Saved, admin-published picks. Selecting a game never triggers a paid provider call.</p>
    </section>}
    {candidateView && status && <details id="gai-analysis-workspace" className="gai-workspace"><summary>New analysis &amp; settings</summary>
    {!status.oddsReady && <p className="feed-warning" role="status">Sportsbook analysis is unavailable until an admin configures The Odds API on the server. Open provider setup below.</p>}
    <section className="gai-admin" aria-label="Admin analysis controls">
      <form className="gai-form" onSubmit={(event) => { event.preventDefault(); void request('analyze'); }}>
        <label>Sport<select value={sport} disabled={busy} onChange={(event) => changeSport(event.target.value as Sport)}>{(['NBA', 'NFL', ...soccerSports] as const).map(value => <option key={value} value={value}>{value === 'EPL' ? 'Premier League' : value}</option>)}</select></label>
        {sport !== 'NFL' && <label>Date (Eastern)<input type="date" value={date} disabled={busy} onChange={(event) => { setDate(event.target.value); setEvents([]); setEventId(''); }} required /></label>}
        <button className="gai-load" type="button" disabled={busy || sport !== 'NFL' && !date || !status.oddsReady} onClick={() => void request('events')}>{sport === 'NFL' ? 'Load all upcoming NFL games' : 'Load upcoming games'}</button>
        <label>Matchup<select value={eventId} onChange={(event) => setEventId(event.target.value)} disabled={busy} required><option value="">Select a game</option>
          {report && report.event_id === eventId && !events.some((event) => event.id === eventId) && <option value={eventId}>{report.matchup} · {stamp(report.event_start)} · Saved report</option>}
          {events.map((event) => <option key={event.id} value={event.id}>{event.away} @ {event.home} · {stamp(event.start)}</option>)}</select></label>
        <details className="gai-advanced"><summary>Analysis settings</summary>
        <p className="gai-note">Game leans prioritize supported model win probability, not payout or the sportsbook favorite. Leans below 60% remain labeled low confidence. Failed-value leans never enter Top Picks.</p>
        <fieldset className="gai-market-switches"><legend>Analysis settings</legend>
          {[
            { label: 'Moneyline (game winner)', group: ['h2h'] },
            { label: 'Player props', group: markets[sport].filter((item) => item.startsWith('player_')) },
            { label: isSoccer(sport) ? 'Total goals' : 'Totals / spreads', group: isSoccer(sport) ? ['totals'] : ['totals', 'spreads'] },
          ].map(({ label, group }) => <label key={label}><input type="checkbox" disabled checked={group.some((item) => fullAnalysisSettings(settings, sport).markets.includes(item))}
            onChange={(event) => setSettings((previous) => ({ ...previous, markets: event.target.checked
              ? [...new Set([...previous.markets, ...group])] : previous.markets.filter((item) => !group.includes(item)) }))} />{label}</label>)}
        </fieldset>
        <fieldset><legend>Individual markets</legend>{markets[sport].map((item) => <label key={item}><input type="checkbox" disabled checked={fullAnalysisSettings(settings, sport).markets.includes(item)} />{item.replace(/_/g, ' ')}</label>)}</fieldset>
        <p className="gai-note">Totals and player props: Overs only. Spreads and moneylines are unchanged. No Under is converted into an unsupported Over.</p>
        {([{ key: 'minQuality', label: 'Minimum completeness %', min: 75, max: 100 }, { key: 'recentWeight', label: 'Last-10 weighting %', max: 60 }] as const).map((field) => <label key={field.key}>{field.label}<input type="number" min={'min' in field ? field.min : 0} max={field.max} step="1" value={Math.round(settings[field.key] * 100)} required onChange={(event) => setSettings((previous) => ({ ...previous, [field.key]: Number(event.target.value) / 100 }))} /></label>)}
        <p className="gai-note">Every full analysis targets one game lean and four distinct-player props ranked by model hit probability. Unsupported markets or evidence are not invented.</p>
        </details>
        <button className="gai-run" disabled={busy || !eventId || !fullAnalysisSettings(settings, sport).markets.length || !status.oddsReady}>{busy ? 'Analysis in progress…' : `Run analysis · up to ${requestedMarkets(settings, sport).size} credits`}</button>
        {isSoccer(sport) && <p className="gai-note">Soccer analysis uses regulation-time outcomes and verified sportsbook offers. Champions League games for Monday through Sunday are analyzed Monday at 1 AM Eastern; other soccer leagues are analyzed daily. Leans and props remain private until reviewed and published.</p>}
        <p className="gai-note">All GamewAIre selections, including game leans, soccer and automatic Wire picks, rank supported options only by estimated win probability. EV, odds value and payout do not determine eligibility or order. No new fixed probability cutoff is imposed.</p>
        {!isSoccer(sport) && <p className="gai-note">Run analysis includes all supported NBA/NFL game and player markets, even from a lean-only report. Refresh game lean only remains a separate 2-credit action.</p>}
        <p className="gai-note">Odds API estimate for one game. Only returned markets are charged; reusing a fresh cached report costs 0 credits. Player filters do not reduce market costs.</p>
      </form>
    </section>
    {actionError && <p role="alert" className="feed-warning">{actionError}</p>}
    {(busy || notice) && <p role="status">{busy ? 'Working with verified provider data. Existing reports remain available…' : notice}</p>}
    <details className="gai-provider"><summary>Live data setup and provider status</summary>
      <p>Odds key: {status.oddsReady ? 'Configured (provider connection is verified when games are loaded)' : 'Not configured'}. OpenAI: {status.aiReady ? 'Configured' : 'Optional; deterministic explanations are ready'}.</p>
      <ol>
        <li>Create your own account at <a href="https://the-odds-api.com/#get-access" target="_blank" rel="noreferrer">The Odds API</a>. Confirm NFL/NBA US odds, player-prop coverage and display rights.</li>
        <li>Add <code>ODDS_API_KEY</code> in <a href="https://supabase.com/dashboard/project/cbwhmouuckrqnhvfnaol/functions/secrets" target="_blank" rel="noreferrer">Supabase Edge Function Secrets</a>. Never share it in chat or a browser variable.</li>
      </ol>
      <p>Manual fresh analyses are limited to 6 per admin / 20 site-wide per hour, resetting on the hour. Scheduled jobs have a separate once-per-game allowance. Loading game lists, opening saved reports and publishing do not use that allowance. Only upcoming games. Up to 24 matched players; coverage limits and omissions are disclosed.</p>
      <button onClick={refreshHistory}>Refresh provider status</button>
    </details>
    </details>}
    </aside>
    <section id="gai-top-picks" className="gai-top-picks gai-outline" aria-label={candidateView ? 'Top Picks' : 'Top Picks and Game Leans'}>
      <div className="gai-section-heading"><h3><span aria-hidden="true">★</span> {candidateView ? 'Top Picks' : 'Top Picks & Game Leans'}</h3><span className="gai-tag">{candidateView ? 'Admin candidates · unpublished' : 'Published picks'}</span></div>
      {!candidateView && <div className="gai-sport-tabs" role="group" aria-label="Published sport">
        {(['all', 'NBA', 'NFL', ...soccerSports] as const).map((league) => <button key={league} aria-pressed={memberSport === league}
          onClick={() => { setMemberSport(league); setMemberGame(''); }}>{league === 'all' ? 'All sports' : league}</button>)}
      </div>}
      {candidateView ? <section aria-label="Analysis reports">
        <a className="gai-back-games" href="#gai-saved-games" onClick={(event) => {
          event.preventDefault();
          const tools = document.querySelector<HTMLDetailsElement>('.gai-admin-workspace');
          if (tools) tools.open = true;
          document.getElementById('gai-saved-games')?.scrollIntoView({ block: 'start',
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        }}>Choose another saved game · 0 credits</a>
        {!!matchingRuns.length && <details className="gai-report-picker"><summary>Saved analysis reports</summary><label>Report<select value={report?.id ?? ''} onChange={(event) => setSelectedRun(event.target.value)}>{matchingRuns.map((run) => <option key={run.id} value={run.id}>{run.matchup} · {stamp(run.created_at)} · {statusLabels[run.status]}</option>)}</select></label></details>}
        {loaded && !matchingRuns.length && <div className="gai-empty"><h4>Ready to analyze</h4><p>No model analyses yet. Choose a game to analyze one game lean and four player props.</p></div>}
        {report && <><h4>{report.matchup}</h4><p className="gai-note">Saved report · 0 credits to view picks and explanations. Refreshing prices is optional and may use credits.</p><p role="status">{report.status === 'in_progress' && Date.now() - Date.parse(report.created_at) > 180_000 ? 'Analysis interrupted. Retry this matchup; no completed recommendation is being claimed.' : statusLabels[report.status]}</p>
          {report.status === 'no_qualifying' && <p>No qualifying value bets found for this matchup.</p>}
          {!!report.payload.playerPropMinimum && <p className="gai-note">
            {report.payload.picks?.filter((pick) => pick.market.startsWith('player_')).length ?? 0} player props · {report.payload.stretchKeys?.length ?? 0} Stretch (private label).
            {' '}{report.payload.playerPropMinimum === 4 ? 'Probability-first selections require projection agreement, not positive EV. One supported plus-money prop is reserved when available; the other slots remain probability-ranked.' : 'Legacy Stretch options did not pass every normal value screen.'}
            {' '}Supported consistent performers remain eligible at any valid price; EV and proximity to -200 do not determine eligibility.
            {' '}Target: {report.payload.playerPropMinimum} distinct players{report.payload.playerPropMinimum === 8 ? ' for this primetime NFL game' : ''}.
            {(report.payload.picks?.filter((pick) => pick.market.startsWith('player_')).length ?? 0) < report.payload.playerPropMinimum && ' Fewer eligible players had sufficient verified data and fresh markets; no missing props were invented.'}
          </p>}
          {report.payload.error && <p role="alert" className="feed-warning">{report.payload.error}</p>}
          {report.status !== 'in_progress' && <section aria-label="Best plus-money prop for this game">
            <h4>Top plus-money prop · model hit probability</h4>
            {report.payload.plusMoneyProp ? <><p className="gai-note">Highest estimated hit chance among supported +100-or-longer player props. Included in the review candidates below, not an additional combined pick. Private until published.</p>
              <PickCard pick={report.payload.plusMoneyProp} rank={1} technical /></>
              : <p className="gai-note">No supported plus-money prop was saved for this game. Missing markets or evidence are not replaced with an invented pick; older reports need a fresh analysis.</p>}
          </section>}
          {report.sport === 'NFL' && !report.settings.markets.some((market) => market.startsWith('player_')) && <p className="gai-note">This saved report checked team markets only; no player props were requested. Run the full NFL analysis below to request player candidates.</p>}
          {report.payload.playerPropMinimum && !(report.payload.picks ?? []).some((pick) => pick.market.startsWith('player_')) ? <p role="status" className="feed-warning">No eligible player props were returned. Markets may not be posted yet, or prices/data failed the checks. See Data notes &amp; excluded markets for the exact reasons; refreshing cannot create unavailable lines.</p> : null}
          {!!report.payload.soccerPlayerProjections?.length && <section aria-label="Player projections without odds">
            <h4>Player projections · not bets</h4>
            <p className="gai-note">Shot estimates use recent verified appearances in this competition. No odds or betting lines; availability for this match is not confirmed.</p>
            <ul>{report.payload.soccerPlayerProjections.map(row => <li key={`${row.team}:${row.player}`}><strong>{row.player}</strong> ({row.team}): {row.shots.toFixed(1)} projected shots · {row.appearances} appearances</li>)}</ul>
          </section>}
          {report.payload.soccerPlayerProjections && (() => {
            const missing = 4 - report.payload.soccerPlayerProjections.length
              - (report.payload.picks ?? []).filter(pick => pick.market.startsWith('player_')).length;
            return missing > 0 && <p className="gai-note">{missing} of 4 player slots unavailable: not enough verified lines or appearance data.</p>;
          })()}
          <ReviewGameLean key={`lean:${report.id}`} report={report} refresh={refreshHistory} onFreshReport={openReport} />
          {report.status === 'completed' && !!report.payload.picks?.length && <details className="gai-top-pick-tools"><summary>Prop &amp; total candidates · select &amp; publish</summary><PublishPicks key={report.id} report={report} refresh={refreshHistory} onFreshReport={openReport} /></details>}
          {report.status !== 'in_progress' && (!report.payload.picks?.length || (report.payload.picks ?? []).filter((pick) => pick.market.startsWith('player_')).length < 4) && Date.parse(report.event_start) > Date.now() && <button disabled={busy} onClick={() => {
            setBusy(true); setActionError('');
            void engineRequest<{ run: AnalysisRun; cached?: boolean }>({ action: 'analyze', sport: report.sport, eventId: report.event_id, settings: fullAnalysisSettings(report.settings, report.sport), fullAnalysis: true })
              .then(({ run, cached }) => { openReport(run); setNotice(cached ? 'Reused a fresh report; no additional Odds API credits used.' : statusLabels[run.status]); refreshHistory(); })
              .catch((cause: unknown) => setActionError(errorMessage(cause))).finally(() => setBusy(false));
          }}>{report.sport === 'NFL' ? 'Run full NFL analysis' : 'Refresh this game'} · up to {requestedMarkets(report.settings, report.sport).size} credits</button>}
          <details className="gai-diagnostics"><summary>Data notes &amp; excluded markets</summary>
            {report.payload.scheduled && <p className="gai-note">Overnight shortlist · {report.payload.scheduled.selectionNote} Saved {stamp(report.created_at)}.</p>}
            {report.payload.providerUsage && <p className="gai-note">Odds API: {report.payload.providerUsage.requestCost ?? 'Unknown'} credits for this saved request · {report.payload.providerUsage.creditsRemaining ?? 'Unknown'} remaining as of {stamp(report.payload.providerUsage.checkedAt)}. Opening this report uses no credits.</p>}
            {report.payload.warnings?.map((warning) => <p className="gai-note" key={warning}>{warning}</p>)}
            {report.payload.explanationMode && <p className="gai-note">{report.payload.explanationMode}</p>}
            {!!report.payload.rejected?.length && <ul>{report.payload.rejected.map((row, i) => <li key={`${row.key}:${i}`}>{row.key.split('|').slice(1).join(' · ')}: {row.reason}</li>)}</ul>}
          </details>
        </>}
      </section> : <>
        {status?.canAnalyze && onCreatePost && <CreateAnglePost picks={publishedPicks} disabled={!loaded || !!error} onCreate={onCreatePost} />}
        {status?.canAnalyze && orderDates.map((orderDate) => {
          const daySelections = memberSport === 'NFL' ? publishedSelections(
            published.filter((game) => nbaCalendarDate(new Date(game.event_start)) === orderDate),
            leans.filter((game) => nbaCalendarDate(new Date(game.event_start)) === orderDate)) : dateSelections;
          return <div key={orderDate}>
          <GamewaireBestBetsDownload picks={daySelections} orders={orders} date={orderDate} disabled={!loaded || !!error} />
          <GamewairePickOrder date={orderDate} refresh={refreshHistory}
            picks={daySelections}
            visibleKeys={matchingSelections.map((pick) => pick.key)}
            renderPick={(pick, rank, orderedKeys) => <PickCard pick={pick} rank={rank}
              bestBet={bestBetLabels(orderedKeys.flatMap((key) => matchingSelections.filter((selection) => selection.key === key))).get(pick.key)}
              lean={daySelections.find((selection) => selection.key === pick.key)?.isGameLean}
              stretch={stretches.some((row) => row.pick_key === pick.key && published.some((game) => game.run_id === row.run_id && game.picks.some((candidate) => candidate.key === pick.key)))}
              record={picks.find((row) => (daySelections.find((selection) => selection.key === pick.key)?.isGameLean ? row.is_game_lean : row.is_top_pick)
                && row.data.key === pick.key && row.data.book === pick.book && row.american === pick.american && row.data.modelVersion === pick.modelVersion)} />}
            order={orders.find((order) => order.game_date === orderDate)}
            onSave={(saved) => { setOrders((previous) => [saved, ...previous.filter((order) => order.game_date !== saved.game_date)]); refreshHistory(); }} />
          </div>;
        })}
        {memberReport && <p>{memberReport.matchup} · Published {stamp(memberReport.published_at)}</p>}
        {loaded && !publishedPicks.length && !weekLoading && <div className="gai-empty"><h4>No published picks yet</h4><p>No published picks or Game Leans for this league and {memberSport === 'NFL' ? 'week' : 'date'} yet. An admin must analyze and publish a game first.</p></div>}
        {!status?.canAnalyze && <div className="gai-picks gai-published-picks">{publishedPicks.map((pick, index) => <PickCard key={`${pick.key}:${pick.book}:${pick.american}`} pick={pick} rank={index + 1}
          bestBet={publishedBestBets.get(pick.key)}
          lean={pick.isGameLean}
          record={picks.find((row) => (pick.isGameLean ? row.is_game_lean : row.is_top_pick)
            && row.data.key === pick.key && row.data.book === pick.book && row.american === pick.american && row.data.modelVersion === pick.modelVersion)} />)}</div>
        }
      </>}
    </section>
    <aside className="gai-why gai-outline" aria-label="How picks are ranked">
      <h3>Behind the picks</h3>
      <ul><li>Actual sportsbook lines and prices</li><li>Estimated hit probability drives ranking</li><li>Moneylines favored on close ties</li><li>High-usage rotation players prioritized</li><li>Value and data checks before selection</li></ul>
      <div className="gai-callout"><b>Smarter data.<br />Clearer decisions.</b><p>No guaranteed outcomes. A higher hit estimate does not necessarily mean better value at the offered odds.</p></div>
      <details><summary>Ranking explained</summary><p>Probabilities are grouped into one-percentage-point bands. Within a band, moneylines come first, then higher recorded offensive involvement and minutes. Popularity itself is not a measured model input. Lower-probability bands never jump ahead because of player fame or market type.</p>
        <p>Moneylines and props must pass verified evidence, projection and freshness checks, not an EV threshold. No market is forced into the list. NBA rotation rankings are not confirmed starters.</p></details>
    </aside>
    </div>
    <details id="gai-results" className="gai-history"><summary>Results &amp; pick history</summary>
    <section aria-label="Model performance">
      <div className="gai-results-heading"><div><span className="eyebrow">THE RECORD</span><h3>Published pick results</h3></div>
        <label>Results sport<select value={historySport} onChange={(event) => setHistorySport(event.target.value)}><option value="all">All sports</option>{(['NBA', 'NFL', ...soccerSports] as const).map(value => <option key={value}>{value}</option>)}</select></label>
      </div>
      {status?.canAnalyze && <GamewaireResultsDownload picks={picks} disabled={!loaded || !!error} />}
      <p className="gai-note">Published picks are checked every five minutes and graded from verified final scores and player statistics. Missing data, DNPs and unclear results stay pending for review. Admin corrections remain available.</p>
      <div className="gai-sport-tabs" role="group" aria-label="Results type">
        {([['top', 'Top Picks'], ['leans', 'Game Leans'], ['automatic', 'Wire Picks'], ['all', 'All Picks']] as const).map(([value, label]) =>
          <button key={value} aria-pressed={resultsView === value} onClick={() => { setResultsView(value); setMarket('all'); }}>{label}</button>)}
      </div>
      <p className="gai-note">{resultsView === 'top' ? 'Top Picks record only.' : resultsView === 'leans' ? 'Published Game Leans record only, including lean-only selections.' : resultsView === 'automatic' ? 'NFL and NBA GamewAIre Picks and Winner Leans shown on The Wire, saved before kickoff.' : 'All published Top Picks, Game Leans and Wire Picks. Identical selections at the same price and model version count once.'}
        {' '}Automatic tracking locks the first pregame selection per game; later refreshes do not rewrite it. Winner leans grade the winner; spread picks grade the saved spread. Private analyses and unverified historical selections do not enter the record.</p>
      {loaded && <dl className={`gai-results-stats${status?.canAnalyze ? '' : ' gai-results-public'}`}>
        <div><dt>Record</dt><dd>{historyPicks.filter((pick) => pick.result === 'win').length}<span> W · </span>{historyPicks.filter((pick) => pick.result === 'loss').length}<span> L</span></dd></div>
        <div><dt>Pending</dt><dd>{record.pending}</dd></div>
        <div><dt>Win rate</dt><dd className={record.winRate !== null && record.winRate > 0.5 ? 'gai-hit-rate-positive' : undefined}>{percent(record.winRate)}</dd></div>
        {status?.canAnalyze && <><div className={record.profit > 0 ? 'gai-profit-positive' : record.profit < 0 ? 'gai-profit-negative' : ''}><dt>Profit / loss</dt><dd>{record.profit > 0 ? '+' : ''}{record.profit.toFixed(2)}<span> units</span></dd></div>
        <div><dt>ROI</dt><dd>{percent(record.roi)}</dd></div></>}
      </dl>}
      <p className="gai-note">Summary: all {historySport === 'all' ? 'sports' : historySport} history{status?.canAnalyze && ' · 1 unit per recorded pick'}. Win rate excludes pushes and voids. Withdrawn settled picks remain included.</p>
      <div className="gai-history-toolbar">
        <label>Game date (Eastern)<input type="date" value={historyDate} onChange={(event) => setHistoryDate(event.target.value)} /></label>
        <label>Result<select value={pickStatus} onChange={(event) => setPickStatus(event.target.value)}><option value="all">All results</option>
          {Object.entries(resultLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}<option value="withdrawn">Withdrawn</option></select></label>
        <button onClick={() => { setHistoryDate(''); setPickStatus('all'); setMarket('all'); setMinEV(''); setMinOdds(''); setMaxOdds(''); }}>Clear filters</button>
      </div>
      <details className="gai-history-advanced"><summary>More filters</summary><div className="gai-form">
        <label>Market<select value={market} onChange={(event) => setMarket(event.target.value)}><option value="all">All markets</option>{[...new Set(resultPicks.map((pick) => pick.market))].map((item) => <option key={item} value={item}>{marketLabels[item] ?? item.replace(/_/g, ' ')}</option>)}</select></label>
        <label>Minimum EV %<input type="number" value={minEV} onChange={(event) => setMinEV(event.target.value)} /></label>
        <label>Minimum American odds<input type="number" value={minOdds} onChange={(event) => setMinOdds(event.target.value)} /></label>
        <label>Maximum American odds<input type="number" value={maxOdds} onChange={(event) => setMaxOdds(event.target.value)} /></label>
      </div></details>
      <div className="gai-history-list-heading"><h4>Pick history</h4><span className="gai-tag">{visible.length} matching picks · newest games first</span></div>
      {!loaded && <p role="status">Loading pick history…</p>}
      {loaded && !visible.length && <p className="gai-history-empty">No published picks match these filters.</p>}
      <ul className="gai-history-list" aria-label="Published pick history">
        {visible.map((pick) => <li key={pick.id} className="gai-history-row">
          <div className="gai-history-pick"><span className="eyebrow">{pick.sport} · {marketLabels[pick.market] ?? pick.market.replace(/_/g, ' ')}</span>
            <span className="gai-tag">{[pick.is_top_pick && 'Top Pick', pick.is_game_lean && 'Game Lean', pick.is_automatic && 'Wire Pick'].filter(Boolean).join(' + ')}</span>
            <h4>{pickTitle(pick.data)}</h4>{status?.canAnalyze && stretches.some((row) => row.run_id === pick.run_id && row.pick_key === pick.data.key) && <span className="gai-stretch">Stretch · only you</span>}<small>{pick.data.away} @ {pick.data.home} · {stamp(pick.event_start)}</small>
            {pick.withdrawn && <span className="gai-tag">Withdrawn</span>}
          </div>
          <div className="gai-history-price"><b>{odds(pick.american)}</b><small>{pick.data.book}</small></div>
          <span className={`gai-result gai-result-${pick.result}`}>{resultLabels[pick.result]}</span>
          {(pick.settlement_note || status?.canAnalyze) && <div className="gai-history-actions">
            {pick.settlement_note && <details><summary>Settlement note</summary><p>{pick.settlement_note}</p></details>}
            {status?.canAnalyze && <Settlement key={`${pick.id}:${pick.revision}`} pick={pick} refresh={refreshHistory} />}
          </div>}
        </li>)}
      </ul>
      {loaded && status?.canAnalyze && <details className="gai-history-advanced"><summary>Model diagnostics &amp; breakdowns</summary>
        <p className="gai-note">{record.total} tracked · {record.settled} settled. Repeated identical selections are counted once. Verified final results and admin corrections; no simulated results.</p>
        <dl className="gai-metrics"><div><dt>Brier score</dt><dd>{record.brier?.toFixed(3) ?? 'Unavailable'}</dd></div>
          <div><dt>Log loss</dt><dd>{record.logLoss?.toFixed(3) ?? 'Unavailable'}</dd></div><div><dt>Closing price value</dt><dd>{percent(record.closingPriceValue)}</dd></div></dl>
        <p className="gai-note">These descriptive metrics are not proof of an edge. Closing price value compares prices at the same line, not line movement. Breakdowns follow the selected sport, not the list filters.</p>
        {Object.entries(breakdowns).map(([name, groups]) => <div className="gai-table" key={name}><table><caption>{name} breakdown</caption><thead><tr><th>Group</th><th>Total</th><th>Settled</th><th>ROI</th><th>Predicted probability</th><th>Observed win rate</th><th>Brier</th></tr></thead><tbody>{groups.map((group) => <tr key={group.label}><th scope="row">{group.label}</th><td>{group.total}</td><td>{group.settled}</td><td>{percent(group.roi)}</td><td>{percent(group.predicted)}</td><td>{percent(group.winRate)}</td><td>{group.brier?.toFixed(3) ?? 'Unavailable'}</td></tr>)}</tbody></table></div>)}
      </details>}
    </section>
    </details>
    <details><summary>Methodology and limitations</summary>
      <p>Probability grades summarize the unrounded estimated win probability: A: 75%+, A-: 70 to below 75%, B+: 65 to below 70%, B: 55 to below 65%, B-: 50 to below 55%, C: below 50%. Green indicates an estimate of at least 50%, not good value or a betting recommendation. Estimates are unvalidated.</p>
      <p>The separate value/quality score is a transparent 0-100 rubric: conservative EV / 15% (40 points), edge / 15 percentage points (25), estimated EV / 25% (20), completeness (15). Each factor is capped at its weight. This heuristic has not been validated against outcomes and is not a probability.</p>
      <p>NBA early season: before 12 current-season games, 50% weight goes to current-season games and 50% to all available previous-season regular-season game logs (minimum 12). At least one recent current-season game is required; no repeated season-average pseudo-games. Current-season-only analysis resumes at 12 games. Recent-10 weighting is paused during the equal blend. NFL requires 8 observations, supplementing a short current-season sample with verified prior-season games. NBA/NFL estimates use a neutral 50% four-observation prior, not sportsbook probabilities. Conservative EV is diagnostic only, never a selection screen. These estimates are not calibrated confidence.</p>
      <p>NBA player pool: top five by recent minutes among matched offered players, requiring 24+ minutes, plus other players averaging 18+ minutes and 12+ offensive involvement over up to five current-season games. Involvement = field goal attempts + 0.44 x free throw attempts + turnovers; it is a proxy, not official usage percentage. These are rotation estimates, not confirmed starters. Missing involvement cannot qualify a bench player. Active status and stable minutes checks still apply.</p>
      <p>Team markets use season scoring margins or totals, with a simple opponent-margin adjustment. NBA props require reasonably stable minutes; NFL opportunity and injury effects remain uncertain. Completeness is 80% for supported team/NBA data, 75% for NFL props lacking snap-share data, and lower/ineligible for missing identity, status, logs or playing time. No ATS, positional-defense, scheme, home-field or injury coefficient is invented.</p>
      <p>Every analysis mode and automatic Wire selection ranks supported options only by exact estimated win probability; ties use a stable selection key, never EV, odds value, payout or a value/quality score. There is no fixed probability floor or -200 prop-price cap. Full NBA/NFL analyses target four distinct-player props plus a supported game market. The weighted projection must support the selected side; soccer match winners include the draw without a 50% cutoff. NFL prop distributions are scaled to the saved game-specific simulation projection; missing matching simulations exclude those props. NBA uses its weighted analysis projection. Existing completeness, identity, availability, freshness and market checks still apply. These heuristic estimates are uncalibrated, and a higher hit rate does not guarantee a profitable price. You can publish up to four candidates per game. At most one selection per player and one game market; other correlations remain possible. Missing historical sportsbook lines mean no ATS trend is claimed. Odds older than 10 minutes are rejected; supported data must be fetched within an hour. Historical picks are unchanged. Model version: {modelVersion}.</p>
      <p>Historical replay tooling rejects future observations and requires pre-event odds/data snapshots. No licensed historical dataset or validated backtest is configured yet. No reliability or profitability claim is made.</p>
    </details>
    </div>
  </section>;
}
