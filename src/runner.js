'use strict';

const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { CHANNELS, VERSION } = require('./config');

const OUTPUT_LIMIT = 4096;
const LOG_LIMIT = 8192;
const FAILURE = {
  20: ['install-failed', 'The package could not be installed or downloaded.'],
  21: ['probe-failed', 'The package did not provide the configured executable.'],
  22: ['probe-failed', 'The version command exited unsuccessfully.'],
  23: ['runner-error', 'The clean environment could not be prepared.'],
  24: ['install-failed', 'The download did not match the configured SHA-256 digest.'],
  25: ['install-failed', 'The archive member could not be extracted as a nonempty file.'],
  26: ['install-failed', 'A package listed in aurDepends could not be built or installed.'],
};

function checkDocker() {
  const check = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
    timeout: 10_000, stdio: 'ignore',
  });
  if (check.status !== 0) throw new Error('Docker is unavailable. Check access with docker info.');
}

function classify(route, expected, { code, output, truncated, timedOut, error }) {
  if (timedOut) return ['timed-out', 'Exceeded ' + route.timeoutSeconds + ' seconds.'];
  if (error) return ['runner-error', 'The Docker client could not start.'];
  if (code !== 0) return FAILURE[code] || ['runner-error', 'Docker exited with status ' + code + '.'];
  if (truncated) return ['probe-failed', 'Version output exceeded 4096 bytes.'];
  let versionOutput;
  try {
    versionOutput = new TextDecoder('utf-8', { fatal: true }).decode(output).trim();
  } catch {
    return ['probe-failed', 'Version output was not valid UTF-8.'];
  }
  const observed = route.versionRegex.exec(versionOutput)?.groups?.version;
  if (!observed || !VERSION.test(observed) || /\s/.test(observed)) {
    return ['probe-failed', 'Version output did not match the configured format.'];
  }
  if (observed.replace(/^v/, '') !== expected.replace(/^v/, '')) {
    return ['version-mismatch', 'Installed and expected versions differ.', observed];
  }
  return ['passed', 'Installed and reported the expected version.', observed];
}

function dockerArgs(route, name, script) {
  const limits = route.kind === 'aur' ? [] : ['--security-opt', 'no-new-privileges:true'];
  return [
    'run', '--rm', '--init', '--name', name, '--platform', 'linux/amd64',
    '--memory', '4g', '--pids-limit', '512', ...limits, CHANNELS[route.kind].image,
    '/bin/bash', '-c', script, 'installproof', route.kind, route.source, route.command,
    route.sha256, route.versionStream, route.archiveMember,
    [...route.aurDepends, ...route.systemPackages].join(' '), ...route.versionArgs,
  ];
}

function collect(command, args, timeout, signal) {
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = Buffer.alloc(0);
    let log = Buffer.alloc(0);
    let error = false;
    let timedOut = false;
    let interrupted = false;
    const abort = () => {
      interrupted = true;
      child.kill('SIGKILL');
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeout * 1000);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    child.stdout.on('data', chunk => {
      const available = OUTPUT_LIMIT + 1 - output.length;
      if (available > 0) output = Buffer.concat([output, chunk.subarray(0, available)]);
    });
    child.stderr.on('data', chunk => {
      log = Buffer.concat([log, chunk]).subarray(-LOG_LIMIT);
    });
    child.on('error', () => { error = true; });
    child.on('close', code => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve({ code, output, log, truncated: output.length > OUTPUT_LIMIT, timedOut, error, interrupted });
    });
  });
}

// Fetching an image is our setup cost, not the package's: do it before the
// route's clock starts, and only once however many routes share the image.
const PULL_TIMEOUT = 900;
const images = new Map();
function ensureImage(image, signal) {
  if (!images.has(image)) {
    images.set(image, (async () => {
      const local = await collect('docker', ['image', 'inspect', '--format', '{{.Id}}', image], 30, signal);
      if (local.code === 0) return true;
      const pull = await collect('docker', ['pull', '--quiet', '--platform', 'linux/amd64', image],
        PULL_TIMEOUT, signal);
      if (pull.code !== 0) images.delete(image);   // let a later attempt try again
      return pull.code === 0;
    })());
  }
  return images.get(image);
}

// Statuses that publishing may still fix: the registry or the AUR catching up.
const RETRYABLE = new Set(['version-mismatch', 'install-failed', 'timed-out', 'runner-error']);

// Run fn over items, at most limit at a time, keeping the results in order.
async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function runRoute(route, expected, { verbose = false, signal } = {}) {
  const script = readFileSync(join(__dirname, 'probe.sh'), 'utf8');
  const name = 'installproof-' + randomUUID();
  if (!await ensureImage(CHANNELS[route.kind].image, signal)) {
    if (signal?.aborted) throw new Error('Check interrupted.');
    return { id: route.id, kind: route.kind, status: 'runner-error',
      detail: 'The container image could not be pulled.', observed: null, seconds: 0 };
  }
  const started = Date.now();
  const result = await collect('docker', dockerArgs(route, name, script), route.timeoutSeconds, signal);
  if (result.timedOut || result.interrupted || result.error) {
    spawnSync('docker', ['rm', '--force', name], { timeout: 10_000, stdio: 'ignore' });
  }
  if (result.interrupted) throw new Error('Check interrupted.');
  if (verbose && result.log.length) {
    const log = result.log.toString('utf8').replaceAll('\r', '').replace(/[^\P{C}\n\t]/gu, '?').trimEnd();
    for (const line of log.split('\n')) console.error('[' + route.id + ' stderr] ' + line);
  }
  const [status, detail, observed = null] = classify(route, expected, result);
  return { id: route.id, kind: route.kind, status, detail, observed,
    seconds: Math.round((Date.now() - started) / 10) / 100 };
}

module.exports = { RETRYABLE, checkDocker, classify, collect, dockerArgs, pool, runRoute };
