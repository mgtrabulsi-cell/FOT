import { renderBetGraphic } from './betGraphicStyle';
import type { NBAPlayerProjection } from '../../supabase/functions/_shared/nbaSimulation';

export async function renderNBADailyTripleGraphic(rows: Array<{ player: NBAPlayerProjection & { team: string; opponent: string };
  rank: number; projection: string }>): Promise<Blob> {
  if (!rows.length || rows.length > 3) throw new Error('Select one to three Daily Triple players.');
  const arena = new Image(), floor = new Image();
  arena.src = `${import.meta.env.BASE_URL}simulation-recap-stadium.png`;
  floor.src = `${import.meta.env.BASE_URL}simulation-stadium.png`;
  await Promise.all([arena.decode(), floor.decode(), document.fonts.load('700 40px "DM Sans"')]);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1080;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The Daily Triple canvas is unavailable.');
  const scale = 1080 / 768;
  context.scale(scale, scale);
  context.drawImage(arena, 0, 0, 768, 768);
  context.drawImage(floor, 0, floor.height * .87, floor.width, floor.height * .13, 0, 615, 768, 153);
  const floorShade = context.createLinearGradient(0, 615, 0, 768);
  floorShade.addColorStop(0, '#031026b8'); floorShade.addColorStop(1, '#03102663');
  context.fillStyle = floorShade; context.fillRect(0, 615, 768, 153);
  context.strokeStyle = '#589bff9c'; context.lineWidth = 2;
  context.beginPath(); context.ellipse(384, 809, 350, 105, 0, Math.PI, 2 * Math.PI); context.stroke();
  context.beginPath(); context.ellipse(384, 795, 495, 145, 0, Math.PI, 2 * Math.PI); context.stroke();
  context.fillStyle = '#589bff73'; context.fillRect(68, 743, 632, 2);
  const text = (value: string, x: number, y: number, size: number, color = '#f1f6ff', bold = false, width = 620) => {
    context.font = `${bold ? 700 : 400} ${size}px "DM Sans"`;
    context.fillStyle = color; context.fillText(value, x, y, width);
  };
  const panel = (x: number, y: number, width: number, height: number, outer = false) => {
    const fill = context.createLinearGradient(x, y, x + width, y + height);
    fill.addColorStop(0, outer ? '#06152bea' : '#09172a'); fill.addColorStop(1, '#051020');
    context.beginPath(); context.roundRect(x, y, width, height, outer ? 17 : 12);
    context.fillStyle = fill; context.fill();
    const border = context.createLinearGradient(x, y + height, x + width, y);
    border.addColorStop(0, outer ? '#168bff' : '#375684');
    border.addColorStop(.82, outer ? '#2184e3' : '#5c84bf');
    border.addColorStop(1, outer ? '#ff2944' : '#375684');
    context.strokeStyle = border; context.lineWidth = outer ? 2 : 1.5;
    if (outer) { context.shadowColor = '#006bff80'; context.shadowBlur = 12; }
    context.stroke(); context.shadowBlur = 0;
  };
  context.fillStyle = '#168bff'; context.fillRect(32, 45, 220, 4);
  context.fillStyle = '#ef1535'; context.fillRect(516, 45, 220, 4);
  context.font = '700 40px "DM Sans"';
  const brand = ['Gamew', 'AI', 're'];
  let brandX = (768 - context.measureText(brand.join('')).width) / 2;
  brand.forEach((part, index) => {
    text(part, brandX, 55, 40, index === 1 ? '#ef1535' : '#f1f6ff', true);
    brandX += context.measureText(part).width;
  });
  context.save(); context.textAlign = 'center';
  text('P R A   N B A   S I M', 384, 89, 20, '#bac9dd', true);
  context.restore();
  context.fillStyle = '#168bff42'; context.fillRect(32, 109, 704, 2);
  panel(34, 128, 700, 78 + rows.length * 128, true);
  text('T H E   D A I L Y   T R I P L E', 57, 158, 16, '#bac9dd', true);
  text('Daily projected PRA leaders', 57, 188, 27, '#f1f6ff', true);
  rows.forEach(({ player, rank, projection }, index) => {
    const y = 208 + index * 128;
    panel(51, y, 668, 118);
    text(`#${rank} / ${player.team} vs ${player.opponent}`, 71, y + 37, 20, '#bac9dd');
    text(player.name, 71, y + 69, 28, '#f1f6ff', true, 496);
    text(projection, 71, y + 101, 23, '#f1f6ff', false, 496);
    context.save(); context.textAlign = 'right';
    text(String(Math.round(player.stats.pra.mean)), 703, y + 62, 57, '#27a8f4', true, 118);
    text('projected PRA', 703, y + 87, 18, '#f1f6ff', true, 122);
    context.restore();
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
