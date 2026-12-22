import { loadGamewireGraphicAssets } from './gamewaireResultsGraphic';

export type BetGraphicRow = {
  label: string; name: string; selection: string; odds?: string;
  result?: 'pending' | 'hit' | 'miss'; photo?: HTMLImageElement | null;
  detail?: string; note?: string;
};
export const betGraphicHeight = (count: number) => 440 + count * 150;

export async function renderBetTemplate({ title, subtitle, rows, summary, note }: {
  title: string; subtitle: string; rows: BetGraphicRow[]; summary: string; note: string;
}): Promise<Blob[]> {
  const [image, logo] = await Promise.all([new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The betting template could not load.'));
    image.src = `${import.meta.env.BASE_URL}bet-builder-template.png`;
  }), loadGamewireGraphicAssets(), loadNameFont()]);
  const stadium = rows.length % 4 ? await stadiumImage() : null;
  const pages: Blob[] = [];
  for (let offset = 0; offset < rows.length; offset += 4) {
    const canvas = document.createElement('canvas');
    canvas.width = 768; canvas.height = 960;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Your browser could not render the betting template.');
    const pageRows = rows.slice(offset, offset + 4);
    const originalCenters = [265, 406, 548, 690];
    const centersByLegCount: Record<number, number[]> = { 1: [480], 2: [370, 590], 3: [320, 470, 620], 4: originalCenters };
    const centers = centersByLegCount[pageRows.length] ?? pageRows.map((_, index) =>
      Math.round(200 + 560 * (index + 0.5) / pageRows.length));
    ctx.drawImage(image, 0, 0);
    ctx.fillStyle = '#040b18';
    ctx.fillRect(30, 10, 151, 105);
    const logoScale = Math.min(141 / logo.naturalWidth, 97 / logo.naturalHeight);
    const logoWidth = logo.naturalWidth * logoScale, logoHeight = logo.naturalHeight * logoScale;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(logo, 105.5 - logoWidth / 2, 62.5 - logoHeight / 2, logoWidth, logoHeight);
    if (pageRows.length < 4 && stadium) {
      const scale = Math.max(768 / stadium.naturalWidth, 560 / stadium.naturalHeight);
      const w = 768 / scale, h = 560 / scale;
      ctx.save();
      ctx.filter = 'brightness(1.65) saturate(1.5)';
      ctx.drawImage(stadium, (stadium.naturalWidth - w) / 2, (stadium.naturalHeight - h) / 2, w, h, 0, 200, 768, 560);
      ctx.restore();
      // Reflect the unfiltered edge pixels so the floodlights meet at full brightness.
      const feather = 34;
      ctx.save();
      for (let offset = 0; offset < feather; offset++) {
        const t = offset / (feather - 1);
        ctx.globalAlpha = 1 - t * t * (3 - 2 * t);
        ctx.drawImage(image, 0, 199 - offset, 768, 1, 0, 200 + offset, 768, 1);
      }
      ctx.restore();
      centers.forEach((center, index) => {
        const [left, right, slant] = [[102, 681, 38], [85, 694, 36], [77, 694, 37]][index];
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(left + slant, center - 59);
        ctx.lineTo(right, center - 59);
        ctx.lineTo(right - slant, center + 59);
        ctx.lineTo(left, center + 59);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(image, 0, originalCenters[index] - 60, 768, 120, 0, center - 60, 768, 120);
        ctx.restore();
      });
    }
    const text = (value: string, x: number, y: number, size: number, width: number, color = '#f2f6fc') => {
      ctx.font = `italic 700 ${size}px "DM Sans"`;
      ctx.fillStyle = color;
      ctx.textBaseline = 'middle';
      ctx.fillText(value, x, y, width);
    };
    ctx.textAlign = 'left';
    text('Gamewire', 224, 66, 42, 220);
    ctx.textAlign = 'center';
    text(title.toUpperCase(), 602, 70, 38, 210);
    text([subtitle || [...new Set(rows.map(row => row.label))].join(' / '), rows.length > 4 ? `${offset / 4 + 1} / ${Math.ceil(rows.length / 4)}` : ''].filter(Boolean).join(' · '), 384, 166, 29, 600);
    pageRows.forEach((row, index) => {
      const y = centers[index];
      text(row.label.toUpperCase(), 204, y, 34, 108);
      ctx.textAlign = 'left';
      let x = 294;
      if (row.photo) {
        const scale = Math.min(52 / row.photo.naturalWidth, 70 / row.photo.naturalHeight);
        ctx.drawImage(row.photo, x, y - 35, row.photo.naturalWidth * scale, row.photo.naturalHeight * scale);
        x += 62;
      }
      const lines = [row.name, row.selection, [row.detail, row.odds].filter(Boolean).join(' · '),
        [row.note, row.result && row.result !== 'pending' ? row.result.toUpperCase() : ''].filter(Boolean).join(' · ')].filter((line): line is string => !!line);
      const spacing = lines.length > 2 ? 24 : 30;
      lines.forEach((line, i) => text(line, x, y + (i - (lines.length - 1) / 2) * spacing,
        i === 0 ? 32 : line === row.selection ? 26 : 20, 626 - x));
      ctx.textAlign = 'center';
    });
    if (summary.startsWith('COMBINED ODDS')) {
      const odds = summary.slice('COMBINED ODDS'.length).trim();
      ctx.textAlign = 'left';
      text('COMBINED ODDS', 108, 833, 36, 390);
      ctx.textAlign = 'right';
      text(odds, 678, 833, 50, 180, '#39bcff');
      ctx.textAlign = 'center';
    } else text(summary, 384, 833, 36, 610, '#39bcff');
    text(note, 384, 911, 15, 660);
    text('GAMEWIRE.US  /  NO GUARANTEED OUTCOMES', 384, 936, 13, 660);
    pages.push(await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
      if (blob) resolve(blob); else reject(new Error('Your browser could not export the PNG.'));
    }, 'image/png')));
  }
  return pages;
}

