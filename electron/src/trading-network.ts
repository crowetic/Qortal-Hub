// Shared by the renderer and main process. Only the private Docker workspace
// selects this profile. A normal Hub build retains its existing network.
export const TRADING_TESTNET: boolean = false;
export const CORE_PORT = TRADING_TESTNET ? 63391 : 12391;
export const LOCAL_CORE = `127.0.0.1:${CORE_PORT}`;
export const LOCAL_HTTP = 'http://' + LOCAL_CORE;
export const LOCAL_HTTPS = 'https://' + LOCAL_CORE;

export function tradingNodeMatches(info: unknown): boolean {
  const node = info as { isTestNet?: boolean; moneroNetwork?: string };
  return node?.isTestNet === true && node.moneroNetwork === 'stagenet';
}
