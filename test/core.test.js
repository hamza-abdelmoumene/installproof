'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseConfig } = require('../src/config');
const { classify, dockerArgs } = require('../src/runner');
const { createReport, demoReport, renderBadge, renderHtml, renderSummary } = require('../src/report');

function pipx(overrides = {}) {
  return { id: 'pypi', kind: 'pipx', source: 'example-cli', command: 'example', ...overrides };
}

function config(routes = [pipx()]) {
  return parseConfig({ project: 'Example', routes }, 'v1.4.0');
}

function probe(route, text, extra = {}) {
  return classify(route, 'v1.4.0', { code: 0, output: Buffer.from(text), ...extra });
}

test('configuration expands the release tag and defaults to an exact command array', () => {
  const parsed = config([{
    id: 'binary', kind: 'binary', command: 'example',
    source: 'https://github.com/owner/repo/releases/download/{tag}/example',
  }]).routes[0];
  assert.match(parsed.source, /\/v1\.4\.0\/example$/);
  assert.deepEqual(parsed.versionArgs, ['--version']);
  assert.equal(parsed.versionStream, 'stdout');
});

test('binary routes can extract one explicitly named file from a release archive', () => {
  const route = {
    id: 'binary', kind: 'binary', command: 'example',
    source: 'https://example.com/{tag}/example.tar.gz',
    archiveMember: './example-linux/example',
    versionStream: 'stderr',
  };
  const parsed = config([route]).routes[0];
  assert.equal(parsed.archiveMember, './example-linux/example');
  assert.equal(parsed.versionStream, 'stderr');
  for (const name of ['/absolute', '../example', 'bin/../example', 'bin/*', '']) {
    assert.throws(() => config([{ ...route, archiveMember: name }]), /archiveMember/);
  }
  assert.throws(() => config([{ ...route, source: 'https://example.com/example.zip' }]), /archiveMember/);
  assert.throws(() => config([{ ...route, versionStream: 'combined' }]), /versionStream/);
  const { archiveMember, ...missingMember } = route;
  assert.throws(() => config([missingMember]), /specify archiveMember/);
});

test('configuration rejects unsafe or ambiguous route definitions', () => {
  assert.throws(() => config([pipx({ source: '--index-url' })]), /package name/);
  assert.throws(() => config([pipx({ command: '../example' })]), /bare executable/);
  assert.throws(() => config([pipx({ timeoutSeconds: 0 })]), /integer/);
  assert.throws(() => config([pipx(), pipx()]), /unique/);
  assert.throws(() => config([pipx({ versionPattern: '([0-9.]+)' })]), /named capture/);
  assert.throws(() => config([pipx({ versionPattern: '(?<version>[' })]), /invalid versionPattern/);
  assert.throws(() => config([pipx({ sha256: 'a'.repeat(64) })]), /sha256/);
  assert.throws(() => config([pipx({ kind: 'binary', source: 'https://u:p@example.com/a' })]), /HTTPS/);
  assert.throws(() => config([pipx({ kind: 'binary', source: 'https://example.com/a?secret' })]), /HTTPS/);
});

test('version matching accepts a leading v and distinguishes stale, newer, and prerelease builds', () => {
  const route = config().routes[0];
  assert.equal(probe(route, 'example v1.4.0\n')[0], 'passed');
  assert.equal(probe(route, '1.3.2')[0], 'version-mismatch');
  assert.equal(probe(route, '2.0.0')[0], 'version-mismatch');
  assert.equal(probe(route, '1.4.0-rc.1')[0], 'version-mismatch');
});

test('custom version patterns match the complete response', () => {
  const route = config([pipx({ versionPattern: String.raw`release=(?<version>\d+\.\d+\.\d+) build=\d+` })]).routes[0];
  assert.equal(probe(route, 'release=1.4.0 build=23')[0], 'passed');
  assert.equal(probe(route, 'release=1.4.0 build=23\nextra')[0], 'probe-failed');
});

test('installer, missing command, failed probe, timeout, and Docker errors have distinct results', () => {
  const route = config().routes[0];
  assert.equal(probe(route, '', { code: 20 })[0], 'install-failed');
  assert.equal(probe(route, '', { code: 21 })[0], 'probe-failed');
  assert.match(probe(route, '', { code: 21 })[1], /provide/);
  assert.match(probe(route, '', { code: 22 })[1], /exited/);
  assert.equal(probe(route, '', { code: 23 })[0], 'runner-error');
  assert.match(probe(route, '', { code: 24 })[1], /SHA-256/);
  assert.match(probe(route, '', { code: 25 })[1], /archive member/);
  assert.equal(probe(route, '', { code: 125 })[0], 'runner-error');
  assert.equal(probe(route, '', { timedOut: true })[0], 'timed-out');
  assert.equal(probe(route, '', { truncated: true })[0], 'probe-failed');
  assert.equal(probe(route, '', { output: Buffer.from([0xff]) })[0], 'probe-failed');
});

test('the Docker command supplies inputs as arguments and does not bind host paths', () => {
  const route = config([pipx({ versionArgs: ['literal arg', '$(printf hello)'] })]).routes[0];
  const args = dockerArgs(route, 'test-container', 'probe-script');
  assert.deepEqual(args.slice(-8), [
    'pipx', 'example-cli', 'example', '', 'stdout', '', 'literal arg', '$(printf hello)',
  ]);
  assert.ok(args.includes('no-new-privileges:true'));
  assert.ok(!args.includes('--mount') && !args.includes('--volume') && !args.includes('--env'));
});

test('public reports escape HTML and distinguish illustrative data', () => {
  const demo = demoReport();
  const report = createReport('<script>project</script>', demo.expected, demo.routes);
  const html = renderHtml(report);
  assert.match(html, /&lt;script&gt;project/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(renderHtml(demo), /Illustrative data/);
  assert.match(renderHtml(demo), /aria-labelledby="routes-heading"/);
  assert.match(renderHtml(demo), /Check environment: Linux x86-64/);
  assert.match(renderHtml(demo), /2 routes need attention/);
  assert.match(renderHtml(demo), /class="route version-mismatch">\s*<details open>/);
  assert.equal(renderHtml(demo).match(/<details open>/g).length, 1);
  const healthy = createReport('Healthy CLI', demo.expected, demo.routes.slice(0, 1));
  assert.match(renderHtml(healthy), /All routes verified/);
  assert.doesNotMatch(renderHtml(healthy), /<details open>/);
  assert.match(renderBadge(demo), /1\/3 verified/);
  assert.match(renderSummary(demo), /Version mismatch/);
});
