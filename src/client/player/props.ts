import type { SessionScoreboard } from '../../shared/protocol';

export interface PlayerScreenProps<TView> {
  view: TView;
  deadline: number | null;
  offset: number;
  action: (type: string, payload?: Record<string, unknown>) => void;
  notify: (message: string) => void;
  colors?: Record<string, string>;
  session?: SessionScoreboard | null;
}
