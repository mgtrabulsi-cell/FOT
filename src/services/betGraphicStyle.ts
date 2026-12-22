import { loadGamewireGraphicAssets } from './gamewaireResultsGraphic';

export type BetGraphicRow = {
  label: string; name: string; selection: string; odds?: string;
  result?: 'pending' | 'hit' | 'miss'; photo?: HTMLImageElement | null;
  detail?: string; note?: string;
};
export const betGraphicHeight = (count: number) => 440 + count * 150;

export async function renderBetTemplate({ template, title, subtitle, rows, odds }: {
  template?: string; title: string; subtitle: string; rows: BetGraphicRow[]; odds?: string;
}): Promise<Blob[]> {
  const league = template ?? rows[0].label;
  const sport = league === 'NBA' || league === 'NHL' ? league : 'NFL';
  const straight = odds === undefined;
  const [image] = await Promise.all([new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The betting template could not load.'));
    image.src = `${import.meta.env.BASE_URL}parlay-${sport}.png`;
  }), loadNameFont()]);
  const layout = {
    NFL: { centers: [327, 485, 647], badge: 583, divider: 545, footer: 800 },
    NBA: { centers: [327, 486, 647], badge: 584, divider: 541, footer: 810 },
    NHL: { centers: [325, 487, 649], badge: 606, divider: 526, footer: 806 },
  }[sport];
  const pageSize = rows.length > 4 ? Math.ceil(rows.length / 2) : 4;
  const pages: Blob[] = [];
  for (let offset = 0; offset < rows.length; offset += pageSize) {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Your browser could not render the betting template.');
    const pageRows = rows.slice(offset, offset + pageSize);
    const count = pageRows.length;
    const nflPair = count === 2 && sport === 'NFL' && !straight;
    const centers = count === 3 ? layout.centers : count === 4 ? [310, 428, 546, 664] : nflPair ? [411, 615] : count === 2 ? [398, 574] : [458];
    const scaleX = canvas.width / 768, scaleY = canvas.height / 960;
    ctx.scale(scaleX, scaleY);
    ctx.imageSmoothingQuality = 'high';
    const strip = (start: number, end: number, top: number, bottom: number) => {
      const first = Math.round(top * scaleY), last = Math.round(bottom * scaleY);
      ctx.drawImage(image, 0, start * scaleY, canvas.width, (end - start) * scaleY,
        0, first / scaleY, 768, (last - first) / scaleY);
    };
    ctx.drawImage(image, 0, 0, 768, 960);
    if (count === 4) {
      strip(246, 406, 246, 369);
      strip(406, 553, 369, 477);
      strip(395, 406, 477, 487);
      strip(406, 566, 487, 605);
      strip(566, 728, 605, 728);
    } else if (nflPair) {
      strip(234, 257, 234, 309);
      strip(257, 397, 309, 513);
      strip(577, 717, 513, 717);
    } else if (count === 2) {
      strip(234, layout.centers[0] - 70, 234, 310);
      strip(layout.centers[0] - 70, layout.centers[0] + 70, 310, 486);
      strip(layout.centers[2] - 70, layout.centers[2] + 70, 486, 662);
      strip(layout.centers[2] + 70, 742, 662, 742);
    } else if (count === 1) {
      const top = centers[0] - 70, bottom = centers[count - 1] + 70;
      strip(0, 236, 0, 236);
      ctx.save();
      ctx.filter = 'blur(18px) brightness(55%)';
      strip(225, 255, 236, top);
      strip(865, 960, bottom, 735);
      ctx.restore();
      const shade = ctx.createLinearGradient(0, 236, 0, 735);
      shade.addColorStop(0, '#020d21'); shade.addColorStop(.55, '#020d2140'); shade.addColorStop(1, '#020d21');
      ctx.fillStyle = shade; ctx.fillRect(0, 236, 768, 499);
      centers.forEach((center, index) => {
        const source = layout.centers[index * 2];
        strip(source - 70, source + 70, center - 70, center + 70);
      });
      strip(735, 960, 735, 960);
    }
    const text = (value: string, x: number, y: number, size: number, width: number, color = '#fff') => {
      ctx.font = `italic 700 ${size}px "DM Sans"`;
      while (size > 17 && ctx.measureText(value).width > width) ctx.font = `italic 700 ${--size}px "DM Sans"`;
      ctx.fillStyle = color;
      ctx.textBaseline = 'middle';
      ctx.fillText(value, x, y, width);
    };
    ctx.textAlign = 'center';
    if (straight) {
      ctx.fillStyle = '#020d21';
      ctx.fillRect(layout.badge - 99, 53, 198, 45);
      text('BEST BETS', layout.badge, 76, 38, 190);
      const mask = ctx.createLinearGradient(103, 0, 665, 0);
      mask.addColorStop(0, 'transparent'); mask.addColorStop(.06, '#020d21');
      mask.addColorStop(.97, '#020d21'); mask.addColorStop(1, 'transparent');
      ctx.fillStyle = mask; ctx.fillRect(103, 134, 562, 104);
      text(title.trim().toUpperCase() === 'BEST BETS' ? `${sport} Best Bets` : title, 384, 185, 88, 530);
      const graded = rows.filter(row => row.result === 'hit' || row.result === 'miss');
      ctx.fillStyle = '#020d21'; ctx.fillRect(72, layout.footer - 31, layout.divider - 86, 63);
      text(graded.length ? 'STRAIGHTS HIT' : 'BEST BETS', (layout.divider + 65) / 2, layout.footer, 52, layout.divider - 106);
      text(graded.length ? `${graded.filter(row => row.result === 'hit').length} / ${graded.length}` : String(rows.length),
        (layout.divider + 699) / 2, layout.footer, 48, 134, '#39bcff');
    } else text(odds || '—', (layout.divider + 699) / 2, layout.footer, 48, 134, '#39bcff');
    const caption = [!straight && title !== 'PARLAY' ? title : '', subtitle, rows.length > pageSize ? `${pages.length + 1} / 2` : ''].filter(Boolean).join(' · ');
    if (caption) text(caption, 384, 245, 18, 550);
    pageRows.forEach((row, index) => {
      const y = centers[index];
      if (row.photo) {
        const scale = Math.min(150 / row.photo.naturalWidth, 76 / row.photo.naturalHeight);
        const width = row.photo.naturalWidth * scale, height = row.photo.naturalHeight * scale;
        ctx.drawImage(row.photo, 163 - width / 2, y - height / 2, width, height);
      } else text(row.label.toUpperCase(), 163, y - (row.odds ? 15 : 0), 38, 150);
      if (row.odds) text(row.odds, 163, y + 20, 27, 146, '#39bcff');
      ctx.textAlign = 'left';
      const settled = row.result === 'hit' || row.result === 'miss';
      const lines = [row.selection];
      ctx.font = 'italic 700 24px "DM Sans"';
      if (ctx.measureText(row.selection).width > 380) {
        const split = row.selection.indexOf(' ', Math.floor(row.selection.length / 2) - 3);
        if (split > 0) lines.splice(0, 1, row.selection.slice(0, split), row.selection.slice(split + 1));
      }
      const total = Number(!!row.name) + lines.length;
      const gap = count === 4 ? (total === 3 ? 23 : 30) : total === 3 ? 26 : 36;
      const start = y - (total - 1) * gap / 2;
      const width = settled ? 315 : 380;
      if (row.name) text(row.name, 283, start, total === 3 ? 26 : count === 4 ? 30 : 34, width);
      lines.forEach((line, lineIndex) => text(line, 283, start + (lineIndex + Number(!!row.name)) * gap,
        total === 3 ? 22 : total === 2 ? 29 : 36, width));
      ctx.textAlign = 'center';
      if (settled) text(row.result!.toUpperCase(), 636, y, 20, 54, row.result === 'hit' ? '#58e39d' : '#ff8f98');
    });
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
