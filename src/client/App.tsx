import { HostApp } from './HostApp';
import { PlayerApp } from './PlayerApp';

/** `/play` (and anything under it) is the phone controller; everything else is the host display. */
export function App() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/play' || path.startsWith('/play/')) return <PlayerApp />;
  return <HostApp />;
}
