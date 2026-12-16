import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { testnetApiKey, tradingCoreReady } from './testnet-core';

vi.mock('./trading-network', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  LOCAL_HTTP: 'http://127.0.0.1:63391',
}));

let dir: string;
const request = vi.fn();
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-testnet-'));
  vi.stubEnv('QORTAL_TESTNET_DIR', dir);
  vi.stubGlobal('fetch', request);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  request.mockReset();
  fs.rmSync(dir, { recursive: true, force: true });
});

const info = () =>
  Response.json({ isTestNet: true, moneroNetwork: 'stagenet' });
it('refuses a mainnet or incomplete identity before using credentials', async () => {
  for (const body of [
    { isTestNet: false, moneroNetwork: 'stagenet' },
    { isTestNet: true },
    { isTestNet: true, moneroNetwork: 'mainnet' },
  ]) {
    request.mockResolvedValueOnce(Response.json(body));
    await expect(testnetApiKey()).rejects.toThrow();
  }
  expect(request).toHaveBeenCalledTimes(3);
  request.mockRejectedValueOnce(new Error('offline'));
  expect(await tradingCoreReady()).toBe(false);
});
it('uses only the installed testnet directory without following links', async () => {
  fs.writeFileSync(path.join(dir, 'other'), 'otherKey');
  fs.symlinkSync('other', path.join(dir, 'apikey.txt'));
  request.mockResolvedValueOnce(info());
  await expect(testnetApiKey()).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
  fs.unlinkSync(path.join(dir, 'apikey.txt'));
  fs.writeFileSync(path.join(dir, 'apikey.txt'), 'testKey');
  request
    .mockResolvedValueOnce(info())
    .mockResolvedValueOnce(new Response('true'));
  expect(await testnetApiKey()).toBe('testKey');
  expect(request).toHaveBeenLastCalledWith(
    'http://127.0.0.1:63391/admin/apikey/test',
    expect.objectContaining({
      headers: { 'X-API-KEY': 'testKey' },
      redirect: 'error',
    })
  );
});
it('generates only a missing key and rejects a failed key check', async () => {
  request
    .mockResolvedValueOnce(info())
    .mockResolvedValueOnce(new Response('issued'))
    .mockResolvedValueOnce(new Response('false'));
  await expect(testnetApiKey()).rejects.toThrow('rejected');
  expect(request).toHaveBeenNthCalledWith(
    2,
    'http://127.0.0.1:63391/admin/apikey/generate',
    expect.objectContaining({ method: 'POST', redirect: 'error' })
  );
});
