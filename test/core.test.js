'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseConfig } = require('../src/config');
const { classify, dockerArgs } = require('../src/runner');
const { createReport, demoReport, renderBadge, renderHtml, renderJunit, renderSummary } = require('../src/report');
const { appendHistory, loadHistory } = require('../src/history');
const { detectAssets, detectManifests } = require('../src/init');
const { pool } = require('../src/runner');
const { parseDuration } = require('../src/cli');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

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
  assert.throws(() => config([{ ...route, source: 'https://example.com/example.rar' }]), /archiveMember/);
  for (const suffix of ['tgz', 'tar.xz', 'zip']) {
    assert.ok(config([{ ...route, source: 'https://example.com/example.' + suffix }]));
  }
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
  assert.deepEqual(args.slice(-9), [
    'pipx', 'example-cli', 'example', '', 'stdout', '', '', 'literal arg', '$(printf hello)',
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

test('npm, crates.io, and AppImage routes accept their own naming rules', () => {
  const parsed = config([
    { id: 'npm', kind: 'npm', source: '@scope/tool', command: 'tool' },
    { id: 'crates', kind: 'cargo', source: 'my_tool', command: 'tool' },
    { id: 'image', kind: 'appimage', command: 'tool', systemPackages: ['libgl1', 'libstdc++6'],
      source: 'https://example.com/{tag}/tool-{version}.AppImage' },
  ]).routes;
  assert.match(parsed[2].source, /\/v1\.4\.0\/tool-1\.4\.0\.AppImage$/);
  assert.equal(dockerArgs(parsed[2], 'name', 'script').at(-2), 'libgl1 libstdc++6');
  for (const [kind, source] of [['npm', '@scope'], ['npm', '../x'], ['npm', '--prefix'], ['cargo', '--git'],
    ['cargo', '1x'], ['npm', 'https://example.com/x.tgz']]) {
    assert.throws(() => config([{ id: 'x', kind, source, command: 'x' }]), /package name/, source);
  }
});

test('extra packages are plain names on the routes that use them', () => {
  const aur = { id: 'aur', kind: 'aur', source: 'tool', command: 'tool', aurDepends: ['python-dep'] };
  const [route] = config([aur]).routes;
  assert.equal(dockerArgs(route, 'name', 'script').at(-2), 'python-dep');
  assert.throws(() => config([{ ...aur, aurDepends: ['a b'] }]), /aurDepends/);
  assert.throws(() => config([{ ...aur, aurDepends: ['-x'] }]), /aurDepends/);
  assert.throws(() => config([{ ...aur, aurDepends: 'python-dep' }]), /aurDepends/);
  assert.throws(() => config([{ ...aur, systemPackages: ['curl'] }]), /systemPackages/);
  assert.throws(() => config([pipx({ aurDepends: ['x'] })]), /aurDepends/);
  assert.throws(() => config([pipx({ systemPackages: ['$(id)'] })]), /systemPackages/);
});

test('JUnit output counts failures and escapes text', () => {
  const xml = renderJunit(createReport('A & "B"', 'v1.4.0', demoReport().routes));
  assert.match(xml, /tests="3" failures="2"/);
  assert.match(xml, /InstallProof A &amp; &quot;B&quot; v1\.4\.0/);
  assert.match(xml, /<failure type="version-mismatch" message="Version mismatch\. Expected v1\.4\.0, observed 1\.3\.2\./);
});

test('history grows by one check, stays bounded, and ignores foreign data', async context => {
  const directory = mkdtempSync(join(tmpdir(), 'installproof-history-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'history.json');
  assert.deepEqual(await loadHistory(path), []);
  writeFileSync(path, JSON.stringify({ checks: [
    { checkedAt: '2026-01-01T00:00:00Z', expected: 'v1', routes: { ok: 'passed', '<b>': 'passed', bad: 'nope' } },
    { checkedAt: 'yesterday', expected: 'v1', routes: {} }, null, 7,
  ] }));
  const loaded = await loadHistory(path);
  assert.deepEqual(loaded, [{ checkedAt: '2026-01-01T00:00:00.000Z', expected: 'v1', routes: { ok: 'passed' } }]);
  writeFileSync(path, '{');
  await assert.rejects(loadHistory(path), /not valid JSON/);
  let checks = [];
  for (let i = 0; i < 100; i++) checks = appendHistory(checks, demoReport());
  assert.equal(checks.length, 90);
});

test('the report shows past checks only when there are some', () => {
  const report = demoReport();
  assert.match(renderHtml(report), /Last 24 checks/);
  assert.match(renderHtml(report), /class="version-mismatch" title="[\d-]+, v1\.4\.0: Version mismatch"/);
  assert.doesNotMatch(renderHtml(createReport('New', 'v1', report.routes)), /class="history"/);
  assert.equal(JSON.parse(JSON.stringify(report)).history, undefined);
});

test('init reads package manifests and skips what is not a command', context => {
  const directory = mkdtempSync(join(tmpdir(), 'installproof-init-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const put = (name, text) => {
    mkdirSync(join(directory, name, '..'), { recursive: true });
    writeFileSync(join(directory, name), text);
  };
  assert.deepEqual(detectManifests(directory).routes, []);
  put('package.json', '{"name":"private-site","private":true}');
  put('pyproject.toml', '[project]\nname = "lyrics-tool"\n[project.scripts]\nlyricsooo = "x:main"\nother = "y:z"\n');
  put('packaging/aur/PKGBUILD', '# comment\npkgname=lyrics-tool\npkgver=1\n');
  put('packaging/aur-git/PKGBUILD', 'pkgname=lyrics-tool-git\n');
  put('node_modules/x/PKGBUILD', 'pkgname=nope\n');
  assert.deepEqual(detectManifests(directory).routes, [
    { id: 'pypi', kind: 'pipx', source: 'lyrics-tool', command: 'lyricsooo' },
    { id: 'aur', kind: 'aur', source: 'lyrics-tool', command: 'lyricsooo' },
  ]);
  put('Cargo.toml', '[package]\nname = "ripgrep"\n\n[[bin]]\nname = "rg"\n');
  assert.deepEqual(detectManifests(directory).routes[1], { id: 'crates', kind: 'cargo', source: 'ripgrep', command: 'rg' });
});

test('init picks the Linux x86-64 files of a release', () => {
  const names = ['tool-v1.4.0-x86_64.AppImage', 'tool_1.4.0_darwin_amd64', 'tool_1.4.0_linux_arm64',
    'tool_1.4.0_linux_amd64', 'tool_1.4.0_linux_amd64.sha256', 'tool-1.4.0.tar.gz'];
  const routes = detectAssets({ tag_name: 'v1.4.0', assets: names.map(name => ({ name })) }, 'me/tool', 'tool');
  assert.deepEqual(routes.map(route => [route.kind, route.source.split('/').pop()]), [
    ['appimage', 'tool-{tag}-x86_64.AppImage'], ['binary', 'tool_{version}_linux_amd64'],
  ]);
});

test('the pool keeps order and respects its limit', async () => {
  let running = 0;
  let peak = 0;
  const results = await pool([30, 5, 20, 1], 2, async delay => {
    peak = Math.max(peak, ++running);
    await new Promise(done => setTimeout(done, delay));
    running--;
    return delay;
  });
  assert.deepEqual(results, [30, 5, 20, 1]);
  assert.equal(peak, 2);
});

test('durations are explicit about their unit', () => {
  assert.equal(parseDuration('90s'), 90);
  assert.equal(parseDuration('20m'), 1200);
  assert.equal(parseDuration('1h'), 3600);
  for (const bad of ['20', '-5m', '7h', '1.5h', '']) assert.throws(() => parseDuration(bad), /duration/);
});
