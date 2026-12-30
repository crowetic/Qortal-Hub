import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const electronRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);

// Both native payload trees must already be present before electron-builder
// makes its two app bundles. This keeps their resource contents identical.
export function universalReleaseConfig(base, identity, output) {
  if (!identity?.startsWith('Developer ID Application: ')) {
    throw new Error(
      'MACOS_SIGNING_IDENTITY must name a Developer ID Application identity'
    );
  }
  const binaries = ['x64', 'arm64'].flatMap((arch) => [
    `Contents/Resources/reticulum/darwin-${arch}/rnsd`,
    `Contents/Resources/reticulum/darwin-${arch}/presence_bridge`,
    `Contents/Resources/ffmpeg/darwin-${arch}/ffmpeg`,
    `Contents/Resources/ffmpeg/darwin-${arch}/ffprobe`,
    `Contents/Resources/private-transport/darwin-${arch}/qortal-private-transport`,
  ]);
  return {
    ...base,
    extends: null,
    directories: { ...base.directories, output },
    forceCodeSigning: true,
    afterSign: null,
    extraResources: [
      ...base.extraResources,
      {
        from: 'resources/masque_discovery_codec.py',
        to: 'reticulum/masque_discovery_codec.py',
      },
    ],
    mac: {
      ...base.mac,
      identity: identity.replace(/^Developer ID Application: /, ''),
      target: ['dmg', 'zip'],
      notarize: true,
      binaries,
      x64ArchFiles:
        'Contents/Resources/{reticulum/**/*,ffmpeg/**/*,private-transport/**/*,app.asar.unpacked/node_modules/{better-sqlite3/prebuilds/**/*,@img/**/*,@node-llama-cpp/**/*,@reflink/**/*}}',
    },
    dmg: { ...base.dmg, sign: true },
  };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const base = JSON.parse(
    fs.readFileSync(
      path.join(electronRoot, 'electron-builder.config.mac.json'),
      'utf8'
    )
  );
  const output = path.join(electronRoot, 'dist', 'macos-universal-release');
  const config = universalReleaseConfig(
    base,
    process.env.MACOS_SIGNING_IDENTITY,
    output
  );
  const destination = process.argv[2];
  if (!destination)
    throw new Error('Provide a temporary builder configuration path');
  fs.writeFileSync(destination, JSON.stringify(config, null, 2));
}
