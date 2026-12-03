/** Resolve the game server's WebSocket URL from the build-time setting or the page location. */
export const resolveServerUrl = (configured: string | undefined, pageHost: string, pageProtocol: string): string => {
  if (configured) {
    const u = configured.replace(/\/+$/, '');
    const ws = u.replace(/^http/, 'ws');
    return ws.endsWith('/ws') ? ws : `${ws}/ws`;
  }
  const host = pageHost.split(':')[0];
  return `${pageProtocol === 'https:' ? 'wss' : 'ws'}://${host}:8080/ws`;
};
