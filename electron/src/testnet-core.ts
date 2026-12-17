import { constants, promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { TESTNET_HTTP as LOCAL_HTTP, tradingNodeMatches } from './trading-network';

export function testnetDir() {
  return (
    process.env.QORTAL_TESTNET_DIR || path.join(homedir(), 'qortal-testnet')
  );
}

export async function tradingCoreReady(): Promise<boolean> {
  try {
    const response = await fetch(LOCAL_HTTP + '/admin/info', {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    return response.ok && tradingNodeMatches(await response.json());
  } catch {
    return false;
  }
}

// Never follow userPath, apiKeyPath, a running mainnet process or an API
// response into another profile. Core creates its own key on first use.
export async function testnetApiKey(): Promise<string> {
  if (!(await tradingCoreReady())) throw new Error('Unexpected testnet Core');
  let key: string;
  try {
    const file = await fs.open(
      path.join(testnetDir(), 'apikey.txt'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 256)
        throw new Error('Invalid testnet key file');
      key = (await file.readFile('utf8')).trim();
    } finally {
      await file.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const response = await fetch(LOCAL_HTTP + '/admin/apikey/generate', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('Cannot generate testnet API key');
    key = (await response.text()).trim();
  }
  if (!/^[a-zA-Z0-9]{1,256}$/.test(key))
    throw new Error('Invalid testnet API key');
  const checked = await fetch(LOCAL_HTTP + '/admin/apikey/test', {
    headers: { 'X-API-KEY': key },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!checked.ok || (await checked.text()).trim() !== 'true')
    throw new Error('Testnet API key rejected');
  return key;
}
