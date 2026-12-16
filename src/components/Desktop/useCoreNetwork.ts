import { useEffect } from 'react';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  LOCAL_HTTP,
  TRADING_TESTNET,
  tradingNodeMatches,
} from '../../../electron/src/trading-network';
import { selectedNodeInfoAtom } from '../../atoms/global';
import { DEFAULT_NODE_URL, isLocalNodeUrl } from '../../constants/constants';
import { joinNodeEndpoint } from '../../utils/nodeEndpointPath';
import { useNodeRead } from '../NodeManager/useNodeOverviewData';

// The build selects the profile and credentials. Only Core can identify
// the network. A missing flag is not evidence of either network.
export function networkBadge(info: unknown, trading: boolean) {
  const testnet = (info as { isTestNet?: unknown } | null)?.isTestNet;
  if (typeof testnet !== 'boolean') return trading ? 'unverified' : null;
  if (trading && !tradingNodeMatches(info)) return 'mismatch';
  return testnet ? 'testnet' : null;
}

async function readNetwork(base: string, signal: AbortSignal) {
  // Electron has not pinned Core's certificate at the login screen.
  // Match tradingCoreReady's keyless loopback check in that profile only.
  const endpoint = TRADING_TESTNET ? LOCAL_HTTP : base;
  const response = await fetch(joinNodeEndpoint(endpoint, '/admin/info'), {
    signal,
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
  });
  return { base, info: response.ok ? await response.json() : null };
}

export function useCoreNetwork() {
  const { t } = useTranslation('node');
  const base = useAtomValue(selectedNodeInfoAtom)?.url || DEFAULT_NODE_URL;
  const allowed = !TRADING_TESTNET || isLocalNodeUrl(base);
  const { status, value } = useNodeRead(
    base,
    allowed ? readNetwork : null,
    30_000
  );
  // Discard the previous value immediately on switch or failed refresh.
  const current = status === 'ok' && value?.base === base ? value.info : null;
  const badge = allowed ? networkBadge(current, TRADING_TESTNET) : 'mismatch';
  const label = badge ? t(`node:network_badge.${badge}`) : null;
  useEffect(() => {
    if (!label) return;
    const previous = document.title;
    const title = `[${label}] ${previous}`.trim();
    document.title = title;
    return () => {
      if (document.title === title) document.title = previous;
    };
  }, [label]);
  return { badge, label };
}
