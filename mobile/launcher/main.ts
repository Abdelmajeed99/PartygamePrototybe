/**
 * Capacitor launcher page for the Android host app.
 *
 * Shown by the Capacitor WebView from the local bundle. Tapping "Host a game":
 *   1. calls the native HostRuntime plugin (permissions, LAN/hotspot IP lookup,
 *      starts the foreground service with notification + wake locks),
 *   2. tells the embedded Node.js runtime to start the unchanged party server
 *      on port 3000 with that LAN IP,
 *   3. waits until the server reports it is listening, then points the WebView
 *      at http://127.0.0.1:3000 (the normal host screen, served by the server).
 */
import { registerPlugin } from '@capacitor/core';
import { Nodejs } from '@capawesome/capacitor-nodejs';

interface HostInfo {
  lanIp: string;
  interfaceName: string;
  isHotspot: boolean;
  port: number;
  notificationAllowed: boolean;
}

interface HostingState {
  hosting: boolean;
  lanIp: string | null;
  port: number;
}

interface HostRuntimePlugin {
  startHosting(): Promise<HostInfo>;
  stopHosting(): Promise<void>;
  getHostingState(): Promise<HostingState>;
  openAppSettings(): Promise<void>;
}

interface ServerStatus {
  status: 'listening' | 'stopped' | 'error';
  port?: number;
  lanIp?: string;
  lanUrl?: string;
  message?: string;
  code?: string;
  reused?: boolean;
}

interface NodeMessageEvent {
  eventName: string;
  args: unknown[];
}

const HostRuntime = registerPlugin<HostRuntimePlugin>('HostRuntime');
const HOST_UI_URL = 'http://127.0.0.1:3000/';

const hostButton = document.getElementById('host-button') as HTMLButtonElement;
const hostButtonLabel = document.getElementById('host-button-label') as HTMLSpanElement;
const statusRow = document.getElementById('status-row') as HTMLDivElement;
const statusText = document.getElementById('status-text') as HTMLSpanElement;
const spinner = document.getElementById('spinner') as HTMLSpanElement;
const errorBox = document.getElementById('error-box') as HTMLDivElement;
const errorText = document.getElementById('error-text') as HTMLParagraphElement;
const settingsButton = document.getElementById('settings-button') as HTMLButtonElement;
const retryButton = document.getElementById('retry-button') as HTMLButtonElement;

let statusWaiters: Array<(status: ServerStatus) => void> = [];
let listenerAttached = false;
let busy = false;
let leaving = false;

function attachNodeListener(): void {
  if (listenerAttached) return;
  listenerAttached = true;
  void Nodejs.addListener('message', (event: NodeMessageEvent) => {
    if (!event || event.eventName !== 'party:status') return;
    const status = event.args && (event.args[0] as ServerStatus | undefined);
    if (!status || typeof status !== 'object') return;
    const waiters = statusWaiters;
    statusWaiters = [];
    for (const waiter of waiters) waiter(status);
  });
}

function waitForStatus(predicate: (status: ServerStatus) => boolean, timeoutMs: number): Promise<ServerStatus> {
  return new Promise<ServerStatus>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      statusWaiters = statusWaiters.filter((waiter) => waiter !== onStatus);
    };
    const onStatus = (status: ServerStatus) => {
      if (settled) return;
      if (predicate(status)) {
        settled = true;
        cleanup();
        resolve(status);
      } else {
        // Not the status we are waiting for yet; keep listening.
        statusWaiters.push(onStatus);
      }
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new HostError('TIMEOUT', 'The server did not answer in time. Try again.'));
    }, timeoutMs);
    statusWaiters.push(onStatus);
  });
}

async function waitForNodeReady(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const { ready } = await Nodejs.isReady();
      if (ready) return true;
    } catch {
      // Runtime still booting.
    }
    await sleep(200);
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class HostError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function asHostError(error: unknown): HostError {
  if (error instanceof HostError) return error;
  const record = (error && typeof error === 'object' ? error : {}) as { code?: unknown; message?: unknown };
  const code = typeof record.code === 'string' ? record.code : 'UNKNOWN';
  const message = typeof record.message === 'string' && record.message ? record.message : 'Something went wrong while starting the host.';
  return new HostError(code, message);
}

function showError(error: HostError): void {
  errorBox.hidden = false;
  errorText.textContent = friendlyMessage(error);
  settingsButton.hidden = !(error.code === 'LOCAL_NETWORK_DENIED' || error.code === 'PERMISSION_DENIED');
  statusRow.classList.remove('is-ready');
  statusRow.classList.add('is-error');
  spinner.hidden = true;
}

