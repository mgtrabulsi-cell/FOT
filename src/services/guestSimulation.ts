export const guestSimulationLimit = 'Guest simulation limit reached.';
const guestSimulationKey = 'gamewire-guest-simulation-id';

export function savedGuestSimulationId() {
  return typeof localStorage === 'undefined' ? null : localStorage.getItem(guestSimulationKey);
}

export type GuestSimulationMatchup = { league: string; eventId: string; date: string };

const guestClaimDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
const guestClaimScope = () => `${savedGuestSimulationId()}:${guestClaimDay.format(new Date())}:`;

export function readGuestSimulationClaim(league: string) {
  if (typeof localStorage === 'undefined') return null;
  const saved = localStorage.getItem(`gamewire-guest-preview-${league}`);
  const scope = guestClaimScope();
  return saved?.startsWith(scope) ? saved.slice(scope.length) : null;
}

export function rememberGuestSimulationClaim(game: GuestSimulationMatchup) {
  localStorage.setItem(`gamewire-guest-preview-${game.league}`, `${guestClaimScope()}${game.eventId}`);
}

export function promptSimulationRegistration(game: GuestSimulationMatchup, signUp = false) {
  window.dispatchEvent(new CustomEvent('gamewire-simulation-limit', { detail: { game, signUp } }));
}

export async function guestSimulationId(): Promise<string> {
  const readOrCreate = () => {
    const saved = savedGuestSimulationId();
    if (saved) return saved;
    const created = crypto.randomUUID();
    localStorage.setItem(guestSimulationKey, created);
    return created;
  };
  return navigator.locks ? navigator.locks.request(guestSimulationKey, readOrCreate) : readOrCreate();
}