// Use the engine's resources, not the hardware visible to the outer dev shell.
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function buildLimits(info, env = process.env) {
  const bytes = Number(info.MemTotal ?? info.host?.memTotal);
  const cores = Number(info.NCPU ?? info.host?.cpus);
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 1024 ** 2 ||
    !Number.isSafeInteger(cores) ||
    cores < 1
  )
    throw new Error(
      'Container engine did not report usable CPU and memory limits.'
    );
  // Leave at least a quarter for the VM, daemon and filesystem. Within the
  // container reserve another 2 GiB for the renderer and other build overhead.
  const memoryMiB = Math.min(8192, Math.floor((bytes * 0.75) / 1024 ** 2));
  const requested = env.QORTAL_DOCKER_BUILD_CPUS;
  let cpus = Math.min(
    cores,
    6,
    Math.max(1, Math.floor((memoryMiB - 2048) / 1024))
  );
  if (requested !== undefined && requested !== '') {
    if (
      !/^[1-9][0-9]*$/.test(requested) ||
      !Number.isSafeInteger(Number(requested))
    )
      throw new Error('QORTAL_DOCKER_BUILD_CPUS must be a positive integer.');
    cpus = Number(requested);
    if (cpus > cores)
      throw new Error(
        `QORTAL_DOCKER_BUILD_CPUS exceeds the engine's ${cores} CPUs.`
      );
  }
  return {
    cpus,
    memory: memoryMiB + 'm',
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const input = readFileSync(0, 'utf8').trim();
  if (!input) process.exit(1);
  try {
    const { cpus, memory } = buildLimits(JSON.parse(input));
    console.log(cpus, memory);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
