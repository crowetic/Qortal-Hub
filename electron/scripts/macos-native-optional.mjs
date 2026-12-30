import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function intelOptionalPackages(lock, exists) {
  const packages = Object.entries(lock.packages)
    .filter(
      ([name, entry]) =>
        name.startsWith('node_modules/') &&
        entry.optional &&
        entry.os?.includes('darwin') &&
        entry.cpu?.length === 1 &&
        entry.cpu[0] === 'x64'
    )
    .map(([name]) => name)
    .sort();

  // ARM-only npm installs silently omit these runtime dependencies.
  for (const required of [
    'node_modules/@img/sharp-darwin-x64',
    'node_modules/@img/sharp-libvips-darwin-x64',
  ]) {
    if (!packages.includes(required))
      throw new Error(`Missing locked package ${required}`);
  }
  for (const name of packages) {
    if (!/^node_modules\/(?:@[^/]+\/)?[^/]+$/.test(name))
      throw new Error(`Unsafe or nested package path: ${name}`);
    if (!exists(name))
      throw new Error(`Native npm install did not produce ${name}`);
  }
  return packages;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const lock = JSON.parse(
    fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')
  );
  const packages = intelOptionalPackages(lock, (name) =>
    fs.existsSync(path.join(root, name, 'package.json'))
  );
  if (!process.argv[2]) throw new Error('Provide an output manifest path');
  fs.writeFileSync(process.argv[2], `${packages.join('\n')}\n`);
}
