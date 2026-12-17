import { testnetDir } from './testnet-core';
import { app } from 'electron';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { TESTNET_PORT, TRADING_BUILD } from './trading-network';

// Run before any settings, caches, sessions or wallet IPC are initialized.
if (TRADING_BUILD) {
  const profile = path.join(
    app.getPath('appData'),
    'qortal-hub-trading-testnet'
  );
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath('appData', profile);
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  process.env.QORTAL_XMR_CORE_PORT = String(TESTNET_PORT);
  process.env.QORTAL_XMR_CORE_KEY_FILE = path.join(
    testnetDir(),
    'monero-stagenet.key'
  );
}
