import type { StoredPick } from './gamewaire';
import { performance } from './gamewaire';

export function resultsGraphicSections(picks: StoredPick[]) {
  const unique = [...new Map(picks.filter((pick) => pick.is_top_pick || pick.is_game_lean || pick.is_automatic).map((pick) => [pick.id, pick])).values()];
  return ([['TOP PICKS', unique.filter((pick) => pick.is_top_pick)],
    ['GAME LEANS', unique.filter((pick) => pick.is_game_lean)],
    ['AUTOMATIC PICKS', unique.filter((pick) => pick.is_automatic)], ['ALL PICKS', unique]] as const).map(([title, rows]) => {
    const record = performance(rows.map((pick) => ({ probability: pick.probability, pushProbability: pick.push_probability,
      american: pick.american, result: pick.result, withdrawn: pick.withdrawn })));
    return { title, wins: record.wins, losses: rows.filter((pick) => pick.result === 'loss').length,
      hitRate: record.winRate, pending: record.pending, pushes: rows.filter((pick) => pick.result === 'push').length,
      voids: rows.filter((pick) => pick.result === 'void').length };
  });
}
import { stadiumImage } from './betStadium';

export async function loadGamewireGraphicAssets() {
  const fonts = ['700 48px Oswald', '400 22px "DM Sans"', '700 22px "DM Sans"',
    'italic 700 48px Oswald', 'italic 700 54px "DM Sans"'];
  let fontTimeout: ReturnType<typeof setTimeout> | undefined;
  const loadedFonts = await Promise.race([Promise.all(fonts.map((font) => document.fonts.load(font))), new Promise<never>((_, reject) => {
    fontTimeout = setTimeout(() => reject(new Error('GameWire fonts timed out. Reconnect and retry the results graphic.')), 15_000);
  })]).finally(() => clearTimeout(fontTimeout));
  if (loadedFonts.some((faces) => !faces.length) || fonts.some((font) => !document.fonts.check(font))) {
    throw new Error('GameWire fonts could not load. Reconnect and retry the results graphic.');
  }
  const logo = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => { image.src = ''; reject(new Error('The GameWire logo timed out. Retry the results graphic.')); }, 15_000);
    image.onload = () => { clearTimeout(timer); resolve(image); };
    image.onerror = () => { clearTimeout(timer); reject(new Error('The GameWire logo could not load. Retry the results graphic.')); };
    image.src = `${import.meta.env.BASE_URL}gamewire-mark-transparent.png`;
  });
  return logo;
}
export type RecordGraphicSection = { title: string; wins: number; losses: number; hitRate: number | null; pending: number; pushes: number; voids: number };
export async function renderResultsGraphic(picks: StoredPick[], now = new Date(),
  analyst?: { sections: RecordGraphicSection[] }): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 1080; canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not create the results graphic.');
  const [logo, stadium] = await Promise.all([loadGamewireGraphicAssets(), stadiumImage()]);
  const ink = '#e5eaf3', muted = '#b6c6db', red = '#ff5965', green = '#86d9ad';
  const text = (value: string, x: number, y: number, size: number, color = ink, maxWidth = 960, weight = 700, family = '"DM Sans"') => {
    let fitted = size;
    const font = () => `${family === 'Oswald' ? 'italic ' : ''}${weight} ${fitted}px "DM Sans"`;
    ctx.font = font();
    while (ctx.measureText(value).width > maxWidth && fitted > 14) { fitted--; ctx.font = font(); }
    if (ctx.measureText(value).width > maxWidth) throw new Error('A results label is too long to fit the graphic.');
    ctx.fillStyle = color; ctx.fillText(value, x, y);
  };
  const gradient = ctx.createLinearGradient(0, 0, 1080, 1350);
  ctx.drawImage(stadium, 0, 0, 1080, 1350);
  gradient.addColorStop(0, 'rgba(2,10,23,.88)'); gradient.addColorStop(1, 'rgba(2,10,23,.65)');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 1080, 1350);
  const logoWidth = 340, logoHeight = logoWidth * logo.naturalHeight / logo.naturalWidth;
  ctx.drawImage(logo, 680, 65, logoWidth, logoHeight);
  ctx.fillStyle = red; ctx.fillRect(60, 55, 75, 7);
  text('GAMEWIRE', 60, 116, 36, ink, 960, 700, 'Oswald');
  if (analyst) text('ANALYST DESK', 60, 211, 66, ink, 590, 700, 'Oswald');
  else {
    text('Gamew', 60, 211, 76, ink, 960, 700, 'Oswald');
    const aiX = 60 + ctx.measureText('Gamew').width;
    text('AI', aiX, 211, 76, red, 960, 700, 'Oswald');
    text('re', aiX + ctx.measureText('AI').width, 211, 76, ink, 960, 700, 'Oswald');
  }
  text('THE RECORD', 60, 270, 30, red);
  const generated = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }).format(now);
  text(`ALL TIME / ${analyst ? 'STRAIGHTS ONLY' : 'NBA + NFL'} / AS OF ${generated.toUpperCase()} ET`, 60, 310, 22, muted);
  const sections = analyst?.sections ?? resultsGraphicSections(picks);
  if (sections.length > 4) throw new Error('At most four record sections fit on the results graphic.');
  const compact = !!analyst || sections.length === 4;
  sections.forEach((section, index) => {
    const y = 362 + index * (compact ? 198 : 264);
    text(section.title, 60, y + 28, 26, muted);
    const stats = [
      { label: 'Record', value: String(section.wins) },
      { label: 'Win rate', value: section.hitRate === null ? 'Unavailable' : `${(section.hitRate * 100).toFixed(1)}%` },
    ];
    const width = (960 - 16) / 2;
    let x = 60;
    stats.forEach((stat) => {
      ctx.beginPath(); ctx.roundRect(x, y + 50, width, compact ? 120 : 162, 12); ctx.fillStyle = '#101b2c'; ctx.fill();
      ctx.save(); ctx.shadowColor = '#18aaff'; ctx.shadowBlur = 12;
      ctx.strokeStyle = '#39bcff'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
      text(stat.label, x + 28, y + 94, 22, muted, width - 56, 400);
      const valueY = y + (compact ? 147 : 162);
      text(stat.value, x + 28, valueY, 48, stat.label === 'Win rate' && section.hitRate !== null && section.hitRate > 0.5 ? green : ink, width - 56, 700, 'Oswald');
      if (stat.label === 'Record') {
        let nextX = x + 28 + ctx.measureText(stat.value).width;
        text(' W · ', nextX, valueY, 22, muted, width - 56, 500, 'sans-serif');
        nextX += ctx.measureText(' W · ').width;
        text(String(section.losses), nextX, valueY, 48, ink, width - 56, 700, 'Oswald');
        nextX += ctx.measureText(String(section.losses)).width;
        text(' L', nextX, valueY, 22, muted, width - 56, 500, 'sans-serif');
        if (nextX + ctx.measureText(' L').width > x + width - 28) throw new Error('The record is too wide for the results graphic.');
      }
      x += width + 16;
    });
    if (!analyst) text(`${section.pushes} push / ${section.voids} void`, 60, y + (compact ? 190 : 243), 19, muted, 960, 400);
  });
  if (analyst) text('Top sports: 5+ settled straights. Ranked by win rate, then wins.', 60, 1178, 20, muted);
  text(analyst ? 'Wins / (Wins + Losses). No parlays, pending picks or sprinkles.'
    : 'Hit rate = Wins / (Wins + Losses). Pending, pushes and voids excluded.', 60, 1222, 20, muted);
  text('Verified results and admin corrections / No guaranteed future results', 60, 1260, 19, muted);
  text('gamewire.us', 60, 1305, 24, ink);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob)
    : reject(new Error('Your browser could not export the results PNG. Retry.')), 'image/png'));
}
