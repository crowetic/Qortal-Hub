// The packaging flag enables an extra local connection and isolated storage.
// The selected Core, never the build flag or port, identifies the network.
export const TRADING_BUILD: boolean = false;
export const TESTNET_PORT = 63391;
export const TESTNET_HOST = `127.0.0.1:${TESTNET_PORT}`;
export const TESTNET_HTTP = 'http://' + TESTNET_HOST;
export const TESTNET_HTTPS = 'https://' + TESTNET_HOST;

export function isTradingLocal(url?: string): boolean {
  return TRADING_BUILD && (url === TESTNET_HTTP || url === TESTNET_HTTPS);
}

export function tradingNodeMatches(info: unknown): boolean {
  const node = info as { isTestNet?: boolean; moneroNetwork?: string };
  return node?.isTestNet === true && node.moneroNetwork === 'stagenet';
}

async function probe(url: string) {
  // No credentials or redirects during identification, even before TLS pinning.
  const base = isTradingLocal(url)
    ? TESTNET_HTTP
    : url === 'https://127.0.0.1:12391'
      ? 'http://127.0.0.1:12391'
      : url;
  const response = await fetch(base.replace(/\/$/, '') + '/admin/info', {
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  });
  return response.ok ? response.json() : null;
}

export async function verifyTradingLocal() {
  try {
    return tradingNodeMatches(await probe(TESTNET_HTTP));
  } catch {
    return false;
  }
}

// Changing networks requires signing out so stale account state and outstanding
// approvals cannot be silently moved to a different chain.
export async function sameCoreNetwork(from?: string, to?: string) {
  if (!from || !to) return false;
  if (from === to) return true;
  try {
    const [a, b] = await Promise.all([probe(from), probe(to)]);
    if (typeof a?.isTestNet !== 'boolean' || a.isTestNet !== b?.isTestNet)
      return false;
    return (
      !a.isTestNet ||
      (typeof a.testnetGenesisSignature === 'string' &&
        !!a.testnetGenesisSignature &&
        a.testnetGenesisSignature === b.testnetGenesisSignature)
    );
  } catch {
    return false;
  }
}
