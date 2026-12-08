export function stadiumImage(): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const timer = setTimeout(() => { image.src = ''; reject(new Error('The stadium background timed out. Reconnect and retry.')); }, 15_000);
    image.onload = () => { clearTimeout(timer); resolve(image); };
    image.onerror = () => { clearTimeout(timer); reject(new Error('The stadium background could not load. Reconnect and retry.')); };
    image.src = `${import.meta.env.BASE_URL}bet-stadium-night.png`;
  });
}
