import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { Check, X } from 'lucide-react';
import { supabase } from './services/supabaseClient';
import { anglePicks, angleSport, angleSportRecords, publishedAnglePicks, readAngles } from './services/theAngle';
import type { Angle, AnglePick, AngleSportKey } from './services/theAngle';
import { PickResult } from './AnglePicks';
import { pickCategories, pickCategory, pickCategoryLabels } from './services/anglePicks';
import type { PickCategory } from './services/anglePicks';
import { readRenderSnapshot, saveRenderSnapshot } from './services/renderSnapshots';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';
import { ResultsGraphicDownload } from './GamewaireResultsDownload';
import { renderAnalystResultsGraphic } from './services/analystResultsGraphic';
import useGamewairePickPerformance from './useGamewairePickPerformance';

const message = (cause: unknown) => cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string'
  ? cause.message : 'Could not load results. Please retry.';

type SimulationRecord = { sport: string; wins: number; losses: number; ties: number; ungraded: number };

export default function OurResults({ user }: { user: User | null }) {
  const [saved] = useState(() => readRenderSnapshot('results', 'last'));
  const [rows, setRows] = useState<Angle[]>(saved?.rows ?? []);
  const [admin, setAdmin] = useState(false);
  const [loaded, setLoaded] = useState(!!saved);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [accessError, setAccessError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [selectedSport, setSelectedSport] = useState<AngleSportKey | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<PickCategory | null>(null);
  const [simulationRecord, setSimulationRecord] = useState<{ ownerId: string; rows?: SimulationRecord[] }>();
  const gamewaireRecord = useGamewairePickPerformance(user?.id, refresh, false);
  useEffect(() => subscribeForegroundRefresh(() => setRefresh((value) => value + 1)), []);

  useEffect(() => {
    let active = true;
    const client = supabase;
    if (!user || !client) { setAdmin(false); setSimulationRecord(undefined); return; }
    void Promise.resolve(client.from('livewire_roles').select('role').eq('user_id', user.id).maybeSingle()).then(async ({ data, error }) => {
      if (error) throw error;
      if (active) { setAdmin(data?.role === 'owner' || data?.role === 'admin'); setAccessError(''); }
      if (!active) return;
      if (data?.role !== 'owner') { setSimulationRecord(undefined); return; }
      const record = await client.rpc('owner_simulation_record');
      if (active) setSimulationRecord({ ownerId: user.id, rows: !record.error && Array.isArray(record.data) ? record.data : undefined });
    }).catch((cause: unknown) => { if (active) { setAdmin(false); setSimulationRecord(undefined); setAccessError(`Could not check result editing access: ${message(cause)}`); } });
    return () => { active = false; };
  }, [user?.id, refresh]);

  useEffect(() => {
    if (busy) return;
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    setRefreshing(true);
    async function load() {
      if (!supabase) throw new Error('Account services are not configured.');
      const next: Angle[] = [];
      for (let offset = 0; ; offset += 500) {
        const response = await supabase.from('angles').select('*').eq('status', 'published')
          .order('published_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false }).range(offset, offset + 499).abortSignal(controller.signal);
        if (response.error) throw response.error;
        next.push(...readAngles(response.data));
        if (!active) return;
        if (response.data.length < 500) break;
      }
      setRows(next); setLoaded(true); setError('');
    }
    void load().catch((cause: unknown) => { if (active) setError(`Could not refresh results: ${message(cause)} Saved results may be out of date.`); })
      .finally(() => { window.clearTimeout(timeout); if (active) setRefreshing(false); });
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') setRefresh((value) => value + 1); }, 30_000);
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); window.clearInterval(timer); };
  }, [user?.id, refresh, busy]);

  useEffect(() => {
    if (loaded) saveRenderSnapshot('results', 'last', { rows: rows.map((row) => ({
      ...row, narrative: '', evidence: '', counterpoint: '', source_url: '', source_label: '', image_paths: [],
    })) });
  }, [rows, loaded]);

  async function updatePick(story: Angle, pickId: string, changes: Partial<Pick<AnglePick, 'result' | 'category'>>) {
    if (!supabase || !admin || busy) return;
    setBusy(true); setActionError(''); setNotice('');
    try {
      const response = await supabase.from('angles').update({
        picks: anglePicks(story).map((pick) => pick.id === pickId ? { ...pick, ...changes } : pick),
        revision: story.revision + 1,
      }).eq('id', story.id).eq('revision', story.revision).eq('status', 'published').select('*').maybeSingle();
      if (response.error) throw response.error;
      if (!response.data) throw new Error('Another admin changed or unpublished this story. Results are refreshing; check the latest version before trying again.');
      const saved = readAngles([response.data])[0];
      setRows((previous) => previous.map((row) => row.id === saved.id ? saved : row));
      setNotice('Pick updated.');
    } catch (cause) {
      setActionError(message(cause));
      setRefresh((value) => value + 1);
    } finally { setBusy(false); }
  }
  const picks = publishedAnglePicks(rows);
  const records = angleSportRecords(rows);
  const sportLabel = records.find((sport) => sport.key === selectedSport)?.label;
  const winRate = gamewaireRecord.record?.winRate ?? null;
  const winRateLabel = gamewaireRecord.loading ? '…%' : winRate === null ? '—%' : `${(winRate * 100).toFixed(1)}%`;
  const visiblePicks = picks.filter(({ story, pick }) => (!selectedSport || angleSport(story.game_id).key === selectedSport)
    && (!selectedCategory || pickCategory(pick) === selectedCategory));
  return <section className="angle-panel results-panel" aria-label="Our Results">
    {user && <details open className="results-records results-gamewaire-record" aria-label="GamewAIre pick record">
      <summary>
        <span>GamewAIre Win %</span>
        <strong className={`results-gamewaire-rate${winRate !== null && winRate > 0.5 ? ' is-positive' : ''}`}>{winRateLabel}</strong>
        <small>{gamewaireRecord.record ? `${gamewaireRecord.record.wins} W · ${gamewaireRecord.record.losses} L · ${gamewaireRecord.record.pushes} pushes · All sports` : 'All tracked GamewAIre picks · pushes and voids excluded'}</small>
      </summary>
      <p>All tracked Top Picks, Game Leans, and Wire Picks. Win rate updates with the saved pick results and excludes pushes and voids.</p>
      {gamewaireRecord.error && <p role="status">Could not refresh the GamewAIre record{gamewaireRecord.record ? '; showing the last loaded result.' : '.'}</p>}
    </details>}
    {user && simulationRecord?.ownerId === user.id && <details open className="results-records" aria-label="Private simulation record">
      <summary><span>Simulation record</span><strong>NBA &amp; NFL</strong><small>Record by sport · Only you</small></summary>
      {simulationRecord.rows ? <table aria-label="Settled simulation results by sport">
        <thead><tr><th>Sport</th><th>Wins</th><th>Losses</th><th>Win %</th><th>Ties</th><th>Ungraded</th></tr></thead>
        <tbody>{simulationRecord.rows.map(row => <tr key={row.sport}>
          <th scope="row">{row.sport}</th>
          <td className="results-record-wins">{row.wins}</td><td className="results-record-losses">{row.losses}</td>
          <td><strong>{row.wins + row.losses > 0 ? `${(100 * row.wins / (row.wins + row.losses)).toFixed(1)}%` : '-'}</strong></td>
          <td>{row.ties}</td><td>{row.ungraded}</td>
        </tr>)}</tbody>
      </table> : <p role="status">Simulation record unavailable.</p>}
    </details>}
    <p className="angle-disclaimer">Results are marked by admins. Editorial opinions, not betting recommendations.</p>
    {loaded && refreshing && <p className="nfl-data-note" role="status">Showing saved results while checking for updates.</p>}
    {accessError && <p className="feed-warning" role="status">{accessError}</p>}
    {error && <p className="feed-warning" role="alert">{error} <button onClick={() => setRefresh((value) => value + 1)}>Retry</button></p>}
    {actionError && <p className="feed-warning" role="alert">{actionError}</p>}
    {notice && <p className="angle-notice" role="status">{notice}</p>}
    {!loaded && !error && <p role="status">Loading results...</p>}
    {admin && <ResultsGraphicDownload generate={() => renderAnalystResultsGraphic(rows)} disabled={!loaded || refreshing || busy || !!error}
      filename="GameWire-Analyst-Desk-Straights-Results.png"
      description="1080 x 1350 PNG. All-time straight record plus your top three sports by win rate, then wins. Includes winning Sprinkles only. Filters do not change the export."
      alt="Analyst Desk straight-pick results and top three sports records" />}
    {loaded && (['straight', 'parlay'] as const).map((category) => {
      const categoryRecords = angleSportRecords(rows, category);
      return <details className="results-records" key={category}>
      <summary>
        <span>{pickCategoryLabels[category]} record</span>
        <strong><span className="results-record-wins">{categoryRecords.reduce((sum, sport) => sum + sport.wins, 0)} Wins</span>
          <span aria-hidden="true"> - </span>
          <span className="results-record-losses">{categoryRecords.reduce((sum, sport) => sum + sport.losses, 0)} Losses</span></strong>
        <small>Record by sport</small>
      </summary>
      <p>All published {pickCategoryLabels[category].toLowerCase()} picks across all weeks. Hit counts as a win; Missed counts as a loss. Pending picks are excluded. {category === 'straight' ? 'Winning Sprinkles add wins; missed Sprinkles do not add losses.' : 'Sprinkles are excluded. Each parlay counts once, not once per leg.'}</p>
      <table aria-label={`${pickCategoryLabels[category]} admin-reported wins and losses by sport`}>
        <thead><tr><th scope="col">Sport</th><th scope="col">Wins</th><th scope="col">Losses</th></tr></thead>
        <tbody>{categoryRecords.map((sport) => <tr key={sport.key} className={selectedSport === sport.key ? 'results-sport-selected' : undefined}>
          <th scope="row"><button type="button" className="results-sport-filter" aria-pressed={selectedSport === sport.key} aria-controls="results-picks-feed" onClick={() => setSelectedSport(sport.key)}><span className="angle-sport-emoji" aria-hidden="true">{sport.emoji}</span>{sport.label}</button></th>
          <td className="results-record-wins">{sport.wins}</td>
          <td className="results-record-losses">{sport.losses}</td>
        </tr>)}</tbody>
      </table>
    </details>;
    })}
    {loaded && <div className="results-feed-filter" role="group" aria-label="Filter picks by type">
      <button type="button" aria-pressed={selectedCategory === null} onClick={() => setSelectedCategory(null)}>All types</button>
      {pickCategories.map((category) => <button type="button" key={category} aria-pressed={selectedCategory === category} onClick={() => setSelectedCategory(category)}>{pickCategoryLabels[category]}</button>)}
      <p>Winning Sprinkles count toward the Straight record. Missed and pending Sprinkles do not count.</p>
    </div>}
    {loaded && <div className="results-feed-filter">
      <p role="status">{sportLabel ? `${sportLabel} picks` : 'All sports'} · {selectedCategory ? pickCategoryLabels[selectedCategory] : 'All types'} · {visiblePicks.length} {visiblePicks.length === 1 ? 'pick' : 'picks'} · All weeks</p>
      {selectedSport && <button type="button" onClick={() => setSelectedSport(null)}>Show all sports</button>}
    </div>}
    {loaded && !picks.length && <p className="angle-empty">No published Admin picks yet. Picks added to The Angle will appear here individually.</p>}
    {loaded && picks.length > 0 && !visiblePicks.length && <p className="angle-empty">No published {sportLabel ?? ''}{selectedCategory ? ` ${pickCategoryLabels[selectedCategory]}` : ''} picks yet.</p>}
    <div className="results-stories" id="results-picks-feed">{visiblePicks.map(({ story, pick }) => <article className="angle-card" key={`${story.id}:${pick.id}`}>
      <div className={`angle-pick results-pick-${pick.result}`}>
        <div className="angle-pick-heading"><span className="results-pick-label"><span className="angle-sport-emoji" aria-hidden="true">{angleSport(story.game_id).emoji}</span>Admin pick · {pickCategoryLabels[pickCategory(pick)]} · Opinion</span><PickResult result={pick.result} /></div>
        <h3 className="results-pick-text">{pick.text}</h3>
      </div>
      <h4>{story.title}</h4><p className="angle-matchup">{angleSport(story.game_id).key === 'NFL' ? '' : `${angleSport(story.game_id).label} · `}{story.matchup} · {story.season} · Week {story.week}</p>
      <a href={`#analyst-desk/story/${story.id}`}>View story</a>
      {admin && <div className="angle-actions" role="group" aria-label={`Result for pick: ${pick.text}`}>
        <label>Pick type<select className="pick-type-select" aria-label={`Pick type for: ${pick.text}`} value={pickCategory(pick)} disabled={busy} onChange={(event) => {
          const category = pickCategories.find((value) => value === event.target.value);
          if (category) void updatePick(story, pick.id, { category });
        }}>{pickCategories.map((category) => <option key={category} value={category}>{pickCategoryLabels[category]}</option>)}</select></label>
        {(['hit', 'miss', 'pending'] as const).map((result) => <button key={result} className={`grade-${result}`} aria-pressed={pick.result === result} disabled={busy} onClick={() => void updatePick(story, pick.id, { result })}>{result === 'hit' ? <Check size={18} aria-hidden="true" /> : result === 'miss' ? <X size={18} aria-hidden="true" /> : null}{result === 'hit' ? 'Mark hit' : result === 'miss' ? 'Mark missed' : 'Reset to pending'}</button>)}
      </div>}
    </article>)}</div>
  </section>;
}
