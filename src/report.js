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

function renderRoute(route) {
  const observed = route.observed ? '<code>' + escape(route.observed) + '</code>' : 'Unavailable';
  return [
    '<li class="route ' + escape(route.status) + '">',
    '  <div><p class="route-id">' + escape(route.id) + '</p><small>' + CHANNELS[route.kind].label + '</small></div>',
    '  <div><small class="meta-label">Version observed</small><p class="version">' + observed + '</p></div>',
    '  <div class="outcome"><span class="result-label">' + LABELS[route.status] + '</span>',
    '  <small class="detail">' + escape(route.detail) + ' <span>Checked in ' + route.seconds + ' s.</span></small></div>',
    '</li>',
  ].join('\n');
}

function renderHtml(report) {
  const project = escape(report.project);
  const time = report.checkedAt.slice(0, 16).replace('T', ' ') + ' UTC';
  const totals = report.passed + ' of ' + report.routes.length;
  const stylesheet = readFileSync(join(__dirname, 'report.css'), 'utf8');
  return [
    '<!doctype html>',
    '<html lang="en"><head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    '<title>' + project + ' | InstallProof</title>',
    '<style>\n' + stylesheet + '</style>',
    '</head><body><main>',
    '<header>',
    '<div><p class="brand">InstallProof</p><h1>' + project + '</h1></div>',
    '<dl class="facts">',
    '  <div class="fact"><dt>Expected release</dt><dd><code>' + escape(report.expected) + '</code></dd></div>',
    '  <div class="fact"><dt>Routes verified</dt><dd>' + totals + '</dd></div>',
    '  <div class="fact"><dt>Last checked</dt><dd><time datetime="' + escape(report.checkedAt) + '">' + time + '</time></dd></div>',
    '</dl>',
    '</header>',
    '<section aria-labelledby="routes-heading">',
    '<div class="content-heading"><h2 id="routes-heading">Install routes</h2>',
    report.demo ? '<p class="sample">Illustrative data</p>' : '',
    '</div>',
    '<ul class="routes">',
    ...report.routes.map(renderRoute),
    '</ul>',
    '</section>',
    '<footer class="footer">',
    '<p>Check environment: Linux x86-64</p>',
    '<ul><li><a href="report.json">Report JSON</a></li><li><a href="badge.svg">Status badge</a></li></ul>',
    '</footer>',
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
