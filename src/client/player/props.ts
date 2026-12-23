export interface PlayerScreenProps<TView> {
  view: TView;
  deadline: number | null;
  offset: number;
  action: (type: string, payload?: Record<string, unknown>) => void;
  notify: (message: string) => void;
}
