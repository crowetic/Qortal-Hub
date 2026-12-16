import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { isAbsolute } from 'node:path';

interface CoreSession {
  port: number;
  key: string;
  session: string;
}

function failure(code: 'network' | 'daemon') {
  return Object.assign(new Error(code), { code });
}

// Desktop operator configuration only. A partial profile must never fall back
// to direct daemon traffic. The renderer gets neither key nor file path.
export function coreSession(): CoreSession | undefined {
  const { QORTAL_XMR_CORE_PORT: raw, QORTAL_XMR_CORE_KEY_FILE: file } =
    process.env;
  if (raw === undefined && file === undefined) return;
  const port = Number(raw);
  if (
    !raw ||
    !/^[1-9]\d{3,4}$/.test(raw) ||
    port < 1024 ||
    port > 65535 ||
    !file ||
    !isAbsolute(file)
  )
    throw failure('network');
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 66) throw failure('network');
    const key = readFileSync(file, 'utf8').trimEnd();
    if (!/^[0-9a-f]{64}$/.test(key)) throw failure('network');
    return { port, key, session: randomBytes(16).toString('hex') };
  } catch {
    throw failure('network');
  }
}

export function coreUrl(core: CoreSession) {
  return 'http://127.0.0.1:' + core.port;
}

function exchange(
  core: CoreSession,
  route: string,
  body?: string | Uint8Array
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(failure('daemon'));
    const size = body === undefined ? 0 : Buffer.byteLength(body);
    if (size > 1 << 20 || !/^[a-z_]+(\.bin)?$/.test(route)) return fail();
    const req = request(
      {
        hostname: '127.0.0.1',
        port: core.port,
        agent: false,
        method: body === undefined ? 'GET' : 'POST',
        path: '/crosschain/xmr/v1/' + route,
        signal: AbortSignal.timeout(25000),
        headers: {
          'X-Qortal-XMR-Key': core.key,
          'X-Qortal-XMR-Session': core.session,
          'Content-Type': 'application/json',
          'Content-Length': size,
        },
      },
      (res) => {
        res.on('error', fail);
        if (res.statusCode !== 200) {
          res.destroy();
          return fail();
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > (body === undefined ? 65536 : 16 << 20)) {
            res.destroy();
            return fail();
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (!res.complete || !total) return fail();
          resolve(Buffer.concat(chunks));
        });
      }
    );
    req.on('error', fail);
    req.end(body);
  });
}

async function readJson(core: CoreSession, route: string) {
  const raw = await exchange(core, route);
  try {
    const value = JSON.parse(raw.toString());
    if (value && typeof value === 'object') return value;
  } catch {
    // Never expose the daemon response to the renderer.
  }
  throw failure('daemon');
}

export async function probeCore(core: CoreSession) {
  const caps = await readJson(core, 'capabilities');
  if (caps.version !== 1 || caps.network !== 'stagenet' || caps.relay !== true)
    throw failure('network');
  const info = await readJson(core, 'get_info');
  if (
    info.status !== 'OK' ||
    info.nettype !== 'stagenet' ||
    !Number.isSafeInteger(info.height) ||
    info.height < 2
  )
    throw failure('network');
  return info;
}

// Install only in the dedicated wallet worker. Both wallet2 WASM and the
// JS daemon client use this hook in monero-ts 0.11.22.
export function installCoreTransport(monero: any, core: CoreSession) {
  const prefix = coreUrl(core) + '/';
  monero.HttpClient.request = async (req: {
    method: string;
    uri: string;
    body: string | Uint8Array;
  }) => {
    if (
      req.method !== 'POST' ||
      !req.uri.startsWith(prefix) ||
      !(typeof req.body === 'string' || req.body instanceof Uint8Array)
    )
      throw failure('network');
    const response = await exchange(
      core,
      req.uri.slice(prefix.length),
      req.body
    );
    return {
      statusCode: 200,
      statusText: 'OK',
      headers: {},
      body:
        req.body instanceof Uint8Array
          ? new Uint8Array(response)
          : response.toString('utf8'),
    };
  };
}
