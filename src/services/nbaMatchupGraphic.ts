import type { NBAActuals, NBAGameSimulation } from '../../supabase/functions/_shared/nbaSimulation';
import { loadGamewireGraphicAssets } from './gamewaireResultsGraphic';
import { teamMarkAbbr } from '../TeamAbbrMark';
import type { Game } from './sportsData';
import { simulationPreview } from './simulationPreview';
import { loadGraphicImage } from './parlayGraphicImage';

export async function renderNBASimRecap(game: Game, forecast: NBAGameSimulation, actuals: NBAActuals,
  projected: { away: number; home: number } | null | undefined): Promise<Blob> {
  if (forecast.status !== 'ready' || !forecast.away || !forecast.home || !forecast.forecastAt
    || actuals.away.id !== forecast.away.id || actuals.home.id !== forecast.home.id)
    throw new Error('Verified final scores do not match a saved NBA forecast.');
  const teams = [forecast.away, forecast.home];
  if (!projected) throw new Error('The saved NBA simulation score is unavailable.');
  const arena = new Image();
  arena.src = `${import.meta.env.BASE_URL}simulation-recap-stadium.png`;
  await Promise.all([arena.decode(), loadGamewireGraphicAssets()]);
  const canvas = document.createElement('canvas');
  canvas.width = 1080; canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('NBA recap canvas is unavailable.');
  ctx.scale(1080 / 768, 1350 / 960);
  ctx.drawImage(arena, 0, 0, 768, 960);
  ctx.fillStyle = '#00152d60'; ctx.fillRect(0, 0, 768, 960);
  const cyan = '#39dfff', white = '#f6f9ff', muted = '#a8bed6';
  const text = (value: string, x: number, y: number, size: number, width: number, color = white, heading = false) => {
    ctx.font = `${heading ? 'italic 700' : '600'} ${size}px ${heading ? 'Oswald' : '"DM Sans"'}`;
    ctx.fillStyle = color; ctx.fillText(value, x, y, width);
  };
  const plate = (x: number, y: number, width: number, height: number, border: string, glow = false) => {
    const fill = ctx.createLinearGradient(x, y, x + width, y + height);
    fill.addColorStop(0, '#173754'); fill.addColorStop(1, '#071625');
    ctx.beginPath(); ctx.roundRect(x, y, width, height, glow ? 20 : 13);
    ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = border; ctx.lineWidth = glow ? 3 : 1.5;
    if (glow) { ctx.shadowColor = cyan; ctx.shadowBlur = 14; }
    ctx.stroke(); ctx.shadowBlur = 0;
  };
  const rule = (x: number, y: number, width: number, color = '#39dfff') => {
    ctx.fillStyle = color; ctx.fillRect(x, y, width, 2);
  };
  const title = teams.map(team => team.name.split(' ').slice(team.name.endsWith('Trail Blazers') ? -2 : -1).join(' ').toUpperCase());
  ctx.textAlign = 'center';
  text(`${title[0]} VS ${title[1]}`, 384, 102, 79, 646, white, true);
  text('S I M U L A T I O N   R E C A P', 384, 146, 31, 430, white, true);
  rule(34, 133, 114); rule(621, 133, 113);
  const pickIndex = teams[0].winProbability === teams[1].winProbability ? -1 : teams[0].winProbability > teams[1].winProbability ? 0 : 1;
  for (const final of [true, false]) {
    const top = final ? 180 : 533;
    const card = final ? 269 : 582;
    const divider = final ? 438 : 739;
    const badgeWidth = final ? 398 : 548;
    plate(38, top, 692, final ? 324 : 332, cyan, true);
    plate(49, top + 43, 670, final ? 273 : 271, cyan);
    plate(384 - badgeWidth / 2, top - 4, badgeWidth, 49, cyan, true);
    ctx.textAlign = 'center';
    text(final ? 'FINAL SCORE' : 'PREGAME GAMEWAIRE SIMULATION', 384, top + 37, final ? 43 : 35, badgeWidth - 36, white, true);
    ctx.textAlign = 'left';
    if (final) text('NBA GAMES  /  SELECT A MATCHUP', 68, 252, 17, 620, muted);
    plate(59, card, 650, divider - card + 51, '#34658f');
    ctx.fillStyle = '#159bdf'; ctx.fillRect(60, card + 13, 4, divider - card + 24);
    if (final) text('FINAL', 77, 302, 18, 110, muted);
    const first = final ? 318 : 620;
    const scores = final ? [actuals.away.score, actuals.home.score] : [projected.away, projected.home];
    plate(89, first + 29, 50, 50, '#4b7093');
    ctx.strokeStyle = muted; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(104, first + 61);
    ctx.quadraticCurveTo(108, first + 57, 108, first + 51);
    ctx.bezierCurveTo(108, first + 42, 120, first + 42, 120, first + 51);
    ctx.quadraticCurveTo(120, first + 57, 124, first + 61);
    ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(114, first + 63, 3, 0, Math.PI); ctx.stroke();
    teams.forEach((team, index) => {
      const y = first + index * 59;
      const color = final && scores[index] < scores[1 - index] ? muted : white;
      plate(159, y, 47, 47, '#365373');
      ctx.textAlign = 'center'; text(team.abbr, 182, y + 29, 17, 42); ctx.textAlign = 'left';
      text(team.name, 219, y + 20, 23, index === pickIndex ? 201 : 390, color);
      text(team.abbr, 219, y + 45, 17, 180, muted);
      if (index === pickIndex) {
        ctx.fillStyle = '#bc233e'; ctx.beginPath(); ctx.roundRect(428, y - 1, 137, 31, 6); ctx.fill();
        text('GAMEWAIRE PICK', 439, y + 21, 17, 117, white, true);
      }
      ctx.textAlign = 'right'; text(String(scores[index]), 693, y + 34, 30, 95, color); ctx.textAlign = 'left';
    });
    rule(77, divider, 617, '#34658f');
    text(final ? game.venue : 'PREGAME SIM  /  Simulation complete', 77, divider + 32, 18, 464, muted);
    plate(554, divider + 11, 140, 30, '#245375');
    text(final ? 'Box score  >' : 'Simulation  >', 563, divider + 32, 17, 123);
    if (!final) {
      plate(59, 797, 652, 57, '#219ed5');
      text(pickIndex < 0 ? 'Saved pregame simulation' : `GamewAIre Pick #1 breakdown  ${teams[pickIndex].name}`, 84, 833, 19, 601);
    }
  }
  rule(36, 915, 201); rule(530, 915, 202);
  ctx.textAlign = 'center'; text('GamewAIre', 384, 933, 46, 260, white, true);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not export the NBA sim recap.')), 'image/png'));
}

