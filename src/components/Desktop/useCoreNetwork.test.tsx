import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { selectedNodeInfoAtom } from '../../atoms/global';
import { darkTheme } from '../../styles/theme-dark';
import { CustomTitleBar } from './CustomTitleBar';
import { networkBadge } from './useCoreNetwork';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function title(url: string) {
  const store = createStore();
  function select(url: string) {
    store.set(selectedNodeInfoAtom, { url } as never);
  }
  select(url);
  render(
    <Provider store={store}>
      <ThemeProvider theme={darkTheme}>
        <CustomTitleBar />
      </ThemeProvider>
    </Provider>
  );
  return select;
}

describe('Core network indicator', () => {
  it('only trusts the boolean flag, and validates the dedicated profile', () => {
    for (const value of [
      undefined,
      {},
      null,
      { isTestNet: 'true' },
      { isTestNet: 1 },
    ]) {
      expect(networkBadge(value, false)).toBeNull();
      expect(networkBadge(value, true)).toBe('unverified');
    }
    expect(networkBadge({ isTestNet: false }, false)).toBeNull();
    expect(networkBadge({ isTestNet: true }, false)).toBe('testnet');
    expect(networkBadge({ isTestNet: false }, true)).toBe('mismatch');
    expect(
      networkBadge({ isTestNet: true, moneroNetwork: 'mainnet' }, true)
    ).toBe('mismatch');
    expect(
      networkBadge({ isTestNet: true, moneroNetwork: 'stagenet' }, true)
    ).toBe('testnet');
  });
  it('labels the active node before login and clears stale replies on switching', async () => {
    const previous = document.title;
    let late!: (r: Response) => void;
    const fetcher = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            late = resolve;
          })
      )
      .mockResolvedValueOnce(Response.json({ isTestNet: true }))
      .mockResolvedValueOnce(Response.json({ isTestNet: false }));
    vi.stubGlobal('fetch', fetcher);
    const select = title('https://first.example');
    await act(async () => select('https://second.example/custom'));
    expect(screen.getByText('Testnet')).toBeVisible();
    expect(document.title).toContain('[Testnet]');
    expect(fetcher).toHaveBeenLastCalledWith(
      'https://second.example/custom/admin/info',
      expect.objectContaining({
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      })
    );
    await act(async () => late(Response.json({ isTestNet: false })));
    expect(screen.getByText('Testnet')).toBeVisible();
    await act(async () => select('https://third.example'));
    expect(screen.queryByText('Testnet')).toBeNull();
    expect(document.title).toBe(previous);
  });
  it('does not keep a stale label after a failed refresh', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ isTestNet: true }))
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetcher);
    await act(async () => {
      title('https://127.0.0.1:63391');
    });
    expect(screen.getByText('Testnet')).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(30000).then(() => {}));
    expect(screen.queryByText('Testnet')).toBeNull();
  });
});
