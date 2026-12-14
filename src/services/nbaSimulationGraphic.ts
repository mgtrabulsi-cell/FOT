import { renderBetGraphic } from './betGraphicStyle';
import type { NBAPlayerProjection, NBAStatLine } from '../../supabase/functions/_shared/nbaSimulation';

export async function renderNBADailyTripleGraphic(rows: Array<{ player: NBAPlayerProjection & { team: string; opponent: string };
  rank: number; projection: string; actual?: NBAStatLine }>): Promise<Blob> {
  if (!rows.length || rows.length > 3) throw new Error('Select one to three Daily Triple players.');
  const arena = new Image();
  arena.src = '/simulation-stadium.png';
  await Promise.all([arena.decode(), document.fonts.load('italic 700 84px Oswald'), document.fonts.load('700 24px "DM Sans"')]);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1080;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The Daily Triple canvas is unavailable.');
  const scale = 1080 / 768;
  context.scale(scale, scale);
  const crop = Math.min(arena.width, arena.height);
  context.drawImage(arena, (arena.width - crop) / 2, (arena.height - crop) / 2, crop, crop, 0, 0, 768, 768);
  context.fillStyle = '#03244977'; context.fillRect(0, 0, 768, 768);
  const text = (value: string, x: number, y: number, size: number, color = '#f1f6ff', bold = false, width = 620) => {
    context.font = `${bold ? 700 : 400} ${size}px "DM Sans"`;
    context.fillStyle = color; context.fillText(value, x, y, width);
  };
  const panel = (x: number, y: number, width: number, height: number, outline: string, glow = false) => {
    const fill = context.createLinearGradient(x, y, x + width, y + height);
    fill.addColorStop(0, '#102c49'); fill.addColorStop(1, '#061423');
    context.beginPath(); context.roundRect(x, y, width, height, 12);
    context.fillStyle = fill; context.fill(); context.strokeStyle = outline; context.lineWidth = glow ? 3 : 1.5;
    if (glow) { context.shadowColor = '#00aaff'; context.shadowBlur = 12; }
    context.stroke(); context.shadowBlur = 0;
  };
  panel(92, 14, 44, 90, '#ffffff');
  text('NBA', 99, 87, 16, '#ffffff', true, 30);
  context.font = 'italic 700 82px Oswald';
  for (const [label, x, color] of [['PRA', 185, '#ffffff'], ['NBA', 343, '#00baff'], ['Sim', 513, '#ffffff']] as const) {
    context.fillStyle = color; context.fillText(label, x, 88, 170);
  }
  const cardHeight = rows.length === 3 ? 101 : 134;
  const boxHeight = rows.length === 3 ? 77 : 104;
  const panelBottom = 183 + rows.length * (cardHeight + 10);
  panel(40, 117, 688, panelBottom - 117, '#22cbff', true);
  text('T H E   D A I L Y   T R I P L E', 60, 143, 14);
  text('Daily projected PRA leaders', 60, 168, 22, '#f1f6ff', true);
  rows.forEach(({ player, rank, projection, actual }, index) => {
    const y = 183 + index * (cardHeight + 10);
    panel(58, y, 652, cardHeight, '#307dd0');
    text(`#${rank}  /  ${player.team} vs ${player.opponent}`, 76, y + 26, 17, '#c7e4ff');
    text(player.name, 76, y + 54, 24, '#f1f6ff', true, 480);
    text(projection, 76, y + 81, 19, '#f1f6ff', false, 480);
    text(String(Math.round(player.stats.pra.mean)), 632, y + 45, 43, '#43e7b0', true, 63);
    text('projected PRA', 587, y + 66, 15, '#f1f6ff', true, 110);
    if (cardHeight > 110) text('Matchup & range', 76, y + 119, 17, '#c7e4ff');
    const boxY = panelBottom + 14 + index * (boxHeight + 12);
    panel(37, boxY, 694, boxHeight, '#16aaff', true);
    text(player.name, 57, boxY + 31, 17, '#f1f6ff', true, 165);
    text(player.position || 'NBA', 57, boxY + 55, 14, '#c7e4ff');
    if (!actual) { text('Final box score unavailable', 248, boxY + 45, 19, '#c7e4ff'); return; }
    const stats = [['MIN', actual.minutes], ['PTS', actual.points], ['REB', actual.rebounds], ['AST', actual.assists],
      ['PRA', actual.points + actual.rebounds + actual.assists], ['3PM', actual.threePointers]] as const;
    stats.forEach(([label, amount], statIndex) => {
      const x = 249 + statIndex * 77;
      text(label, x, boxY + 25, 12, '#a1c8ef', true);
      text(amount === undefined ? '--' : String(Math.round(amount)), x, boxY + 51, 22, '#f1f6ff', true);
    });
  });
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not export the Daily Triple PNG.')), 'image/png'));
}

export type NBAGraphicRow = { title: string; detail: string; line: string; note: string };
export async function renderNBASimulationGraphic(title: string, subtitle: string, rows: NBAGraphicRow[]): Promise<Blob> {
  if (!rows.length) throw new Error('No verified NBA projections or results are available to export.');
  if (rows.length > 200) throw new Error('Choose a smaller NBA slate for this graphic.');
  return renderBetGraphic({
    title: title.startsWith('The Daily Triple') ? 'DAILY TRIPLE' : 'NBA SIM',
    subtitle: `${title} / ${subtitle}`,
    typography: 'brand',
    rows: rows.map(row => ({
      label: title.startsWith('The Daily Triple') ? '' : 'NBA',
      name: row.title, selection: row.line,
      ...(title.startsWith('The Daily Triple') ? {} : { detail: row.detail, note: row.note }),
    })),
    summary: title.startsWith('The Daily Triple') ? 'PROJECTED POINTS + REBOUNDS + ASSISTS' : 'GAMEWAIRE / NBA SIMULATIONS',
    note: 'Experimental estimates / Conditional on playing / Not betting recommendations',
    footerLabel: 'NBA MODEL ESTIMATES',
  });
}