import { stadiumImage } from './betStadium';

async function loadNameFont() {
  const font = '600 35px "DM Sans"';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const faces = await Promise.race([
    document.fonts.load(font),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('The graphic name font timed out. Reconnect and retry.')), 15_000);
    }),
  ]).finally(() => clearTimeout(timer));
  if (!faces.length || !document.fonts.check(font)) throw new Error('The graphic name font could not load. Reconnect and retry.');
}

export async function renderBetGraphic({ title, subtitle, rows, summary, note, scale = 1, typography = 'balanced', footerLabel = 'EDITORIAL SELECTIONS' }: {
  title: string; subtitle: string; rows: BetGraphicRow[]; summary: string; note: string; scale?: number; typography?: 'balanced' | 'brand'; footerLabel?: string;
}): Promise<Blob> {
  const [logo, stadium] = await Promise.all([loadGamewireGraphicAssets(), stadiumImage(), loadNameFont()]);
  const height = betGraphicHeight(rows.length), width = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale; canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not create the graphic.');
  ctx.scale(scale, scale);
  const cyan = '#39bcff', white = '#f2f6fc', muted = '#b7c8db';
  const brandTypography = typography === 'brand';
  const text = (value: string, x: number, y: number, size: number, maxWidth: number, color: string | CanvasGradient = white, display = true, weight = display ? 700 : 400, italic = false, centered = false) => {
    const family = brandTypography || !display ? '"DM Sans"' : 'Oswald';
    const font = (size: number) => `${italic || brandTypography ? 'italic ' : ''}${brandTypography && !italic ? 600 : weight} ${size}px ${family}`;
    ctx.font = font(size);
    while (ctx.measureText(value).width > maxWidth && size > 16) {
      size--; ctx.font = font(size);
    }
    if (ctx.measureText(value).width > maxWidth) throw new Error('A graphic label is too long. Shorten it before exporting.');
    if (centered) {
      const bounds = ctx.measureText(value);
      x += ((bounds.actualBoundingBoxLeft ?? 0) - (bounds.actualBoundingBoxRight ?? 0)) / 2;
      y += ((bounds.actualBoundingBoxAscent ?? size * 0.75) - (bounds.actualBoundingBoxDescent ?? size * 0.2)) / 2;
    }
    if (brandTypography && color !== red && color !== '#6dff88' && color !== '#ff6573') {
      const metallic = ctx.createLinearGradient(0, y - size, 0, y + 3);
      metallic.addColorStop(0, '#ffffff'); metallic.addColorStop(0.45, '#eef3fa');
      metallic.addColorStop(0.58, '#c5d0df'); metallic.addColorStop(1, '#ffffff');
      ctx.fillStyle = metallic;
    } else ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  };
  const panel = (x: number, y: number, w: number, h: number, slant = 18, glow = false) => {
    ctx.beginPath(); ctx.moveTo(x + slant, y); ctx.lineTo(x + w, y);
    ctx.lineTo(x + w - slant, y + h); ctx.lineTo(x, y + h); ctx.closePath();
    ctx.fillStyle = 'rgba(0, 7, 16, 0.88)'; ctx.fill();
    ctx.strokeStyle = cyan; ctx.lineWidth = glow ? 2.5 : 1;
    ctx.shadowColor = '#009dff'; ctx.shadowBlur = glow ? 14 : 4;
    ctx.stroke(); ctx.shadowBlur = 0;
  };
  const line = (x: number, y: number, endX: number, endY: number, glow = false) => {
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(endX, endY);
    ctx.strokeStyle = cyan; ctx.lineWidth = 2;
    ctx.shadowColor = '#00aaff'; ctx.shadowBlur = glow ? 12 : 0; ctx.stroke(); ctx.shadowBlur = 0;
  };
  const shine = (x: number, y: number, span: number) => {
    ctx.save();
    const glow = ctx.createLinearGradient(x - span / 2, y, x + span / 2, y);
    glow.addColorStop(0, 'rgba(25, 166, 255, 0)');
    glow.addColorStop(0.35, '#29b8ff'); glow.addColorStop(0.5, '#ffffff');
    glow.addColorStop(0.65, '#29b8ff'); glow.addColorStop(1, 'rgba(25, 166, 255, 0)');
    ctx.strokeStyle = glow; ctx.lineWidth = 3;
    ctx.shadowColor = '#19aaff'; ctx.shadowBlur = 18;
    ctx.beginPath(); ctx.moveTo(x - span / 2, y); ctx.lineTo(x + span / 2, y); ctx.stroke();
    ctx.translate(x, y); ctx.scale(1, 0.16);
    const bloom = ctx.createRadialGradient(0, 0, 0, 0, 0, span / 2);
    bloom.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    bloom.addColorStop(0.12, 'rgba(160, 224, 255, 0.8)');
    bloom.addColorStop(0.4, 'rgba(20, 153, 255, 0.3)');
    bloom.addColorStop(1, 'rgba(0, 100, 255, 0)');
    ctx.shadowBlur = 0; ctx.fillStyle = bloom;
    ctx.fillRect(-span / 2, -span / 2, span, span);
    ctx.restore();
  };
  const silver = ctx.createLinearGradient(0, 48, 0, 108);
  silver.addColorStop(0, '#ffffff'); silver.addColorStop(0.42, '#edf6ff');
  silver.addColorStop(0.55, '#a3b8ce'); silver.addColorStop(1, '#ffffff');
  const red = ctx.createLinearGradient(0, 48, 0, 108);
  red.addColorStop(0, '#ff7980'); red.addColorStop(0.45, '#ff3542'); red.addColorStop(1, '#9e0c18');
  ctx.drawImage(stadium, 0, 0, width, height);
  ctx.fillStyle = 'rgba(0, 5, 14, 0.20)'; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(0, 5, 12, 0.86)'; ctx.fillRect(0, 0, width, 154);
  ctx.drawImage(logo, 10, 0, 230, 230 * logo.naturalHeight / logo.naturalWidth);
  line(240, 33, 240, 123);
  text('GAME', 270, 91, 52, 170, silver, false, 700, true);
  const brandSplit = 270 + ctx.measureText('GAME').width;
  text('WIRE', brandSplit, 91, 52, 160, red, false, 700, true);
  text('LIVE SCORES, FANTASY & MORE', 276, 119, 13, 310, muted, false);
  const banner = { x: 665, y: 40, width: 365, height: 88, slant: 32 };
  panel(banner.x, banner.y, banner.width, banner.height, banner.slant, true);
  ctx.textAlign = 'center';
  text(title.toUpperCase(), banner.x + banner.width / 2, banner.y + banner.height / 2,
    46, banner.width - banner.slant * 2 - 20, silver, false, 700, true, true);
  ctx.textAlign = 'left';
  shine(850, banner.y, 220); shine(850, banner.y + banner.height, 250);
  ctx.save(); ctx.strokeStyle = '#b7ecff'; ctx.lineWidth = 2;
  ctx.shadowColor = '#24baff'; ctx.shadowBlur = 16;
  ctx.beginPath(); ctx.moveTo(banner.x + banner.slant, banner.y);
  ctx.lineTo(banner.x, banner.y + banner.height); ctx.stroke(); ctx.restore();
  line(0, 154, width, 154, true);
  ctx.textAlign = 'center';
  text(subtitle || [...new Set(rows.map(row => row.label))].join(' / '), 540, 205, 24, 952, white, false, 400, false, true);
  ctx.textAlign = 'left';
  rows.forEach((row, index) => {
    const y = 250 + index * 150;
    const compact = typography === 'brand' && footerLabel === 'EDITORIAL SELECTIONS';
    panel(compact ? 240 : 52, y, compact ? 600 : 976, 150, compact ? 32 : 16);
    const divider = compact ? 424 : 220;
    if (row.label) {
      line(divider, y + 29, divider, y + 121);
      const labelParts = row.label.toUpperCase().split(/\s+/);
      ctx.textAlign = 'center';
      if (labelParts.length > 1) {
        const middle = Math.ceil(labelParts.length / 2);
        text(labelParts.slice(0, middle).join(' '), divider - 80, y + 58, 24, 110, white, true, 700, false, true);
        text(labelParts.slice(middle).join(' '), divider - 80, y + 92, 24, 110, white, true, 700, false, true);
      } else text(row.label.toUpperCase(), divider - 80, y + 75, 39, 110, white, true, 700, false, true);
      ctx.textAlign = 'left';
    }
    const hasOdds = !!row.odds;
    const oddsDivider = compact ? 718 : 874;
    if (hasOdds) {
      line(oddsDivider, y + 29, oddsDivider, y + 121);
      ctx.textAlign = 'right';
      text(row.odds!, compact ? 808 : 994, y + 85, 43, compact ? 78 : 102);
      ctx.textAlign = 'left';
    }
    let left = row.label ? divider + 32 : compact ? 280 : 84;
    let available = (hasOdds ? oddsDivider - 20 : compact ? 804 : 942) - left;
    if (row.photo) {
      const ratio = Math.min(78 / row.photo.naturalWidth, 100 / row.photo.naturalHeight);
      const w = row.photo.naturalWidth * ratio, h = row.photo.naturalHeight * ratio;
      ctx.drawImage(row.photo, left + (78 - w) / 2, y + (150 - h) / 2, w, h);
      left += 96; available -= 96;
    }
    const hasDetails = row.detail !== undefined || row.note !== undefined;
    if (row.name) text(row.name, left, y + (hasDetails ? 32 : 55), hasDetails ? 27 : 35, available, white, false, 600);
    if (row.detail) text(row.detail, left, y + 56, 16, available, muted, false);
    let selectionLines: string[] = [], selectionSize = row.name ? 30 : 35;
    for (; selectionSize >= 18; selectionSize--) {
      ctx.font = `${brandTypography ? 'italic 600' : '400'} ${selectionSize}px "DM Sans"`;
      const lines: string[] = [];
      let current = '';
      for (const word of row.selection.split(/\s+/)) {
        const next = current ? `${current} ${word}` : word;
        if (current && ctx.measureText(next).width > available) { lines.push(current); current = word; }
        else current = next;
      }
      if (current) lines.push(current);
      if (lines.length <= 2 && lines.every(value => ctx.measureText(value).width <= available)) { selectionLines = lines; break; }
    }
    if (!selectionLines.length) throw new Error('A selection is too long to fit. Shorten it before exporting.');
    const selectionY = hasDetails ? y + 85 : row.name ? y + 93 : y + (selectionLines.length === 1 ? 87 : 65);
    if (hasDetails) selectionSize = Math.min(selectionSize, 23);
    selectionLines.forEach((value, i) => text(value, left, selectionY + i * selectionSize * 1.15, selectionSize, available, white, false));
    if (row.note) text(row.note, left, y + 136, 14, available, muted, false);
    if (row.result && row.result !== 'pending') {
      text(row.result === 'hit' ? 'HIT' : 'MISS', left, y + 130, 16, available, row.result === 'hit' ? '#6dff88' : '#ff6573');
    }
  });
  const footer = 270 + rows.length * 150;
  panel(52, footer, 976, 83, 24, true);
  text(summary, 94, footer + 55, 34, 850, '#75ff8e');
  text(note, 64, height - 48, 16, 950, muted, false);
  text(`GAMEWIRE.US  /  ${footerLabel}  /  NO GUARANTEED OUTCOMES`, 64, height - 20, 13, 950, muted, false);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Your browser could not export the PNG. Retry.')), 'image/png'));
}
