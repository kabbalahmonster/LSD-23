import { describe, it, expect } from 'vitest';
import { hostOf, listensOnLan } from './lan-plugin';

describe('the host an http:// request is redirected to', () => {
  const head = (h: string) => `GET / HTTP/1.1\r\nHost: ${h}\r\nAccept: */*\r\n\r\n`;
  it('drops the port', () => {
    expect(hostOf(head('192.168.1.9:5223'))).toBe('192.168.1.9');
    expect(hostOf(head('box.local:5223'))).toBe('box.local');
    expect(hostOf(head('box.local'))).toBe('box.local');
  });
  it('keeps a whole bracketed IPv6 address', () => {
    expect(hostOf(head('[fe80::1]:5223'))).toBe('[fe80::1]');
    expect(hostOf(head('[::1]'))).toBe('[::1]');
  });
  it('no Host header means localhost', () => {
    expect(hostOf('GET / HTTP/1.1\r\n\r\n')).toBe('localhost');
  });
});

describe('listensOnLan', () => {
  it('is true only when the server was opened to the network', () => {
    for (const h of [true, '0.0.0.0', '192.168.1.5', '::']) expect(listensOnLan(h)).toBe(true);
    for (const h of [undefined, false, 'localhost', '127.0.0.1', '::1']) expect(listensOnLan(h)).toBe(false);
  });
});