export function nbaMatchupGraphicData(forecast: NBAGameSimulation, actuals?: NBAActuals) {
  if (forecast.status !== 'ready' || !forecast.away || !forecast.home || !forecast.forecastAt)
    throw new Error('A ready, saved NBA forecast is required for this matchup graphic.');
  if (actuals && (actuals.home.id !== forecast.home.id || actuals.away.id !== forecast.away.id))
    throw new Error('Verified final scores do not match the saved NBA forecast.');
  return [forecast.away, forecast.home].map(team => {
    const actual = actuals ? actuals.home.id === team.id ? actuals.home : actuals.away : undefined;
    return { ...team, finalScore: actual?.score,
      players: [...team.players].filter(player => !player.excluded && Number.isFinite(player.stats.pra.mean))
        .sort((a, b) => b.stats.pra.mean - a.stats.pra.mean || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        .slice(0, 5).map(player => ({ ...player, actual: actual?.players[player.id] })) };
  });
}
export async function renderNBAMatchupGraphic(forecast: NBAGameSimulation, actuals?: NBAActuals, _colors: Record<string, string | undefined> = {}): Promise<Blob> {
  const teams = nbaMatchupGraphicData(forecast, actuals);
  const [, arena] = await Promise.all([loadGamewireGraphicAssets(), new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => { image.src = ''; reject(new Error('NBA arena artwork timed out. Reconnect and retry the graphic.')); }, 15_000);
    image.onload = () => { clearTimeout(timer); resolve(image); };
    image.onerror = () => { clearTimeout(timer); reject(new Error('NBA arena artwork could not load. Reconnect and retry the graphic.')); };
    image.src = `${import.meta.env.BASE_URL}${actuals ? 'simulation-recap-stadium.png' : 'nba-preview.png'}`;
  })]);
  const canvas = document.createElement('canvas'); canvas.width = 1080; canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('NBA graphic canvas is unavailable.');
  if (!actuals) {
    const text = await simulationPreview(canvas, ctx, arena, 'nba', forecast.kickoff,
      teams.map(team => ({ name: team.name, abbr: team.abbr, score: Math.round(team.score.mean) })), loadGraphicImage);
    teams.forEach((team, index) => {
      const offset = index * 530;
      const accent = index ? '#83d9ff' : '#ff9ca7';
      ctx.drawImage(arena, offset + 356, 525, 4, 50, offset + 361, 525, 144, 50);
      const nickname = team.name.split(' ').slice(team.name.endsWith('Trail Blazers') ? -2 : -1).join(' ');
      text(nickname.toUpperCase(), offset + 365, 553, 44, 133, '#ffffff', 'left');
      team.players.forEach((player, rank) => {
        const center = [631, 714, 793, 872, 953][rank];
        const stats = player.stats;
        text(player.name, offset + 125, center - 15, 31, 307, '#ffffff', 'left');
        const line = `${Math.round(stats.points.mean)} PTS   ${Math.round(stats.rebounds.mean)} REB   ${Math.round(stats.assists.mean)} AST   ${stats.threePointers ? Math.round(stats.threePointers.mean) : 'N/A'} 3PM`;
        text(line, offset + 125, center + 18, 20, 305, '#ccd9ed', 'left', false);
        text(String(Math.round(stats.pra.mean)), offset + 485, center - 2, 44, 83, accent);
      });
    });
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('NBA matchup graphic could not be created.')), 'image/png'));
  }
  const white = '#f6f7fa', muted = '#b7c5d5', blue = '#008bff', red = '#ed002e';
  ctx.drawImage(arena, 0, 0, 1080, 1350);
  ctx.fillStyle = '#01040b45'; ctx.fillRect(0, 0, 1080, 1350);
  const floor = ctx.createLinearGradient(0, 590, 0, 1350);
  floor.addColorStop(0, '#674d3390'); floor.addColorStop(.5, '#263144b0'); floor.addColorStop(1, '#020812');
  ctx.fillStyle = floor; ctx.fillRect(0, 610, 1080, 740);
  ctx.strokeStyle = '#d7c3a330'; ctx.lineWidth = 2;
  for (let x = -800; x <= 1900; x += 90) {
    ctx.beginPath(); ctx.moveTo(540 + (x - 540) * .18, 610); ctx.lineTo(x, 1350); ctx.stroke();
  }
  for (let row = 1; row < 15; row++) {
    const y = 610 + (row / 14) ** 2 * 740;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1080, y); ctx.stroke();
  }
  ctx.strokeStyle = '#b7d3ed80'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(540, 658, 165, 28, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeRect(507, 532, 66, 42); ctx.strokeRect(531, 550, 20, 15);
  ctx.strokeStyle = '#e87239'; ctx.beginPath(); ctx.ellipse(541, 573, 20, 5, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = '#bed1e980'; ctx.beginPath(); ctx.moveTo(541, 579); ctx.lineTo(541, 616); ctx.stroke();
  for (const [x, color] of [[180, '#008bff50'], [900, '#ed002e50']] as const) {
    const reflection = ctx.createRadialGradient(x, 670, 0, x, 670, 310);
    reflection.addColorStop(0, color); reflection.addColorStop(1, '#00000000');
    ctx.fillStyle = reflection; ctx.fillRect(0, 610, 1080, 740);
  }
  const text = (value: string, x: number, y: number, size: number, width: number, color = white, heading = false) => {
    ctx.fillStyle = color;
    let fitted = size;
    do { ctx.font = `${heading ? 'italic ' : ''}700 ${fitted}px ${heading ? 'Oswald' : '"DM Sans"'}`; if (ctx.measureText(value).width <= width || fitted <= 20) break; fitted--; } while (true);
    while (ctx.measureText(value).width > width && value.length > 1) value = value.slice(0, -2) + '\u2026';
    ctx.fillText(value, x, y);
  };
  const plate = (x: number, y: number, width: number, height: number, color: string, slant = 30) => {
    const fill = ctx.createLinearGradient(x, y, x, y + height);
    fill.addColorStop(0, '#101925e8'); fill.addColorStop(.45, '#02050aec'); fill.addColorStop(1, '#09111de8');
    ctx.fillStyle = fill; ctx.strokeStyle = color; ctx.lineWidth = 3;
    ctx.shadowColor = color; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.moveTo(x + slant, y); ctx.lineTo(x + width, y); ctx.lineTo(x + width - slant, y + height); ctx.lineTo(x, y + height); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0;
  };
  ctx.font = 'italic 700 154px "DM Sans"';
  const brandX = (1080 - ctx.measureText('GamewAIre').width) / 2;
  let brandCursor = brandX;
  for (const [part, color] of [['Gamew', white], ['AI', red], ['re', white]]) {
    ctx.fillStyle = color; ctx.fillText(part, brandCursor, 158); brandCursor += ctx.measureText(part).width;
  }
  ctx.fillStyle = red; ctx.fillRect(0, 111, Math.max(0, brandX - 18), 4); ctx.fillRect(brandCursor + 18, 111, Math.max(0, 1080 - brandCursor - 18), 4);
  text('N B A   S I M U L A T I O N', 290, 205, 36, 600, white, true);
  text('VERIFIED FINAL', 414, 318, 26, 260, muted, true);
  plate(425, 410, 230, 88, '#acb9c9', 18);
  text('FINAL', 471, 471, 50, 165, white, true);
  teams.forEach((team, index) => {
    const x = index ? 554 : 24, color = index ? red : blue, scoreX = index ? 655 : 25;
    text(`${teamMarkAbbr(team.abbr)} / ${team.name}`, scoreX + 25, 351, 28, 355, white, true);
    plate(scoreX, 372, 400, 204, color, 38);
    text(String(team.finalScore ?? Math.round(team.score.mean)), scoreX + 70, 546, 176, 310, white, true);
    text(`SIM ${Math.round(team.score.mean)}`, scoreX + 65, 614, 27, 335, muted, true);
    ctx.fillStyle = '#010710ed'; ctx.fillRect(x, 700, 502, 560);
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.strokeRect(x, 700, 502, 560);
    const heading = ctx.createLinearGradient(x, 700, x + 502, 752);
    heading.addColorStop(0, index ? '#8a0027' : '#004399'); heading.addColorStop(.5, index ? '#c90030' : '#0069e5'); heading.addColorStop(1, '#07101e');
    ctx.fillStyle = heading; ctx.fillRect(x, 700, 502, 52);
    text(`TOP ${team.players.length} - ${team.abbr}`, x + 120, 738, 33, 370, white, true);
    team.players.forEach((player, rank) => {
      const y = 786 + rank * 94;
      if (rank) { ctx.strokeStyle = '#60738c70'; ctx.beginPath(); ctx.moveTo(x + 12, y - 28); ctx.lineTo(x + 490, y - 28); ctx.stroke(); }
      text(String(rank + 1), x + 16, y, 32, 35, color, true);
      text(player.name, x + 56, y, 29, 428, white, true);
      const stats = player.stats, n = (value: number | undefined) => value === undefined ? 'N/A' : String(Math.round(value));
      const simulated = `${n(stats.points.mean)} PTS / ${n(stats.rebounds.mean)} REB / ${n(stats.assists.mean)} AST / ${n(stats.threePointers?.mean)} 3PM`;
      text(`SIM ${simulated}`, x + 56, y + 27, 23, 428, muted, true);
      const actual = player.actual;
      text(actual ? `FINAL ${actual.points} PTS / ${actual.rebounds} REB / ${actual.assists} AST / ${n(actual.threePointers)} 3PM` : 'FINAL / Player line unavailable', x + 56, y + 51, 23, 428, white, true);
      text(`PRA ${n(stats.pra.mean)} SIM / ${actual ? actual.points + actual.rebounds + actual.assists : 'N/A'} FINAL`, x + 56, y + 74, 21, 428, muted, true);
    });
    if (!team.players.length) text('No supported player projections', x + 20, 797, 26, 460, muted);
  });
  const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(forecast.kickoff));
  ctx.fillStyle = red; ctx.fillRect(0, 1294, 118, 3); ctx.fillRect(962, 1294, 118, 3);
  text('G A M E W A I R E   N B A   S I M U L A T I O N', 150, 1304, 24, 800, white, true);
  text(`${date} / Ranked by saved projected PRA / Conditional on playing / N/A = unavailable`, 60, 1336, 21, 960, muted, true);
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('NBA matchup graphic could not be created.')), 'image/png'));
}
