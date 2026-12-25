import { t, type LocaleCode, type MessageKey } from '../i18n';
import type { GameDefinition, GameSummary } from './types';
import { bluff } from './bluff';
import { signalLost } from './signal-lost';

/**
 * The registry. The server and lobby only ever import from this file, never a
 * specific game. Adding a game = one folder + one line here.
 */
export const games: GameDefinition<any>[] = [signalLost, bluff];

export function getGame(id: string): GameDefinition<any> | undefined {
  return games.find((game) => game.id === id);
}

export function gameSummaries(locale: LocaleCode = 'en'): GameSummary[] {
  return games.map((g) => ({
    id: g.id,
    name: t(locale, `game.${g.id}.name` as MessageKey),
    description: t(locale, `game.${g.id}.description` as MessageKey),
    minPlayers: g.minPlayers,
    maxPlayers: g.maxPlayers,
  }));
}

export type { GameSummary };
