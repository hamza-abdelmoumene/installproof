'use strict';

const { mkdirSync, mkdtempSync, readFileSync, writeFileSync, renameSync, rmSync } = require('node:fs');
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

function formatSeconds(seconds) {
  return new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(seconds) + ' s';
}

function renderRoute(route, expanded) {
  const observed = route.observed ? '<code>' + escape(route.observed) + '</code>' :
    '<span class="missing-version">Unavailable</span>';
  const channel = CHANNELS[route.kind].label;
  const status = LABELS[route.status];
  return [
    '<li class="route ' + escape(route.status) + '">',
    '<details' + (expanded ? ' open' : '') + '>',
    '  <summary class="route-grid">',
    '    <span class="channel"><span class="channel-mark" aria-hidden="true"></span><span>',
    '      <strong>' + channel + '</strong><span class="route-id">' + escape(route.id) + '</span>',
    '    </span></span>',
    '    <span class="observed"><span class="cell-label">Installed version </span>' + observed + '</span>',
    '    <span class="route-status"><span class="signal" aria-hidden="true"></span>' + status + '</span>',
    '    <span class="route-time"><span class="cell-label">Duration </span>' + formatSeconds(route.seconds) + '</span>',
    '    <span class="chevron" aria-hidden="true"></span>',
    '  </summary>',
    '  <div class="route-detail">',
    '    <span class="eyebrow">Check detail</span>',
    '    <p>' + escape(route.detail) + '</p>',
    '  </div>',
    '</details>',
    '</li>',
  ].join('\n');
}

function renderHtml(report) {
  const project = escape(report.project);
  const time = report.checkedAt.slice(0, 16).replace('T', ' ') + ' UTC';
  const issues = report.routes.length - report.passed;
  const headline = issues === 0 ? 'All routes verified' : issues + (issues === 1 ?
    ' route needs attention' : ' routes need attention');
  const firstIssue = report.routes.findIndex(route => route.status !== 'passed');
  const stylesheet = readFileSync(join(__dirname, 'report.css'), 'utf8');
  return [
    '<!doctype html>',
    '<html lang="en"><head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="theme-color" content="#f4f1ea">',
    '<title>' + project + ' | InstallProof</title>',
    '<style>\n' + stylesheet + '</style>',
    '</head><body>',
    '<header class="topbar">',
    '  <div class="shell topbar-inner">',
    '    <div class="brand"><span class="wordmark" aria-hidden="true"></span>InstallProof</div>',
    '    <nav aria-label="Report exports">',
    '      <a href="report.json">Report JSON</a><a href="badge.svg">Status badge</a>',
    '    </nav>',
    '  </div>',
    '</header>',
    '<main class="shell">',
    '<header class="release">',
    '  <div class="release-heading">',
    '    <div class="release-type"><span class="eyebrow">Release verification</span>',
    report.demo ? '      <span class="sample">Illustrative data</span>' : '',
    '    </div>',
    '    <h1>' + project + '</h1>',
    '    <p class="release-tag"><span>Expected release</span><code>' + escape(report.expected) + '</code></p>',
    '  </div>',
    '  <div class="release-score">',
    '    <div class="score-total"><span class="sr-only">' + report.passed + ' of ' +
      report.routes.length + ' routes verified</span>',
    '      <span aria-hidden="true">' + report.passed + '<span class="score-divider">/</span>' + report.routes.length +
      '</span>',
    '    </div>',
    '    <p class="score-caption">' + headline + '</p>',
    '    <div class="score-track" aria-hidden="true">',
    ...report.routes.map(route => '      <span class="' + escape(route.status) + '"></span>'),
    '    </div>',
    '  </div>',
    '</header>',
    '<div class="run-context">',
    '  <span>Check environment: Linux x86-64</span>',
    '  <span>Checked <time datetime="' + escape(report.checkedAt) + '">' + time + '</time></span>',
    '</div>',
    '<section class="ledger" aria-labelledby="routes-heading">',
    '  <h2 id="routes-heading">Install routes</h2>',
    '  <div class="route-grid ledger-header" aria-hidden="true">',
    '    <span>Channel</span><span>Installed version</span><span>Result</span><span>Duration</span><span></span>',
    '  </div>',
    '  <ul class="routes">',
    ...report.routes.map((route, index) => renderRoute(route, index === firstIssue)),
    '  </ul>',
    '</section>',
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
