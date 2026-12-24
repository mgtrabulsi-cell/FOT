type PreviewTeam = { name: string; abbr: string; score: number };

export function simulationPreview(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, image: HTMLImageElement,
  league: 'nba' | 'nfl', kickoff: string, teams: PreviewTeam[]) {
  const nba = league === 'nba';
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
    text(team.abbr, center, nba ? 300 : 264, 61, 226);
    text(team.name, center, nba ? 370 : 333, 27, 220, '#e1eaff', 'center', false);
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