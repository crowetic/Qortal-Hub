import { testnetDir } from './testnet-core';
import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { CORE_PORT, TRADING_TESTNET } from './trading-network';

// Run before any settings, caches, sessions or wallet IPC are initialized.
if (TRADING_TESTNET) {
  const profile = path.join(
    app.getPath('appData'),
    'qortal-hub-trading-testnet'
  );
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath('appData', profile);
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  process.env.QORTAL_XMR_CORE_PORT = String(CORE_PORT);
  process.env.QORTAL_XMR_CORE_KEY_FILE = path.join(
    testnetDir(),
    'monero-stagenet.key'
  );
}
