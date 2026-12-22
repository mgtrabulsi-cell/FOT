import type { BetTemplate } from './services/parlayGraphic';

export default function BetTemplatePicker({ value, onChange }: { value: string; onChange: (sport: BetTemplate) => void }) {
  const selected = value === 'NBA' || value === 'NHL' ? value : 'NFL';
  return <div className="bet-template-picker parlay-wide" role="group" aria-label="Graphic template">
    {(['NFL', 'NBA', 'NHL'] as const).map(sport => <button key={sport} type="button"
      aria-pressed={selected === sport} onClick={() => onChange(sport)}>{sport}</button>)}
  </div>;
}