import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { loadBotDirectory, readDirectorySnapshot } from './services/gamewireBot';
import type { BotFormat, BotReport } from './services/gamewireBot';
import { loadNBAPlayerLabDirectory, readNBAPlayerLabDirectory } from './services/nbaPlayerLab';
import { findLabPlayers, labFollowup, labPlayerKey, loadLabAnswer, startComparison } from './services/playerLabChat';
import { engineRequest } from './services/gamewaire';
import { isHitQuestion, isStartQuestion, teamHitReport } from './services/playerLabResearch';
import type { LabAnswer, LabPlayer } from './services/playerLabChat';
import { NBAPlayerCard } from './PlayerLabCards';
import GamewirePercentage from './GamewirePercentage';
import { isTeamTrendQuestion, teamTrendReport } from './services/teamLabResearch';
import type { LabTeam } from './services/teamLabResearch';
import { teamSeasonLabel } from './services/teamGameLogs';
import { subscribeRenderSnapshots } from './services/renderSnapshots';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';

type Message = { id: number; role: 'user' | 'assistant'; text: string[]; player?: LabPlayer; answer?: LabAnswer; choices?: LabPlayer[]; question?: string;
  comparison?: Awaited<ReturnType<typeof startComparison>>; reports?: { entry: LabPlayer; response: LabAnswer }[] };
