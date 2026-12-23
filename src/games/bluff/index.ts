import type { GameDefinition } from '../types';
import {
  bluffHostView,
  bluffIsOver,
  bluffPhaseDeadline,
  bluffPlayerView,
  createBluff,
  reduceBluff,
  type BluffState,
} from './engine';

export * from './engine';
export * from './questions';

export const bluff: GameDefinition<BluffState> = {
  id: 'bluff',
  name: 'Bluff',
  description:
    'One player knows the real answer. Everyone else invents a convincing lie, all answers get shuffled together, and the table votes for the one they think is true. First to 5000 points wins.',
  minPlayers: 3,
  maxPlayers: 10,
  create: createBluff,
  reduce: reduceBluff,
  playerView: bluffPlayerView,
  hostView: bluffHostView,
  isOver: bluffIsOver,
  phaseDeadline: bluffPhaseDeadline,
};
