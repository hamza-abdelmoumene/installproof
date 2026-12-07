'use strict';

const { mkdirSync, mkdtempSync, writeFileSync, renameSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { CHANNELS } = require('./config');

const LABELS = {
  passed: 'Passed', 'version-mismatch': 'Version mismatch', 'install-failed': 'Install failed',
  'probe-failed': 'Probe failed', 'timed-out': 'Timed out', 'runner-error': 'Runner error',
};
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escape(value) {
  return value.replace(/[&<>"']/g, character => ESCAPES[character]);
}

function createReport(project, expected, routes, { demo = false, now = new Date() } = {}) {
  const passed = routes.filter(route => route.status === 'passed').length;
  return {
    schemaVersion: 1, project, expected, checkedAt: now.toISOString(), demo,
    conclusion: passed === routes.length ? 'pass' : 'fail', passed, routes,
  };
}

function renderHtml(report) {
  const project = escape(report.project);
  const resultRows = report.routes.map(route => [
    '<tr><th scope="row">' + escape(route.id) + '<small>' + CHANNELS[route.kind].label + '</small></th>',
    '<td>' + (route.observed ? '<code>' + escape(route.observed) + '</code>' : 'Unavailable') + '</td>',
    '<td><span class="status ' + escape(route.status) + '">' + LABELS[route.status] + '</span>',
    '<small>' + escape(route.detail) + '</small></td><td class="time">' + route.seconds + ' s</td></tr>',
  ].join('')).join('\n');
  const time = report.checkedAt.slice(0, 16).replace('T', ' ') + ' UTC';
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<title>' + project + ' | InstallProof</title>',
    '<style>',
    ':root{color-scheme:light dark;font-family:system-ui,sans-serif;--bg:#edf1f7;--panel:#fff;--ink:#172338;',
    '--muted:#485b74;--line:#d8e1ee;--accent:#245aa3;--ok:#105732;--ok-bg:#e3f4e8;',
    '--warn:#813702;--warn-bg:#fff0d8;--fail:#912b36;--fail-bg:#fcebed}',
    '@media(prefers-color-scheme:dark){:root{--bg:#101725;--panel:#182338;--ink:#f3f7ff;',
    '--muted:#afc0d9;--line:#33435b;--accent:#a9ceff;--ok:#9df4b9;--ok-bg:#143627;',
    '--warn:#ffcf91;--warn-bg:#3c2c17;--fail:#ffaab3;--fail-bg:#442733}}',
    'body{margin:0;background:var(--bg);color:var(--ink)}',
    'main{width:min(56rem,calc(100% - 2rem));margin:clamp(2rem,7vw,6rem) auto}',
    'h1{margin:.25rem 0 1.1rem;line-height:1.08;font-size:clamp(2.2rem,7vw,4.3rem);overflow-wrap:anywhere}',
    'header{margin-bottom:1.6rem}.brand,thead{font-size:.8rem;font-weight:700;letter-spacing:.06em}',
    'dl{display:flex;flex-wrap:wrap;gap:1rem 2rem;margin:0}dt,small,footer,thead{color:var(--muted)}',
    'dt{font-size:.84rem}dd{margin:.25rem 0 0;font-weight:650}code{overflow-wrap:anywhere}',
    '.panel{border:1px solid var(--line);border-radius:.65rem;background:var(--panel);overflow-x:auto}',
    'table{border-collapse:collapse;width:100%;text-align:left}th,td{padding:1rem;vertical-align:top}',
    'tr+tr,tbody{border-top:1px solid var(--line)}small{display:block;font-weight:450;margin-top:.35rem}',
    '.status,.sample{display:inline-block;padding:.25rem .5rem;border-radius:.35rem;font-size:.84rem;',
    'font-weight:650;color:var(--fail);background:var(--fail-bg)}',
    '.passed{color:var(--ok);background:var(--ok-bg)}.version-mismatch,.sample{color:var(--warn);background:var(--warn-bg)}',
    '.sample{margin:0 0 1rem}.time{white-space:nowrap;font-variant-numeric:tabular-nums}',
    'footer{display:flex;flex-wrap:wrap;gap:1rem;margin-top:1rem;font-size:.9rem}a{color:var(--accent)}',
    '@media(max-width:38rem){th,td{padding:.7rem}.time,thead th:last-child{display:none}}',
    '</style></head><body><main>',
    '<header><span class="brand">InstallProof</span><h1>' + project + '</h1><dl>',
    '<div><dt>Expected release</dt><dd><code>' + escape(report.expected) + '</code></dd></div>',
    '<div><dt>Routes verified</dt><dd>' + report.passed + '/' + report.routes.length + '</dd></div>',
    '<div><dt>Checked at</dt><dd><time datetime="' + escape(report.checkedAt) + '">' + time + '</time></dd></div>',
    '</dl></header>',
    report.demo ? '<p class="sample">Illustrative data</p>' : '',
    '<div class="panel" tabindex="0" role="region" aria-label="Install routes"><table><thead><tr>',
    '<th scope="col">Route</th><th scope="col">Observed</th><th scope="col">Result</th>',
    '<th scope="col">Duration</th></tr></thead><tbody>' + resultRows + '</tbody></table></div>',
    '<footer><a href="report.json">Report JSON</a><a href="badge.svg">Status badge</a></footer>',
    '</main></body></html>\n',
  ].join('\n');
}

function renderBadge(report) {
  const label = report.demo ? 'InstallProof demo' : 'InstallProof';
  const checked = report.passed + '/' + report.routes.length + ' verified';
  const color = report.conclusion === 'pass' ? '#146738' : '#934006';
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="212" height="22" role="img">',
    '<title>' + label + ' ' + checked + '</title>',
    '<clipPath id="border"><rect width="212" height="22" rx="4"/></clipPath>',
    '<g clip-path="url(#border)"><rect width="108" height="22" fill="#283449"/>',
    '<rect x="108" width="104" height="22" fill="' + color + '"/></g>',
    '<g fill="#fff" text-anchor="middle" font-family="Verdana,sans-serif" font-size="11">',
    '<text x="54" y="15">' + label + '</text><text x="160" y="15">' + checked + '</text></g></svg>\n',
  ].join('\n');
}

function renderSummary(report) {
  return [
    '## InstallProof' + (report.demo ? ' (illustrative data)' : ''),
    '',
    'Expected release ' + report.expected + '. ' + report.passed + '/' + report.routes.length + ' routes verified.',
    '',
    '| Route | Channel | Observed | Result |',
    '| --- | --- | --- | --- |',
    ...report.routes.map(route => '| ' + route.id + ' | ' + CHANNELS[route.kind].label + ' | ' +
      (route.observed || 'Unavailable') + ' | ' + LABELS[route.status] + ' |'),
    '',
  ].join('\n');
}

function writeReport(directory, report) {
  const output = {
    'report.json': JSON.stringify(report, null, 2) + '\n',
    'index.html': renderHtml(report),
    'badge.svg': renderBadge(report),
    'summary.md': renderSummary(report),
  };
  mkdirSync(directory, { recursive: true });
  const staging = mkdtempSync(join(directory, '.installproof-'));
  try {
    for (const [name, content] of Object.entries(output)) writeFileSync(join(staging, name), content, 'utf8');
    for (const name of Object.keys(output)) renameSync(join(staging, name), join(directory, name));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function demoReport() {
  return createReport('Example CLI', 'v1.4.0', [
    { id: 'pypi', kind: 'pipx', observed: '1.4.0', status: 'passed',
      detail: 'Installed and reported the expected version.', seconds: 8.2 },
    { id: 'aur', kind: 'aur', observed: '1.3.2', status: 'version-mismatch',
      detail: 'Installed and expected versions differ.', seconds: 27.5 },
    { id: 'linux-binary', kind: 'binary', observed: null, status: 'probe-failed',
      detail: 'The version command exited unsuccessfully.', seconds: 3.1 },
  ], { demo: true });
}

module.exports = { createReport, demoReport, renderBadge, renderHtml, renderSummary, writeReport };
