import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import { t } from '../shared/i18n';

export interface Address { name: string; url: string }

/** LAN addresses phones could use, the most likely one first. */
export function addresses(port: number): Address[] {
  const virtual = /vethernet|wsl|docker|br-|veth|virtualbox|vmware|vbox|tailscale|zerotier|hamachi|tun|tap|utun/i;
  const wifi = /wi-?fi|wlan|wlp|wireless|bezdr/i;
  const list: (Address & { rank: number })[] = [];
  for (const [name, nets] of Object.entries(os.networkInterfaces())) {
    for (const net of nets ?? []) {
      if (net.family !== 'IPv4' || net.internal || net.address.startsWith('169.254.')) continue;
      const hotspot = net.address === '192.168.137.1';
      const rank = hotspot ? 0 : virtual.test(name) ? 3 : wifi.test(name) ? 1 : 2;
      list.push({ name: hotspot ? t.server.hotspot : name, url: `http://${net.address}:${port}/`, rank });
    }
  }
  return list.sort((a, b) => a.rank - b.rank).map(({ name, url }) => ({ name, url }));
}

/**
 * The control panel and the editor work on this laptop only. Checking the Host header too
 * keeps out web pages that point their own domain at 127.0.0.1.
 */
export const isLocal = (req: IncomingMessage): boolean =>
  /^(::1|(::ffff:)?127\.)/.test(req.socket.remoteAddress ?? '')
  && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '');

export const sameOrigin = (req: IncomingMessage): boolean => req.headers.origin === `http://${req.headers.host}`;
