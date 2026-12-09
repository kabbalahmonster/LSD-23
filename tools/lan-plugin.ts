/**
 * Phone testing over the LAN (docs/PHONE-TESTING.md). Dev tooling only, never in the bundle.
 *
 * - ensureLanCert(): keeps .certs/dev.pem valid for this machine's current LAN address (DHCP moves).
 * - lanServer(): makes the HTTPS port answer plain HTTP too. A Node TLS server gives a plain request
 *   an empty reply, which a phone shows as "no response" when the address is typed without https://.
 *   Plain requests get a redirect, plus the mkcert root certificate at /ca.pem for first-time setup.
 *   Also logs who connects and why a TLS handshake failed, so a phone that can't get in leaves a trace.
 */
import type { Plugin } from 'vite';
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import type { Server, Socket } from 'node:net';

const CERT = '.certs/dev.pem';
const KEY = '.certs/dev-key.pem';
const VIRTUAL_IF = /^(docker|br-|veth|virbr|tun|tap|lo)/;

/** The IPv4 addresses a phone could reach this machine on. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    if (VIRTUAL_IF.test(name)) continue;
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

function certCovers(ips: string[]): boolean {
  if (!existsSync(CERT) || !existsSync(KEY)) return false;
  try {
    const x = new X509Certificate(readFileSync(CERT));
    const san = x.subjectAltName ?? '';
    return new Date(x.validTo).getTime() > Date.now() && ips.every((ip) => san.includes(`IP Address:${ip}`));
  } catch {
    return false;
  }
}

/** Regenerates the certificate when the LAN address isn't in it. Warns, never throws. */
export function ensureLanCert(): void {
  const ips = lanAddresses();
  if (certCovers(ips)) return;
  try {
    execFileSync(
      'mkcert',
      ['-cert-file', CERT, '-key-file', KEY, 'localhost', hostname(), '127.0.0.1', ...ips],
      { stdio: 'ignore' },
    );
    console.log(`[lan] certificate regenerated for ${ips.join(', ')}`);
  } catch {
    console.warn(`[lan] the certificate doesn't cover ${ips.join(', ')} and mkcert failed. See docs/PHONE-TESTING.md.`);
  }
}

function rootCaPem(): Buffer | null {
  try {
    const dir = execFileSync('mkcert', ['-CAROOT'], { encoding: 'utf8' }).trim();
    return readFileSync(join(dir, 'rootCA.pem')); // The public certificate. The key is never read.
  } catch {
    return null;
  }
}

function answerPlainHttp(socket: Socket, port: number): void {
  socket.setEncoding('latin1');
  let head = '';
  const onData = (chunk: string) => {
    head += chunk;
    if (!head.includes('\r\n\r\n') && head.length < 8192) return;
    socket.off('data', onData);
    const [method, target = '/'] = head.split('\r\n', 1)[0].split(' ');
    const safePath = target.startsWith('/') ? target.replace(/[\r\n]/g, '') : '/';
    const host = hostOf(head);
    if (method === 'GET' && safePath === '/ca.pem') {
      const pem = rootCaPem();
      if (pem) {
        socket.write(
          'HTTP/1.1 200 OK\r\nContent-Type: application/x-x509-ca-cert\r\n' +
            'Content-Disposition: attachment; filename="lsd23-dev-ca.pem"\r\n' +
            `Content-Length: ${pem.length}\r\nConnection: close\r\n\r\n`,
        );
        socket.end(pem);
        return;
      }
    }
    socket.end(`HTTP/1.1 302 Found\r\nLocation: https://${host}:${port}${safePath}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`);
  };
  socket.on('data', onData);
  socket.on('error', () => {});
}

/** The Host header's name without its port; an IPv6 address keeps its brackets. */
export function hostOf(head: string): string {
  return /^host:\s*(\[[^\]\s]+\]|[^\s:]+)/im.exec(head)?.[1] ?? 'localhost';
}

const clean = (ip: string | undefined): string => (ip ?? '?').replace(/^::ffff:/, '');

function isLoopback(ip: string | undefined): boolean {
  return ip === '::1' || !!ip?.startsWith('127.') || !!ip?.startsWith('::ffff:127.');
}

function attach(server: Server | null | undefined, port: number, log: (msg: string) => void): void {
  if (!server || !('setSecureContext' in server)) return; // Only an HTTPS server needs this.
  const tlsListeners = server.listeners('connection') as ((s: Socket) => void)[];
  server.removeAllListeners('connection');
  const seen = new Set<string>();
  let lastTlsIp: string | undefined; // The socket has lost its address by the time a handshake error fires.
  const route = (socket: Socket): void => {
    const first = socket.read(1) as Buffer | null;
    if (first === null) {
      socket.once('readable', () => route(socket));
      return;
    }
    socket.unshift(first);
    const ip = socket.remoteAddress;
    if (first[0] === 0x16) {
      lastTlsIp = ip;
      if (ip && !isLoopback(ip) && !seen.has(ip)) {
        seen.add(ip);
        log(`[lan] ${clean(ip)} connected`);
      }
      for (const l of tlsListeners) l.call(server, socket);
    } else {
      if (!isLoopback(ip)) log(`[lan] ${clean(ip)} sent plain HTTP; redirecting to https://`);
      answerPlainHttp(socket, port);
    }
  };
  server.on('connection', (socket: Socket) => {
    socket.on('error', () => {});
    route(socket);
  });
  server.on('tlsClientError', (err: Error, socket: Socket) => {
    const from = socket.remoteAddress ?? lastTlsIp;
    if (isLoopback(from)) return;
    const rejected = /alert (unknown ca|certificate unknown|bad certificate)|alert number (42|46|48)/i.test(err.message);
    log(
      rejected
        ? `[lan] ${clean(from)} doesn't trust the certificate. Install the CA from http://<this-machine>:${port}/ca.pem (docs/PHONE-TESTING.md).`
        : `[lan] TLS handshake with ${clean(from)} failed: ${err.message}`,
    );
  });
}

/** Is the server open to the network? Without `--host` it's on this computer only, and no other address would answer. */
export function listensOnLan(host: unknown): boolean {
  return host === true || (typeof host === 'string' && host !== 'localhost' && !host.startsWith('127.') && host !== '::1');
}

/** Lets a share link made on localhost point at an address another device can reach. */
function lanLookup(host: unknown) {
  return (_req: unknown, res: ServerResponse): void => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ addresses: listensOnLan(host) ? lanAddresses() : [] }));
  };
}

export function lanServer(): Plugin {
  const hook = (s: { httpServer: unknown; config: { server: { port?: number }; preview: { port?: number }; logger: { info(m: string): void } } }, port?: number) => {
    attach(s.httpServer as Server | null, port ?? 5223, (m) => s.config.logger.info(m));
  };
  return {
    name: 'lsd-lan-server',
    configureServer(s) {
      hook(s, s.config.server.port);
      s.middlewares.use('/__lan', lanLookup(s.config.server.host));
    },
    configurePreviewServer(s) {
      hook(s, s.config.preview.port);
      s.middlewares.use('/__lan', lanLookup(s.config.preview.host));
    },
  };
}
