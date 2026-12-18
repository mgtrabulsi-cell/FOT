export const guestSimulationLimit = 'Guest simulation limit reached.';

export type GuestSimulationMatchup = { league: string; eventId: string; date: string };

export function promptSimulationRegistration(game: GuestSimulationMatchup, signUp = false) {
  window.dispatchEvent(new CustomEvent('gamewire-simulation-limit', { detail: { game, signUp } }));
}

export async function guestSimulationId(): Promise<string> {
  const key = 'gamewire-guest-simulation-id';
  const readOrCreate = () => {
    const saved = localStorage.getItem(key);
    if (saved) return saved;
    const created = crypto.randomUUID();
    localStorage.setItem(key, created);
    return created;
  };
  return navigator.locks ? navigator.locks.request(key, readOrCreate) : readOrCreate();
}