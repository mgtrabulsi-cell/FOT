import { loadGamewireGraphicAssets } from './gamewaireResultsGraphic';
import { teamMarkColor } from '../TeamAbbrMark';
import type { SimulationRecapSnapshot, RecapGrade } from './nflSimulationRecap';

export async function renderSimulationRecapGraphic(snapshot: SimulationRecapSnapshot,
  colors: { away?: string; home?: string } = {}): Promise<Blob> {
  if (!snapshot.rows.length || ![snapshot.home.score, snapshot.away.score].every(value => Number.isInteger(value) && value >= 0))
    throw new Error('Verified final scores and recap rows are required before exporting.');
  const [, stadium] = await Promise.all([loadGamewireGraphicAssets(), new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => { image.src = ''; reject(new Error('Recap stadium artwork timed out. Reconnect and retry.')); }, 15000);
    image.onload = () => { clearTimeout(timer); resolve(image); };
    image.onerror = () => { clearTimeout(timer); reject(new Error('Recap stadium artwork could not load. Reconnect and retry.')); };
    image.src = `${import.meta.env.BASE_URL}simulation-recap-stadium.png`;
  })]);
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not create the NFL sim recap.');
  const white = '#eff5fc', cyan = '#19aff4', muted = '#bdc8d8', red = '#ff173b';
  const wrap = (value: string, width: number, size: number, weight = 400) => {
    ctx.font = `${weight} ${size}px "DM Sans"`;
    const lines: string[] = [];
    for (const paragraph of value.split('\n')) {
      let line = '';
      for (let word of paragraph.split(/\s+/).filter(Boolean)) {
        if (line && ctx.measureText(`${line} ${word}`).width > width) { lines.push(line); line = ''; }
        while (ctx.measureText(word).width > width) {
          let length = word.length - 1;
          while (length > 1 && ctx.measureText(word.slice(0, length)).width > width) length--;
          lines.push(word.slice(0, length)); word = word.slice(length);
        }
        line = line ? `${line} ${word}` : word;
      }
      if (line) lines.push(line);
    }
    return lines;
  };
  const rows = snapshot.rows.map(row => {
    const title = wrap(row.title, 214, 20, 700), detail = wrap(row.detail, 384, 18);
    return { ...row, title, detail, height: Math.max(42, Math.max(title.length * 24, detail.length * 22) + 16) };
  });
  const tableHeight = Math.max(212, rows.reduce((sum, row) => sum + row.height, 0));
  const tableStart = 435, tableBottom = tableStart + tableHeight, analysisTop = tableBottom + 32;
  const analysis = snapshot.analysis.map(paragraph => wrap(paragraph, 680, 19));
  const analysisHeight = Math.max(174, 66 + analysis.reduce((sum, lines) => sum + lines.length * 24 + 14, 0));
  const height = Math.max(977, analysisTop + analysisHeight + 86);
  canvas.width = 1080; canvas.height = Math.ceil(height * 1080 / 768);
  ctx.scale(1080 / 768, 1080 / 768);
  ctx.drawImage(stadium, 0, 0, 768, height);
  const label = (value: string, x: number, y: number, size: number, width: number, color = white, display = false, italic = false) => {
    ctx.font = `${italic ? 'italic ' : ''}700 ${size}px ${display ? 'Oswald' : '"DM Sans"'}`;
    while (ctx.measureText(value).width > width && size > 16) {
      size--; ctx.font = `${italic ? 'italic ' : ''}700 ${size}px ${display ? 'Oswald' : '"DM Sans"'}`;
    }
    if (ctx.measureText(value).width > width) throw new Error('A recap heading is too long to fit. Shorten the saved label and retry.');
    ctx.fillStyle = color; ctx.fillText(value, x, y);
  };
  const center = (value: string, y: number, size: number, color = white, italic = false) => {
    ctx.save(); ctx.textAlign = 'center'; label(value, 384, y, size, 720, color, true, italic); ctx.restore();
  };
  const line = (x: number, y: number, end: number, color = cyan, width = 3) => {
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(end, y); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
  };
  const panel = (x: number, y: number, width: number, panelHeight: number, radius = 16, badge = false) => {
    const fill = ctx.createLinearGradient(x, y, x + width, y + panelHeight);
    fill.addColorStop(0, '#061b2f'); fill.addColorStop(.55, '#050e1a'); fill.addColorStop(1, badge ? '#05182b' : '#1a0d19');
    ctx.beginPath(); ctx.roundRect(x, y, width, panelHeight, radius); ctx.fillStyle = fill; ctx.fill();
    const border = ctx.createLinearGradient(x, y + panelHeight, x + width, y);
    border.addColorStop(0, '#29aaff'); border.addColorStop(.72, '#3f96db'); border.addColorStop(1, red);
    ctx.strokeStyle = badge ? '#098bff' : border; ctx.lineWidth = 2.5; ctx.stroke();
  };
  const section = (value: string, y: number) => {
    ctx.font = 'italic 700 31px Oswald';
    const width = Math.min(680, ctx.measureText(value).width + 44);
    panel(384 - width / 2, y - 21, width, 43, 13, true);
    center(value, y + 11, 31, white, true);
  };
  line(28, 43, 258, '#008bff', 4); line(512, 43, 740, red, 4);
  ctx.font = '700 36px "DM Sans"';
  const parts = ['Gamew', 'AI', 're'], widths = parts.map(part => ctx.measureText(part).width);
  let brandX = (768 - widths.reduce((sum, width) => sum + width, 0)) / 2;
  for (const [index, part] of parts.entries()) {
    ctx.fillStyle = index === 1 ? red : white; ctx.fillText(part, brandX, 49); brandX += widths[index];
  }
  ctx.save(); ctx.textAlign = 'center'; ctx.letterSpacing = '5px';
  label('NFL SIM RESULTS', 384, 81, 22, 350); ctx.restore();
  line(24, 100, 744, '#154372', 1);
  panel(19, 116, 730, 46, 15);
  ctx.fillStyle = cyan;
  for (let index = 0; index < 3; index++) {
    const x = 43 + index * 12;
    ctx.beginPath(); ctx.moveTo(x, 126); ctx.lineTo(x + 9, 126); ctx.lineTo(x - 4, 153); ctx.lineTo(x - 13, 153); ctx.closePath(); ctx.fill();
  }
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long' }).format(new Date(snapshot.kickoff)).toUpperCase();
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(snapshot.kickoff)));
  label(`${day}${hour >= 17 ? ' NIGHT' : ''} FOOTBALL`, 107, 148, 21, 297, white, true);
  ctx.beginPath(); ctx.moveTo(416, 127); ctx.lineTo(416, 153); ctx.strokeStyle = '#58baff'; ctx.lineWidth = 2; ctx.stroke();
  label(`${snapshot.away.abbr} vs ${snapshot.home.abbr}`, 455, 149, 23, 270);
  panel(19, 177, 731, 198);
  ctx.beginPath(); ctx.moveTo(175, 200); ctx.lineTo(175, 308); ctx.strokeStyle = '#41637e'; ctx.lineWidth = 1; ctx.stroke();
  label('FINAL', 42, 270, 30, 130, cyan);
  const kickoffDate = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(new Date(snapshot.kickoff));
  label(kickoffDate.toUpperCase(), 42, 296, 17, 130, muted);
  [snapshot.away, snapshot.home].forEach((team, index) => {
    const y = 189 + index * 67, color = teamMarkColor(index ? colors.home : colors.away);
    const fill = ctx.createLinearGradient(234, y, 292, y + 56);
    fill.addColorStop(0, color); fill.addColorStop(1, '#07182d');
    ctx.beginPath(); ctx.roundRect(234, y, 58, 56, 13); ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
    ctx.save(); ctx.textAlign = 'center'; label(team.abbr, 263, y + 36, 24, 50); ctx.restore();
    label(team.name, 310, y + 26, 24, 348);
    label(`${team.abbr}${index ? '  |  HOME' : '  |  AWAY'}`, 310, y + 50, 17, 348, muted);
    ctx.save(); ctx.textAlign = 'right'; label(String(team.score), 730, y + 48, 44, 64, white, true); ctx.restore();
  });
  line(42, 330, 729, '#41637e', 1);
  label(snapshot.venue || 'NFL FINAL', 42, 359, 21, 495);
  ctx.save(); ctx.textAlign = 'right'; label('FINAL BOX SCORE', 729, 359, 19, 168, cyan); ctx.restore();
  panel(17, 415, 735, tableHeight + 20);
  section('SIMULATION HIGHLIGHTS', 412);
  const marker = (grade: RecapGrade, x: number, y: number) => {
    const color = grade === 'hit' ? '#00c958' : grade === 'miss' ? '#ff343c' : '#2cb9ff';
    ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 5; ctx.beginPath();
    if (grade === 'hit') { ctx.moveTo(x - 9, y); ctx.lineTo(x - 2, y + 7); ctx.lineTo(x + 10, y - 8); }
    else if (grade === 'miss') { ctx.moveTo(x - 8, y - 8); ctx.lineTo(x + 8, y + 8); ctx.moveTo(x + 8, y - 8); ctx.lineTo(x - 8, y + 8); }
    else if (grade === 'push') { ctx.moveTo(x - 8, y); ctx.lineTo(x + 8, y); }
    else { ctx.moveTo(x, y - 8); ctx.lineTo(x, y + 3); }
    ctx.stroke();
    if (grade === 'review') { ctx.beginPath(); ctx.arc(x, y + 9, 2, 0, Math.PI * 2); ctx.fillStyle = white; ctx.fill(); }
  };
  let y = tableStart;
  const padding = (tableHeight - rows.reduce((sum, row) => sum + row.height, 0)) / rows.length;
  for (const row of rows) {
    const rowHeight = row.height + padding;
    marker(row.grade, 61, y + rowHeight / 2);
    row.title.forEach((value, index) => label(value, 100, y + (rowHeight - row.title.length * 24) / 2 + 20 + index * 24, 20, 214));
    ctx.font = '400 18px "DM Sans"'; ctx.fillStyle = white;
    row.detail.forEach((value, index) => ctx.fillText(value, 348, y + (rowHeight - row.detail.length * 22) / 2 + 18 + index * 22));
    ctx.beginPath(); ctx.moveTo(326, y + 9); ctx.lineTo(326, y + rowHeight - 9); ctx.strokeStyle = cyan; ctx.lineWidth = 3; ctx.stroke();
    y += rowHeight;
    if (y < tableBottom - 1) line(36, y, 732, '#32617d', 1);
  }
  panel(17, analysisTop, 735, analysisHeight);
  section('GAMEWIRE ANALYSIS', analysisTop + 9);
  y = analysisTop + 61;
  ctx.font = '400 19px "DM Sans"'; ctx.fillStyle = white;
  for (const [index, paragraph] of analysis.entries()) {
    for (const value of paragraph) { ctx.fillText(value, 44, y); y += 24; }
    if (index < analysis.length - 1) line(43, y - 5, 729, '#41637e', 1);
    y += 14;
  }
  line(24, height - 50, 142, '#008bff', 4); line(659, height - 50, 744, red, 4);
  ctx.save(); ctx.letterSpacing = '2px';
  label('THE GAME. THE NUMBERS.', 164, height - 39, 25, 315, white, true, true);
  label('THE RECAP.', 494, height - 39, 25, 152, red, true, true); ctx.restore();
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob)
    : reject(new Error('Your browser could not export the NFL sim recap PNG. Retry.')), 'image/png'));
}
