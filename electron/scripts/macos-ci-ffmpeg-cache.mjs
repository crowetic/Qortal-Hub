/**
 * The dedicated release runner keeps its own unsigned, recipe-keyed FFmpeg
 * outputs between disposable jobs. A hit skips the C build, never release
 * signing or verification. The workflow only invokes this on Monsta.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCES } from './build-ffmpeg.mjs';
import { hostTarget, isFolderCurrent, recipeOf } from './ffmpeg-release.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const programs = ['ffmpeg', 'ffprobe'];
const files = [
  ...programs,
  'BUILD_INFO.json',
  'NOTICE.txt',
  'ffmpeg-COPYING.LGPLv2.1',
  'ffmpeg-LICENSE.md',
  'svtav1-LICENSE.md',
  'svtav1-PATENTS.md',
  'opus-COPYING',
  'dav1d-COPYING',
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const tool = (file, args) =>
  execFileSync(file, args, { encoding: 'utf8', timeout: 180_000 }).trim();

export function verifyPayload(dir, target, recipe, checkProgram) {
  if (!fs.lstatSync(dir).isDirectory() || !isFolderCurrent(dir, target, recipe, { release: true })) {
    throw new Error('FFmpeg output is missing or uses a different release recipe');
  }
  const checksums = Object.fromEntries(files.map((file) => {
    const source = path.join(dir, file);
    if (!fs.lstatSync(source).isFile()) {
      throw new Error(`Expected a regular FFmpeg release file: ${file}`);
    }
    return [file, sha256(fs.readFileSync(source))];
  }));
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'BUILD_INFO.json'), 'utf8'));
  for (const [name, source] of Object.entries(SOURCES)) {
    if (info.sources?.[name]?.sha256 !== source.sha256) {
      throw new Error(`FFmpeg source checksum differs for ${name}`);
    }
  }
  checkProgram?.(dir);
  return checksums;
}

function main(mode) {
  if (!['restore', 'save'].includes(mode) || process.platform !== 'darwin') {
    throw new Error('Use macos-ci-ffmpeg-cache.mjs restore|save on macOS');
  }
  const target = hostTarget();
  const arch = process.arch === 'x64' ? 'x86_64' : 'arm64';
  const recipe = recipeOf(fs.readFileSync(path.join(here, 'build-ffmpeg.mjs'), 'utf8'));
  const key = sha256(JSON.stringify([
    recipe,
    sha256(fs.readFileSync(path.join(here, 'ffmpeg-release.mjs'))),
    sha256(fs.readFileSync(fileURLToPath(import.meta.url))),
    tool('/usr/bin/xcrun', ['--show-sdk-version']),
    tool('/usr/bin/xcrun', ['clang', '--version']),
  ]));
  const output = path.resolve(here, '../resources/ffmpeg', target);
  const root = path.join(os.homedir(), '.cache', 'qortal-hub-ffmpeg-release', target);
  const entry = path.join(root, key);
  const checkProgram = (dir) => {
    for (const program of programs) {
      const file = path.join(dir, program);
      if (tool('/usr/bin/lipo', ['-archs', file]) !== arch) {
        throw new Error(`Wrong architecture for ${program}`);
      }
    }
  };

  // Copy only the recorded release files, excluding any unexpected entries.
  const copy = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const file of files) {
      fs.copyFileSync(path.join(from, file), path.join(to, file));
    }
    for (const file of programs) fs.chmodSync(path.join(to, file), 0o755);
  };
  const readEntry = () => {
    const saved = JSON.parse(fs.readFileSync(path.join(entry, 'checksums.json'), 'utf8'));
    const actual = verifyPayload(entry, target, recipe);
    if (!files.every((file) => saved[file] === actual[file])) {
      throw new Error('FFmpeg release cache checksum mismatch');
    }
    checkProgram(entry);
    return actual;
  };

  if (mode === 'restore') {
    let expected;
    try {
      expected = readEntry();
    } catch (error) {
      console.info(`FFmpeg release cache miss for ${target}: ${error.message}`);
      return 1;
    }
    fs.rmSync(output, { recursive: true, force: true });
    copy(entry, output);
    const copied = verifyPayload(output, target, recipe, checkProgram);
    if (!files.every((file) => copied[file] === expected[file])) {
      throw new Error('Copied FFmpeg output differs from the verified cache');
    }
    console.info(`Restored verified FFmpeg release binaries for ${target}`);
    return 0;
  }

  const checksums = verifyPayload(output, target, recipe, checkProgram);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const temporary = fs.mkdtempSync(path.join(root, '.staging-'));
  try {
    copy(output, temporary);
    fs.writeFileSync(path.join(temporary, 'checksums.json'), JSON.stringify(checksums));
    try {
      readEntry();
      return 0;
    } catch {
      // A missing or damaged entry is replaced by a verified cold build.
      fs.rmSync(entry, { recursive: true, force: true });
      fs.renameSync(temporary, entry);
    }
    console.info(`Saved verified FFmpeg release binaries for ${target}`);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
