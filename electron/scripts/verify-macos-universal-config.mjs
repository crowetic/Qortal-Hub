import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { universalReleaseConfig } from './macos-universal-release-config.mjs';
import { intelOptionalPackages } from './macos-native-optional.mjs';

const base = JSON.parse(
  fs.readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      'electron-builder.config.mac.json'
    ),
    'utf8'
  )
);

test('release packaging refuses a missing or non-Developer-ID identity', () => {
  assert.throws(
    () => universalReleaseConfig(base, '', '/tmp/build'),
    /Developer ID/
  );
  assert.throws(
    () =>
      universalReleaseConfig(base, 'Apple Development: Someone', '/tmp/build'),
    /Developer ID/
  );
});

test('release packaging requires signing and notarization for both native trees', () => {
  const config = universalReleaseConfig(
    base,
    'Developer ID Application: Example (TEAM123)',
    '/tmp/build'
  );
  assert.equal(config.forceCodeSigning, true);
  assert.equal(config.mac.notarize, true);
  assert.equal(config.afterSign, null);
  assert.deepEqual(config.mac.target, ['dmg', 'zip']);
  assert.deepEqual(config.publish, base.publish);
  for (const arch of ['x64', 'arm64']) {
    for (const file of [
      `reticulum/darwin-${arch}/rnsd`,
      `reticulum/darwin-${arch}/presence_bridge`,
      `ffmpeg/darwin-${arch}/ffmpeg`,
      `ffmpeg/darwin-${arch}/ffprobe`,
      `private-transport/darwin-${arch}/qortal-private-transport`,
    ]) {
      assert.ok(
        config.mac.binaries.includes(`Contents/Resources/${file}`),
        file
      );
    }
  }
  assert.ok(
    config.extraResources.some(
      (resource) => resource.to === 'reticulum/masque_discovery_codec.py'
    )
  );
});

test('Intel native staging includes both Sharp packages and fails when missing', () => {
  const lock = JSON.parse(
    fs.readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        '..',
        'package-lock.json'
      ),
      'utf8'
    )
  );
  const packages = intelOptionalPackages(lock, () => true);
  assert.ok(packages.includes('node_modules/@img/sharp-darwin-x64'));
  assert.ok(packages.includes('node_modules/@img/sharp-libvips-darwin-x64'));
  assert.ok(!packages.includes('node_modules/@img/sharp-darwin-arm64'));
  assert.throws(
    () =>
      intelOptionalPackages(lock, (name) => !name.includes('sharp-darwin-x64')),
    /Native npm install did not produce/
  );
});
