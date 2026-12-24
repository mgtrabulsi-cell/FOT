type PreviewTeam = { name: string; abbr: string; score: number };

export async function simulationPreview(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, image: HTMLImageElement,
  league: 'nba' | 'nfl', kickoff: string, teams: PreviewTeam[], loadImage: (url: string) => Promise<HTMLImageElement>) {
  const nba = league === 'nba';
  const logos = await Promise.all(teams.map(team => {
    const code = team.abbr.trim().toLowerCase();
    if (!/^[a-z0-9]{2,4}$/.test(code)) return null;
    return loadImage(`https://a.espncdn.com/i/teamlogos/${league}/500/${code}.png`).catch(() => null);
  }));
  ctx.scale(canvas.width / 1122, canvas.height / 1402);
  ctx.drawImage(image, 0, 0, 1122, 1402);
  ctx.textBaseline = 'middle';
  const text = (value: string, x: number, y: number, size: number, width: number,
    color = '#ffffff', align: CanvasTextAlign = 'center', display = true) => {
    ctx.textAlign = align;
    ctx.fillStyle = color;
    do {
      ctx.font = display ? `italic 700 ${size}px Oswald` : `700 ${size}px "DM Sans"`;
      if (ctx.measureText(value).width <= width) break;
    } while (--size >= 20);
    ctx.fillText(value, x, y, width);
  };
  teams.forEach((team, index) => {
    const center = index ? 939 : 183;
    const logo = logos[index];
    const top = nba ? 249 : 213;
    if (logo) {
      ctx.save();
      ctx.shadowColor = '#ffffff99'; ctx.shadowBlur = 6;
      ctx.drawImage(logo, center - 57, top, 114, 114);
      ctx.restore();
    }
    text(team.name, center, top + (logo ? 133 : 80), logo ? 26 : 34, 220, '#e1eaff', 'center', false);
    text(String(team.score), index ? 692 : 430, nba ? 346 : 310, nba ? 83 : 88, 150);
  });
  const date = new Date(kickoff);
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', ...options,
  }).format(date).toUpperCase();
  const footer = nba ? 1176 : 1243;
  text(format({ weekday: 'long', month: 'long', day: 'numeric' }), nba ? 411 : 382, footer, 38, nba ? 515 : 477);
  text(`${format({ hour: 'numeric', minute: '2-digit' })} ET`, nba ? 884 : 866, footer, 40, 330);
  return text;
}