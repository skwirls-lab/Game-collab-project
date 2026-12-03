import { describe, expect, it } from 'vitest';
import { resolveServerUrl } from './config';

describe('resolveServerUrl', () => {
  it('uses the configured URL, converting the scheme and adding the path', () => {
    expect(resolveServerUrl('https://srv.example.run.app', 'x', 'https:')).toBe('wss://srv.example.run.app/ws');
    expect(resolveServerUrl('http://localhost:9000/', 'x', 'http:')).toBe('ws://localhost:9000/ws');
    expect(resolveServerUrl('wss://a.b/ws', 'x', 'https:')).toBe('wss://a.b/ws');
  });
  it('falls back to the page host on port 8080', () => {
    expect(resolveServerUrl(undefined, 'localhost:5173', 'http:')).toBe('ws://localhost:8080/ws');
    expect(resolveServerUrl('', '192.168.1.5:4173', 'http:')).toBe('ws://192.168.1.5:8080/ws');
  });
});
