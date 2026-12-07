'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { closeSync, mkdtempSync, openSync, readFileSync, writeFileSync, mkdirSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { delimiter, join, resolve } = require('node:path');

const CLI = resolve(__dirname, '../src/cli.js');

function setup(context) {
  const directory = mkdtempSync(join(tmpdir(), 'installproof-test-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const output = join(directory, 'report');
  const bin = join(directory, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'docker'), [
    '#!/usr/bin/env bash',
    'case "$1" in',
    '  info) exit 0 ;;',
    "  rm) printf '%s\\n' \"$3\" >> docker-cleanup; exit 0 ;;",
    '  run)',
    '    while [[ "$1" != -c ]]; do shift; done',
    '    shift 3',
    '    if [[ "$2" == slow-package ]]; then exec sleep 20; fi',
    '    case "$1" in',
    "      pipx) printf 'example 1.4.0\\n' ;;",
    "      aur) printf 'example 1.3.2\\n' ;;",
    "      binary) printf 'private diagnostics\\n' >&2; exit 20 ;;",
    '    esac ;;',
    'esac',
    '',
  ].join('\n'), { mode: 0o755 });
  const env = { ...process.env, PATH: bin + delimiter + process.env.PATH };
  const exec = (...args) => {
    const stderrPath = join(directory, 'stderr');
    const stderrFile = openSync(stderrPath, 'w');
    try {
      const result = spawnSync(process.execPath, [CLI, ...args], {
        cwd: directory, env, stdio: ['ignore', 'ignore', stderrFile], timeout: 10_000,
      });
      return { status: result.status, stderr: readFileSync(stderrPath, 'utf8') };
    } finally {
      closeSync(stderrFile);
    }
  };
  const writeConfig = routes => writeFileSync(join(directory, 'installproof.json'), JSON.stringify({
    project: 'Example CLI', routes,
  }));
  return { exec, output, writeConfig };
}

const pypi = { id: 'pypi', kind: 'pipx', command: 'example', source: 'example-cli' };

test('validate and demo work without installing packages', context => {
  const { exec, output, writeConfig } = setup(context);
  writeConfig([pypi]);
  assert.equal(exec('validate', '--expected', 'v1.4.0').status, 0);
  assert.equal(exec('validate', '--expected', 'invalid').status, 2);
  assert.equal(exec('demo', '--output', output).status, 0);
  assert.equal(JSON.parse(readFileSync(join(output, 'report.json'), 'utf8')).demo, true);
});

test('check evaluates every route, writes a report on failure, and keeps raw logs out of reports', context => {
  const { exec, output, writeConfig } = setup(context);
  const routes = [
    pypi,
    { id: 'aur', kind: 'aur', command: 'example', source: 'example-cli' },
    { id: 'binary', kind: 'binary', command: 'example', source: 'https://example.com/bin/{tag}' },
  ];
  writeConfig(routes);
  const result = exec('check', '--expected', 'v1.4.0', '--output', output, '--verbose');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /private diagnostics/);
  const json = readFileSync(join(output, 'report.json'), 'utf8');
  assert.deepEqual(JSON.parse(json).routes.map(route => route.status), [
    'passed', 'version-mismatch', 'install-failed',
  ]);
  assert.doesNotMatch(json + readFileSync(join(output, 'index.html'), 'utf8'), /private diagnostics/);
  assert.match(readFileSync(join(output, 'summary.md'), 'utf8'), /1\/3 routes verified/);
});

test('check returns zero and replaces the report on a subsequent passing check', context => {
  const { exec, output, writeConfig } = setup(context);
  assert.equal(exec('demo', '--output', output).status, 0);
  writeConfig([pypi]);
  const result = exec('check', '--expected', 'v1.4.0', '--output', output);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(readFileSync(join(output, 'report.json'), 'utf8'));
  assert.equal(report.demo, false);
  assert.equal(report.conclusion, 'pass');
});

test('a timed-out container is removed and the other routes still run', context => {
  const { exec, output, writeConfig } = setup(context);
  writeConfig([
    { ...pypi, id: 'slow', source: 'slow-package', timeoutSeconds: 1 },
    pypi,
  ]);
  const result = exec('check', '--expected', 'v1.4.0', '--output', output);
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(readFileSync(join(output, 'report.json'), 'utf8'));
  assert.deepEqual(report.routes.map(route => route.status), ['timed-out', 'passed']);
  assert.match(readFileSync(join(output, '..', 'docker-cleanup'), 'utf8'), /^installproof-[0-9a-f-]+\n$/);
});
