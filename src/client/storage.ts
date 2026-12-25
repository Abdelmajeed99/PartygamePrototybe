const SEAT_PREFIX = 'party-platform:seat:';
const LAST_CODE_KEY = 'party-platform:last-code';
const LAST_NAME_KEY = 'party-platform:last-name';
const MUTED_KEY = 'party-platform:muted';

export interface SavedSeat {
  token: string;
  name: string;
  playerId: string;
}

/** localStorage is best-effort: private browsing or disabled storage must not crash the game. */
function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function loadSeat(code: string): SavedSeat | null {
  const raw = safeGet(SEAT_PREFIX + code.toUpperCase());
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedSeat>;
    if (typeof parsed.token === 'string' && typeof parsed.playerId === 'string' && parsed.token.length > 0) {
      return {
        token: parsed.token,
        playerId: parsed.playerId,
        name: typeof parsed.name === 'string' ? parsed.name : '',
      };
    }
  } catch {
    // corrupted entry: treat as absent
  }
  return null;
}

export function saveSeat(code: string, seat: SavedSeat): void {
  safeSet(SEAT_PREFIX + code.toUpperCase(), JSON.stringify(seat));
}

export function clearSeat(code: string): void {
  safeRemove(SEAT_PREFIX + code.toUpperCase());
}

export function loadLastName(): string {
  return safeGet(LAST_NAME_KEY) ?? '';
}

export function saveLastName(name: string): void {
  safeSet(LAST_NAME_KEY, name);
}

export function loadLastCode(): string {
  return safeGet(LAST_CODE_KEY) ?? '';
}

export function saveLastCode(code: string): void {
  safeSet(LAST_CODE_KEY, code);
}

/** Sound is on by default; only an explicit stored preference turns it off. */
export function loadMuted(): boolean {
  return safeGet(MUTED_KEY) === '1';
}

export function saveMuted(muted: boolean): void {
  safeSet(MUTED_KEY, muted ? '1' : '0');
}