function friendlyMessage(error: HostError): string {
  switch (error.code) {
    case 'LOCAL_NETWORK_DENIED':
      return 'Local network permission is needed so phones on your Wi-Fi or hotspot can reach this host. Allow “Nearby devices” / local network access in Settings, then tap Try again.';
    case 'NO_LAN_ADDRESS':
      return 'No Wi-Fi or hotspot address found. Connect this phone to Wi-Fi, or turn on the phone’s mobile hotspot, then tap Try again.';
    case 'NO_LAN_IP':
      return 'The host address was not usable. Reconnect to Wi-Fi or restart your hotspot, then tap Try again.';
    case 'START_FAILED':
      return `The game server could not start${error.message ? `: ${error.message}` : '.'}`;
    case 'TIMEOUT':
      return 'The embedded game server did not answer in time. Tap Try again; if it keeps happening, close the app and reopen it.';
    case 'NODE_NOT_READY':
      return 'The embedded game server did not start. Close the app from the recent apps screen, reopen it and tap Host a game again.';
    default:
      return error.message || 'Something went wrong while starting the host.';
  }
}

function hideError(): void {
  errorBox.hidden = true;
  errorText.textContent = '';
  settingsButton.hidden = true;
}

function setStatus(text: string, options: { busy: boolean; ready?: boolean }): void {
  statusText.textContent = text;
  spinner.hidden = !options.busy;
  statusRow.classList.remove('is-ready', 'is-error');
  if (options.ready) statusRow.classList.add('is-ready');
}

function setBusy(value: boolean): void {
  busy = value;
  hostButton.disabled = value || leaving;
  hostButtonLabel.textContent = value ? 'Starting…' : 'Host a game';
  hostButton.setAttribute('aria-busy', value ? 'true' : 'false');
}

async function cleanupAfterFailure(): Promise<void> {
  try {
    const { ready } = await Nodejs.isReady();
    if (ready) await Nodejs.send({ eventName: 'party:stop', args: [] });
  } catch {
    // Runtime may not be ready yet or already stopped.
  }
  try {
    await HostRuntime.stopHosting();
  } catch {
    // Service may not have been started.
  }
}

async function beginHosting(): Promise<void> {
  if (busy || leaving) return;
  setBusy(true);
  hideError();
  try {
    attachNodeListener();
    setStatus('Checking Wi-Fi / hotspot address…', { busy: true });

    // Native side: runtime permissions, LAN/hotspot address, foreground service.
    const info = await HostRuntime.startHosting();
    const where = info.isHotspot ? 'hotspot' : 'Wi-Fi';
    setStatus(`Host address ${info.lanIp} (${where}). Starting the game server…`, { busy: true });

    const nodeReady = await waitForNodeReady(45_000);
    if (!nodeReady) {
      throw new HostError('NODE_NOT_READY', 'The embedded Node.js runtime did not become ready.');
    }

    const statusPromise = waitForStatus(
      (status) => status.status === 'listening' || status.status === 'error',
      25_000,
    );
    await Nodejs.send({
      eventName: 'party:start',
      args: [{ lanIp: info.lanIp, port: info.port }],
    });
    const status = await statusPromise;
    if (status.status === 'error') {
      throw new HostError(status.code || 'START_FAILED', status.message || 'The game server failed to start.');
    }

    leaving = true;
    hostButton.disabled = true;
    const lanUrl = status.lanUrl || `http://${info.lanIp}:${info.port}`;
    setStatus(`Listening at ${lanUrl}. Opening the host screen…`, { busy: true, ready: true });
    window.location.replace(HOST_UI_URL);
  } catch (error) {
    await cleanupAfterFailure();
    const hostError = asHostError(error);
    showError(hostError);
    setBusy(false);
    setStatus('Not hosting yet.', { busy: false });
  }
}

hostButton.addEventListener('click', () => {
  void beginHosting();
});

retryButton.addEventListener('click', () => {
  void beginHosting();
});

settingsButton.addEventListener('click', () => {
  try {
    void HostRuntime.openAppSettings();
  } catch {
    // ignore
  }
});

// On page load, detect whether this process is already hosting (for example the
// Activity was recreated or reopened from Recents while the service kept
// running). If so, re-attach to the running server and go straight back to the
// host screen instead of starting a second instance.
async function init(): Promise<void> {
  setBusy(true);
  hideError();
  setStatus('Checking the embedded server…', { busy: true });
  try {
    attachNodeListener();
    const state = await HostRuntime.getHostingState();
    if (state.hosting) {
      setBusy(false);
      await beginHosting();
      return;
    }
  } catch {
    // Fall through to the idle launcher state.
  }
  if (leaving) return;
  setBusy(false);
  setStatus('Ready. Tap Host a game to start.', { busy: false, ready: true });
}

void init();
