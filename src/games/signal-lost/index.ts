import type { GameDefinition } from '../types';
import {
  createSignalLost,
  signalIsOver,
  signalWinningPlayerIds,
  reduceSignalLost,
  signalHostView,
  signalPlayerView,
  type SignalLostState,
} from './engine';

export * from './engine';

export const signalLost: GameDefinition<SignalLostState> = {
  id: 'signal-lost',
  name: 'Signal Lost',
  description:
    'Hidden roles and three timed phases. Compromised agents cut off a crew member each night, a secret Medic can block it, and everyone argues their way through the day before voting to eject a suspect.',
  minPlayers: 5,
  maxPlayers: 10,
  create: createSignalLost,
  reduce: reduceSignalLost,
  playerView: signalPlayerView,
  hostView: signalHostView,
  isOver: signalIsOver,
  winningPlayerIds: signalWinningPlayerIds,
  phaseDeadline: (state) => (state.started && state.phase !== 'over' ? state.deadline : null),
};
