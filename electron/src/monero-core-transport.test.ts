import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  coreSession,
  coreUrl,
  installCoreTransport,
} from './monero-core-transport';
import { MoneroWalletService } from './monero-wallet-service';

let dir: string;
let server: Server;
let requests: string[];
let port: number;
let reply: { network: string; version: number; relay: boolean };
let chain: string;
const key = 'b'.repeat(64);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'xmr-core-'));
  const file = join(dir, 'transport.key');
  writeFileSync(file, key + '\n', { mode: 0o600 });
  requests = [];
  reply = { version: 1, network: 'stagenet', relay: true };
  chain = 'stagenet';
  server = createServer(async (req, res) => {
    requests.push(req.url!);
    if (
      req.headers['x-qortal-xmr-key'] !== key ||
      !/^[a-f0-9]{32}$/.test(String(req.headers['x-qortal-xmr-session']))
    ) {
      res.writeHead(403).end();
      return;
    }
    switch (req.url) {
      case '/crosschain/xmr/v1/capabilities':
        res.end(JSON.stringify(reply));
        break;
      case '/crosschain/xmr/v1/get_info':
        res.end(JSON.stringify({ nettype: chain, height: 120, status: 'OK' }));
        break;
      case '/crosschain/xmr/v1/getblocks.bin':
        req.pipe(res);
        break;
      default:
        res.writeHead(307, { Location: '/crosschain/xmr/v1/get_info' }).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
  vi.stubEnv('QORTAL_XMR_CORE_PORT', String(port));
  vi.stubEnv('QORTAL_XMR_CORE_KEY_FILE', file);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(dir, { recursive: true, force: true });
});

it('probes the versioned capability and reports only public status', async () => {
  expect(await new MoneroWalletService(dir).probe()).toEqual({
    network: 'stagenet',
    daemonHeight: 120,
    daemonUrl: 'http://127.0.0.1:' + port,
  });
  expect(requests).toEqual([
    '/crosschain/xmr/v1/capabilities',
    '/crosschain/xmr/v1/get_info',
  ]);
  expect(coreSession()!.session).not.toEqual(coreSession()!.session);
});

it('never falls back with partial configuration, a bad key, or a mismatched network', async () => {
  const service = new MoneroWalletService(dir);
  const direct = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('unexpected'));
  reply.version = 2;
  await expect(service.probe()).rejects.toThrow('network');
  reply.version = 1;
  chain = 'mainnet';
  await expect(service.probe()).rejects.toThrow('network');
  writeFileSync(process.env.QORTAL_XMR_CORE_KEY_FILE!, '0'.repeat(64));
  await expect(service.probe()).rejects.toThrow('daemon');
  vi.stubEnv('QORTAL_XMR_CORE_KEY_FILE', undefined);
  await expect(service.probe()).rejects.toThrow('network');
  vi.stubEnv('QORTAL_XMR_CORE_PORT', undefined);
  expect(coreSession()).toBeUndefined();
  expect(direct).not.toHaveBeenCalled();
});

it('preserves binary bytes, rejects foreign URLs, and never follows redirects or retries relay', async () => {
  const sdk = { HttpClient: { request: vi.fn() } };
  const session = coreSession()!;
  installCoreTransport(sdk, session);
  const body = new Uint8Array([0, 128, 255, 3, 1, 0]);
  const post = (uri: string) =>
    sdk.HttpClient.request({ method: 'POST', uri, body });
  const url = coreUrl(session);
  expect((await post(url + '/getblocks.bin')).body).toEqual(body);
  await expect(post(url + '/sendrawtransaction')).rejects.toMatchObject({
    code: 'daemon',
  });
  await expect(post(url + '/json_rpc?foo')).rejects.toThrow();
  await expect(post(url + '@other/getblocks.bin')).rejects.toThrow();
  expect(requests).toEqual([
    '/crosschain/xmr/v1/getblocks.bin',
    '/crosschain/xmr/v1/sendrawtransaction',
  ]);
});
