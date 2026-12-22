import { useEffect, useRef, useState } from 'react';
import BetTemplatePicker from './BetTemplatePicker';
import { bestBetGraphicError, bestBetGraphicHeight, newBestBetEntry, newBestBetGraphic, readBestBetGraphic, renderBestBetGraphic } from './services/bestBetGraphic';
import type { BestBetEntry, BestBetGraphic } from './services/bestBetGraphic';
import BestBetSubjectPicker from './BestBetSubjectPicker';
import './parlayGraphic.css';

const message = (cause: unknown) => cause instanceof Error ? cause.message : 'The Best Bet graphic could not be saved or exported. Retry.';
export default function BestBetGraphicBuilder({ userId }: { userId: string }) {
  const key = `gamewire:best-bet-draft:v1:${userId}`;
  const [initial] = useState(() => {
    try { const saved = localStorage.getItem(key); return { value: saved ? readBestBetGraphic(JSON.parse(saved)) : newBestBetGraphic(), error: '' }; }
    catch (cause) { return { value: newBestBetGraphic(), error: message(cause) }; }
  });
  const [value, setValue] = useState(initial.value), [storageError, setStorageError] = useState(initial.error);
  const [blocked, setBlocked] = useState(!!initial.error), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [preview, setPreview] = useState<string[]>([]), [reset, setReset] = useState(false);
  const url = useRef<string[]>([]);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; url.current.forEach(value => URL.revokeObjectURL(value)); }; }, []);
  const save = (next: BestBetGraphic) => {
    try { localStorage.setItem(key, JSON.stringify(next)); setStorageError(''); }
    catch (cause) { setStorageError(`Draft not saved on this device: ${message(cause)}`); }
  };
  const update = (next: BestBetGraphic) => { setValue(next); save(next); setPreview([]); setError(''); };
  const edit = (id: string, patch: Partial<BestBetEntry>) => update({ ...value, entries: value.entries.map(row => row.id === id ? { ...row, ...patch } : row) });
  const download = async () => {
    setBusy(true); setError('');
    try {
      const blob = await renderBestBetGraphic(value);
      if (!mounted.current) return;
      url.current.forEach(value => URL.revokeObjectURL(value));
      url.current = blob.map(value => URL.createObjectURL(value)); setPreview(url.current);
      const link = document.createElement('a'); link.href = url.current[0]; link.download = 'GameWire-Analyst-Desk-Best-Bets-1.png'; link.click();
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  };
  return <details className="best-bet-studio"><summary>Best Bet graphic studio</summary>
    <section className="parlay-builder" aria-label="Best Bet graphic builder">
      <header><span className="eyebrow">ANALYST DESK / GRAPHIC STUDIO</span><h3>Build your Best Bets</h3>
        <p>One to eight independent straight bets from any sport. Manual selections and optional odds, not live quotes. Saved locally per account on this device. Downloading does not publish or change your results record.</p></header>
      {storageError && <p role="alert" className="feed-warning">{storageError}
        {!blocked && <button type="button" onClick={() => save(value)}>Retry draft save</button>}</p>}
      <fieldset disabled={busy || blocked}><legend>Graphic details</legend><div className="parlay-fields">
        <BetTemplatePicker value={value.template ?? value.entries[0].sport} onChange={template => update({ ...value, template,
          entries: value.entries.map(row => !row.participant && !row.selection && !row.odds ? { ...row, sport: template } : row) })} />
        <label>Title<input maxLength={48} value={value.title} onChange={event => update({ ...value, title: event.target.value })} /></label>
        <label>Slate / date / time (optional)<input maxLength={100} placeholder="NFL Week 9 / Sunday / 1 PM ET" value={value.subtitle} onChange={event => update({ ...value, subtitle: event.target.value })} /></label>
      </div>
      <small>Electric-blue, name-only cards using GameWire fonts. No player faces, photos, or team logos appear in Best Bet exports.</small>
      {value.entries.map((row, index) => <fieldset key={row.id}><legend>Straight bet {index + 1}</legend>
        <div className="parlay-fields">
        {!row.participant && <label>Sport / league<input maxLength={32} value={row.sport} onChange={event => edit(row.id, { sport: event.target.value })} /></label>}
        <label>American odds (optional)<input maxLength={12} placeholder="-110" value={row.odds} onChange={event => edit(row.id, { odds: event.target.value })} /></label>
        <label className="parlay-wide">{row.participant ? `Bet for ${row.participant.subject.name}` : 'Type your bet (no dropdown required)'}<textarea maxLength={200}
          placeholder={row.participant ? 'Over 60.5 receiving yards / Moneyline / Spread -3.5' : 'Player / team, side, exact line and stat'}
          value={row.selection} onChange={event => edit(row.id, { selection: event.target.value })} /></label>
        <label>Result mark<select value={row.result} onChange={event => {
          const result = event.target.value;
          if (result === 'pending' || result === 'hit' || result === 'miss') edit(row.id, { result });
        }}><option value="pending">Pregame / no mark</option><option value="hit">Hit / green check</option><option value="miss">Miss / red X</option></select></label>
        <button type="button" disabled={value.entries.length === 1} onClick={() => update({ ...value, entries: value.entries.filter(entry => entry.id !== row.id) })}>Remove straight {index + 1}</button>
      </div>
      <BestBetSubjectPicker sport={row.sport} value={row.participant} allowPhotos={false} onChoose={(sport, participant) => edit(row.id, { ...(participant ? { sport } : {}), participant })} />
      </fieldset>)}
      <button type="button" disabled={value.entries.length >= 8} onClick={() => update({ ...value, entries: [...value.entries, { ...newBestBetEntry(), sport: value.template ?? value.entries[0].sport }] })}>Add straight bet · {value.entries.length}/8</button>
      <p>{bestBetGraphicError(value) ?? 'Ready to download.'}</p>
      <button type="button" disabled={!!bestBetGraphicError(value)} onClick={() => void download()}>{busy ? 'Creating graphic...' : `Create Best Bet PNGs · 1122 x ${bestBetGraphicHeight(value.entries.length)}`}</button>
      </fieldset>
      {error && <p role="alert" className="feed-warning">{error}</p>}
      {preview.map((src, index) => <div className="parlay-preview" key={src}><img src={src} alt={`Best Bet selections, page ${index + 1}`} /><a href={src} download={`GameWire-Analyst-Desk-Best-Bets-${index + 1}.png`}>Download page {index + 1}</a></div>)}
      <button type="button" disabled={busy} onClick={() => setReset(true)}>Clear working template</button>
      {reset && <div><p>Discard this device's Best Bet draft and start a blank template?</p><button type="button" onClick={() => { setBlocked(false); update(newBestBetGraphic()); setReset(false); }}>Confirm clear template</button><button type="button" onClick={() => setReset(false)}>Keep draft</button></div>}
    </section>
  </details>;
}
