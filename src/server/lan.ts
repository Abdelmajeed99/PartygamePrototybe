import os from 'node:os';

/** Picks the most likely LAN IPv4 address for phones on the same Wi-Fi. */
export function getLanIp(): string {
  const candidates: string[] = [];
  for (const addresses of Object.values(os.networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) candidates.push(address.address);
    }
  }
  const score = (ip: string): number => {
    if (ip.startsWith('192.168.')) return 0;
    if (ip.startsWith('10.')) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
    if (ip.startsWith('169.254.')) return 90; // link-local: almost never useful
    return 10;
  };
  candidates.sort((a, b) => score(a) - score(b));
  return candidates[0] ?? '127.0.0.1';
}