const initialPlayers = (): LabPlayer[] => {
  const nfl = readDirectorySnapshot(), nba = readNBAPlayerLabDirectory();
  return [...(nfl?.players.map(player => ({ sport: 'NFL' as const, player })) ?? []),
    ...(nba ? nba.players.map(player => ({ sport: 'NBA' as const, player, season: nba.season })) : [])];
};
export default function PlayerLabChat({ renderNFL, initiallyOpen = false }: { renderNFL: (report: BotReport, remove: () => void, comparison?: boolean) => ReactNode; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen), [input, setInput] = useState(''), [players, setPlayers] = useState(initialPlayers);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selected, setSelected] = useState<LabPlayer | null>(null), [format, setFormat] = useState<BotFormat>('ppr');
  const [selectedTeam, setSelectedTeam] = useState<LabTeam | null>(null);
  const [loadingDirectory, setLoadingDirectory] = useState(false), [busy, setBusy] = useState(false), [issues, setIssues] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const nextId = useRef(0), request = useRef<AbortController | null>(null), pending = useRef(false);
  useEffect(() => () => { request.current?.abort(); request.current = null; pending.current = false; }, []);
  useEffect(() => subscribeRenderSnapshots(() => {
    const saved = initialPlayers();
    setPlayers(previous => [...new Map([...previous, ...saved].map(player => [labPlayerKey(player), player])).values()]);
  }, { kind: 'nbaRoster' }), []);
  useEffect(() => {
    if (!open) return;
    return subscribeForegroundRefresh(() => { if (!pending.current) setRevision(value => value + 1); });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    const controller = new AbortController();
    const failures: string[] = [];
    const timer = setTimeout(() => { controller.abort(); if (active) {
      setLoadingDirectory(false); setIssues(previous => [...previous, 'Player search refresh timed out. Saved players remain available; use Refresh players.']);
    } }, 90_000);
    setLoadingDirectory(true); setIssues([]);
    function merge(rows: LabPlayer[], sport: LabPlayer['sport']) {
      if (!active || controller.signal.aborted) return;
      setPlayers(previous => [...new Map([...previous.filter(row => row.sport !== sport), ...rows].map(row => [labPlayerKey(row), row])).values()]);
    }
    const nfl = loadBotDirectory(controller.signal).then(result => {
      merge(result.players.map(player => ({ sport: 'NFL', player })), 'NFL');
      failures.push(...result.warnings.map(issue => `NFL: ${issue}`));
    }, cause => { if (!controller.signal.aborted) failures.push(`NFL search: ${cause instanceof Error ? cause.message : 'Unavailable'}`); });
    const nba = loadNBAPlayerLabDirectory(controller.signal, result => {
      merge(result.players.map(player => ({ sport: 'NBA', player, season: result.season })), 'NBA');
    }).then(result => { failures.push(...result.issues.map(issue => `NBA: ${issue}`)); },
      cause => { if (!controller.signal.aborted) failures.push(`NBA search: ${cause instanceof Error ? cause.message : 'Unavailable'}`); });
    void Promise.all([nfl, nba]).finally(() => {
      clearTimeout(timer);
      if (active && !controller.signal.aborted) { setLoadingDirectory(false); setIssues(failures); }
    });
    return () => { active = false; controller.abort(); clearTimeout(timer); };
  }, [open, revision]);
  function append(message: Omit<Message, 'id'>) {
    const id = ++nextId.current;
    setMessages(previous => [...previous, { ...message, id }]);
  }
  async function answer(question: string, entries: LabPlayer[]) {
    if (pending.current) return;
    const controller = new AbortController(); request.current = controller; pending.current = true; setBusy(true);
    const timer = setTimeout(() => {
      controller.abort();
      if (request.current === controller) {
        append({ role: 'assistant', text: ['Player analysis timed out. Your conversation is kept; retry the question.'] });
        request.current = null; pending.current = false; setBusy(false);
      }
    }, 75_000);
    try {
      if (!entries.length) {
        if (isHitQuestion(question) && !isTeamTrendQuestion(question)) {
          const hitRates = await teamHitReport(question, controller.signal);
          if (!controller.signal.aborted) { setSelected(null); append({ role: 'assistant', text: [`${hitRates.name}: last ${hitRates.request.games} completed games. Historical hit rates are not forecast probabilities.`], answer: { text: [], hitRates } }); }
        } else {
          const followup = selectedTeam && /^(?:what|how|and|their|they|at|on|after|off|coming|home|away|record)\b/i.test(question);
          const teamRecords = await teamTrendReport(question, controller.signal, followup ? selectedTeam : undefined);
          if (!controller.signal.aborted) {
            setSelected(null); setSelectedTeam(teamRecords.scope);
            append({ role: 'assistant', text: [`${teamRecords.scope.team.name}: completed regular-season records across ${teamRecords.seasons.map(season => teamSeasonLabel(teamRecords.scope.league, season)).join(', ')}.`], answer: { text: [], teamRecords } });
          }
        }
        return;
      }
      setSelectedTeam(null);
      const results = await Promise.allSettled(entries.map(async entry => ({ entry, response: await loadLabAnswer(entry, question, format, controller.signal) })));
      if (controller.signal.aborted) return;
      if (entries.length > 1 && isStartQuestion(question)) {
        setSelected(null);
        const reports = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
        const missing = entries.filter((_, index) => results[index].status === 'rejected').map(entry => entry.player.name);
        const comparison = reports.length ? await startComparison(reports.map(report => report.response), format, controller.signal).catch((cause: unknown) => {
          console.error('Player Lab simulation comparison unavailable', cause);
          return { rows: [], unit: '', text: ['The simulation comparison could not load. Available player reports are shown below; no start recommendation was made.'] };
        }) : undefined;
        let writeup = '';
        if (!missing.length && comparison && comparison.rows.length === entries.length) {
          try {
            const result = await engineRequest<{ writeup: string }>({ action: 'startSitWriteup',
              facts: JSON.stringify({ summary: comparison.text, unit: comparison.unit, players: comparison.rows }).slice(0, 4000) },
            AbortSignal.any([controller.signal, AbortSignal.timeout(9500)]));
            writeup = result.writeup;
          } catch (cause) {
            if (!controller.signal.aborted) console.warn('Using the verified simulation summary without an AI write-up', cause);
          }
        }
        if (!controller.signal.aborted) append({ role: 'assistant', comparison, reports, text: missing.length
          ? [`Could not load a report for ${missing.join(', ')}. No start recommendation without every named player.`, ...(comparison?.text.slice(-1).filter(() => comparison.rows.length > 0) ?? [])]
          : [...(comparison?.text ?? []), ...(writeup ? [writeup] : [])] });
        return;
      }
      for (let index = 0; index < results.length; index++) {
        const result = results[index], entry = entries[index];
        if (result.status === 'fulfilled') append({ role: 'assistant', player: entry, answer: result.value.response, text: result.value.response.text });
        else append({ role: 'assistant', player: entry, text: [`${entry.player.name}'s analysis could not load: ${result.reason instanceof Error ? result.reason.message : 'Source unavailable'}. Retry this question.`] });
      }
      if (entries.length === 1) setSelected(entries[0]);
      else {
        setSelected(null);
        append({ role: 'assistant', text: ['Players are shown using their own sport and scoring context. Name a player in your follow-up to choose one.'] });
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        console.error('Player Lab research request failed', cause);
        append({ role: 'assistant', text: [cause instanceof Error ? cause.message : 'Research could not load. Retry this question.'] });
      }
    } finally { clearTimeout(timer); if (request.current === controller) { request.current = null; pending.current = false; setBusy(false); } }
  }
  function send() {
    const question = input.trim();
    if (!question || pending.current) return;
    setInput(''); append({ role: 'user', text: [question] });
    if (isTeamTrendQuestion(question)) {
      void answer(question, []); return;
    }
    if (isStartQuestion(question) || /\b(?:compare|vs|versus)\b/i.test(question)) {
      const names = question.replace(/,\s*(?:or|and)\b/gi, ',').split(/\s*(?:,|\bor\b|\band\b|\bvs\.?\b|\bversus\b)\s*/i).filter(name => name.trim());
      const groups = names.map(name => findLabPlayers(name, players));
      const entries = [...new Map(groups.flat().map(player => [labPlayerKey(player), player])).values()];
      if (isStartQuestion(question) && groups.length === 1 && entries.length === 1) { void answer(question, entries); return; }
      if (groups.some(group => group.length !== 1) || entries.length < 2) {
        const unresolved = names.filter((_, index) => groups[index].length !== 1);
        append({ role: 'assistant', text: [loadingDirectory ? 'Player names are still loading. Retry once the roster refresh finishes.' : unresolved.length
          ? `I couldn't uniquely match: ${unresolved.join('; ')}. Try full names separated by “or” or commas.`
          : 'Name two different players to compare.'] }); return;
      }
      void answer(question, entries); return;
    }
    const matches = findLabPlayers(question, players);
    if (matches.length === 1) { void answer(question, matches); return; }
    if (matches.length === 2 && /\b(compare|vs|versus|and)\b/i.test(question)) { void answer(question, matches); return; }
    if (matches.length) {
      append({ role: 'assistant', text: ['Which player did you mean?'], choices: matches.slice(0, 10), question }); return;
    }
    if (selected && labFollowup(question)) { void answer(question, [selected]); return; }
    if (isHitQuestion(question)) { void answer(question, []); return; }
    void answer(question, []);
  }
  const suggestions = input.trim().length >= 2 ? findLabPlayers(input, players).slice(0, 8) : [];
  return <section className="gwb" aria-label="GamewAIre player analysis">
    {!initiallyOpen && <header className="gwb-chat-heading"><h3>GamewAIre Player Lab</h3>
      <button type="button" aria-expanded={open} aria-controls="gwb-chat-panel" onClick={() => setOpen(value => !value)}>{open ? 'Close chat' : 'Open chat'}</button></header>}
    {open && <div id="gwb-chat-panel" className="gwb-chat-panel">
      <details className="gwb-chat-options"><summary>Chat options</summary>
      <div className="gwb-chat-tools"><label>NFL scoring<select value={format} disabled={busy} onChange={event => {
        const value = event.target.value; if (value === 'ppr' || value === 'half' || value === 'standard') setFormat(value);
      }}><option value="ppr">PPR</option><option value="half">Half PPR</option><option value="standard">Standard</option></select></label>
        <button type="button" className="gwb-chat-refresh" aria-label="Refresh players" title="Refresh players" disabled={busy} onClick={() => setRevision(value => value + 1)}><RefreshCw size={20} aria-hidden="true" /></button>
        <button type="button" disabled={busy} onClick={() => { setMessages([]); setSelected(null); setSelectedTeam(null); }}>New conversation</button></div>
      {loadingDirectory && <p role="status">Refreshing NFL and NBA players / {players.length} saved players searchable.</p>}
      </details>
      {!!issues.length && <details className="gwb-warning"><summary>Some player sources could not refresh</summary>{issues.map((issue, index) => <p key={index}>{issue}</p>)}</details>}
      <div className="gwb-chat-thread" role="log" aria-label="NFL and NBA conversation" aria-live="polite" aria-relevant="additions">
        {!messages.length && <p className="gwb-muted">Try “Show me LeBron James’s matchup”, “Josh Allen passing yards”, then “What about his recent stats?” or “Over 30.5 PRA?”</p>}
        {messages.map(message => <article key={message.id} className={`gwb-chat-message is-${message.role}`}>
          <strong>{message.role === 'user' ? 'You' : message.player ? `GamewAIre / ${message.player.sport} / ${message.player.player.name}` : 'GamewAIre'}</strong>
          {message.text.filter(Boolean).map((text, index) => <p key={index}>{text}</p>)}
          {!!message.comparison?.rows.length && !message.reports?.length && <section aria-label="Start/sit projections">
            <div className="gwb-chat-comparison">{message.comparison.rows.map((row, index) => <div key={index}>
              <strong>{row.name}</strong>
              <p><b>{row.score.toFixed(1)}</b> {message.comparison?.unit}</p>
            </div>)}</div>
            <p className="gwb-muted">Conditional on playing. Verify availability and your league scoring before setting your lineup.</p>
          </section>}
          {!!message.reports?.length && <section className={`gwb-chat-comparison${message.reports.length === 2 ? ' gwb-chat-comparison-pair' : ''}`} aria-label="Head-to-head player comparison">{message.reports.map(({ entry, response }) => <div key={labPlayerKey(entry)}>
            <strong>{entry.player.name}</strong>
            {message.reports!.length === message.comparison?.rows.length && message.reports!.length > 1
              && 'recommendedName' in message.comparison && message.comparison.recommendedName === entry.player.name
              && <span className="gwb-start-pick">GamewAIre Pick</span>}
            <p>{message.comparison?.rows.some(row => row.name === entry.player.name)
              ? `${message.comparison.rows.find(row => row.name === entry.player.name)?.score.toFixed(1)} ${message.comparison.unit}`
              : 'Projection unavailable'}</p>
            {response.nfl && <><p>{response.nfl.summary}</p><p>{response.nfl.matchupText}</p></>}
            <details open={message.reports?.length === 2}>
            <summary>Full report</summary>
            {response.nfl && renderNFL(response.nfl, () => setMessages(previous => previous.map(row => row.id === message.id ? { ...row, reports: row.reports?.filter(report => report.entry !== entry) } : row)), true)}
            {response.nba && <NBAPlayerCard report={response.nba} onClear={() => setMessages(previous => previous.map(row => row.id === message.id ? { ...row, reports: row.reports?.filter(report => report.entry !== entry) } : row))} />}
            </details>
          </div>)}</section>}
          {message.answer?.teamRecords && <section className="gwb-hit-results" aria-label={`${message.answer.teamRecords.scope.team.name} team records`}>
            <div className="gwb-chat-table"><table>
              <caption>Current season + previous two · Regular season only</caption>
              <thead><tr><th scope="col">Split</th><th scope="col">Record</th><th scope="col">Games</th><th scope="col">Win %</th></tr></thead>
              <tbody>{message.answer.teamRecords.rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th>
                <td>{row.label.includes('bye') && !message.answer!.teamRecords!.byeSupported ? 'Unavailable' : `${row.wins}-${row.losses}${message.answer!.teamRecords!.scope.league === 'NFL' ? `-${row.ties}` : ''}`}</td>
                <td>{row.games}</td><td><GamewirePercentage value={row.percent} /></td></tr>)}</tbody>
            </table></div>
            <p className="gwb-muted">Loss streaks reset each season. Neutral-site games are excluded from home/away splits. NFL win percentage counts a tie as half a win; records are straight-up, not ATS.</p>
            {message.answer.teamRecords.scope.league === 'NFL' ? <p className="gwb-muted">Bye records use the first scheduled regular-season game after the verified official bye, excluding playoff byes.</p> : <p className="gwb-muted">NBA has no NFL-style official bye; extended rest is not labeled a bye.</p>}
            {message.answer.teamRecords.issues.map((issue, index) => <p className="gwb-warning" key={index}>{issue}</p>)}
            {!!message.answer.teamRecords.issues.length && <p className="gwb-warning">Partial verified history only; unavailable seasons or bye schedules are excluded.</p>}
          </section>}
          {message.answer?.hitRates && <section className="gwb-hit-results" aria-label={`${message.answer.hitRates.name} historical hit rates`}>
            <div className="gwb-chat-table"><table>
              <caption>{message.answer.hitRates.metric} · {message.answer.hitRates.request.comparison} each threshold</caption>
              <thead><tr><th scope="col">Threshold</th><th scope="col">Games hit</th><th scope="col">Hit rate</th></tr></thead>
              <tbody>{message.answer.hitRates.rows.map(row => <tr key={row.level}><th scope="row">{row.level}</th>
                <td>{row.hits} / {row.sample}</td><td><GamewirePercentage value={row.percent} /></td></tr>)}</tbody>
            </table></div>
            {message.answer.hitRates.issues.map((issue, index) => <p className="gwb-warning" key={index}>{issue}</p>)}
            <details><summary>Games used</summary><div className="gwb-chat-table"><table><thead><tr><th>Date</th><th>{message.answer.hitRates.metric}</th></tr></thead>
              <tbody>{message.answer.hitRates.games.map(game => <tr key={game.id}><th>{new Date(game.date).toLocaleDateString()}</th><td>{game.value ?? 'Unavailable'}</td></tr>)}</tbody>
            </table></div></details>
          </section>}
          {!!message.choices?.length && <div className="gwb-chat-choices">{message.choices.map(entry => <button key={labPlayerKey(entry)} type="button" disabled={busy} onClick={() => {
            append({ role: 'user', text: [`${entry.player.name} / ${entry.sport}`] }); void answer(message.question ?? entry.player.name, [entry]);
          }}>{entry.player.name}<small>{entry.sport} / {entry.sport === 'NFL' ? entry.player.teamAbbr : entry.player.team.abbr} / {entry.player.position}</small></button>)}</div>}
          {message.answer?.nfl && renderNFL(message.answer.nfl, () => setMessages(previous => previous.filter(row => row.id !== message.id)))}
          {message.answer?.nba && <NBAPlayerCard report={message.answer.nba} onClear={() => setMessages(previous => previous.filter(row => row.id !== message.id))} />}
        </article>)}
        {busy && <p role="status">Checking recorded stats and the saved matchup model...</p>}
      </div>
      {selected && <p className="gwb-chat-context">Following {selected.player.name} / {selected.sport}. Name another player anytime.</p>}
      {selectedTeam && <p className="gwb-chat-context">Following {selectedTeam.team.name} / {selectedTeam.league}. Ask about home/away or loss-streak records.</p>}
      <form className="gwb-chat-composer" onSubmit={event => { event.preventDefault(); send(); }}>
        <label htmlFor="gwb-chat-question">Ask about NFL/NBA players or teams</label><textarea id="gwb-chat-question" value={input} maxLength={1000} rows={2}
          placeholder="Type a question…" onChange={event => setInput(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); }
          }} />
        <button type="submit" disabled={busy || !input.trim()}>Send</button>
      </form>
      {!!suggestions.length && <div className="gwb-chat-choices" aria-label="Matching NFL and NBA players">{suggestions.map(entry => <button type="button" key={labPlayerKey(entry)} disabled={busy} onClick={() => {
        const question = input.trim(); setInput(''); append({ role: 'user', text: [question] }); void answer(question, [entry]);
      }}>{entry.player.name}<small>{entry.sport} / {entry.player.position}</small></button>)}</div>}
      <p className="gwb-muted">Answers use recorded sports data and existing GamewAIre models, not an unrestricted AI or paid chat provider. Missing data stays unavailable; projections are experimental.</p>
    </div>}
  </section>;
}
