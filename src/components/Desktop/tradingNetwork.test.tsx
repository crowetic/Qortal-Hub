import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { useCoreNetwork } from './useCoreNetwork';

vi.mock('../../../electron/src/trading-network', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../electron/src/trading-network')
  >()),
  TRADING_TESTNET: true,
  LOCAL_HTTP: 'http://127.0.0.1:63391',
  LOCAL_HTTPS: 'https://127.0.0.1:63391',
  LOCAL_CORE: '127.0.0.1:63391',
  CORE_PORT: 63391,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('checks trading Core before certificate setup and flags mismatches or outages', async () => {
  vi.useFakeTimers();
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ isTestNet: true, moneroNetwork: 'stagenet' })
    )
    .mockResolvedValueOnce(
      Response.json({ isTestNet: false, moneroNetwork: 'mainnet' })
    )
    .mockResolvedValueOnce(Response.json({ isTestNet: true }, { status: 503 }));
  vi.stubGlobal('fetch', fetcher);
  const { result } = renderHook(useCoreNetwork);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(fetcher).toHaveBeenCalledWith(
    'http://127.0.0.1:63391/admin/info',
    expect.objectContaining({ redirect: 'error', credentials: 'omit' })
  );
  expect(result.current.label).toBe('Testnet');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(result.current.label).toBe('Wrong network');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000);
  });
  expect(result.current.label).toBe('Check Core');
});
