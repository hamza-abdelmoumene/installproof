#!/usr/bin/env node
'use strict';

const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { parseArgs } = require('node:util');
const { version } = require('../package.json');
const { parseConfig, validateTag } = require('./config');
const { loadHistory } = require('./history');
const { detect } = require('./init');
const { createReport, demoReport, writeReport } = require('./report');
const { RETRYABLE, checkDocker, pool, runRoute } = require('./runner');

const HELP = [
  'InstallProof verifies published CLI installs from clean environments.',
  '',
  '  installproof init [--config FILE] [--workflow] [--force]',
  '  installproof check [--expected TAG] [options]',
  '  installproof validate [--expected TAG] [--config FILE]',
  '  installproof demo [--output DIR]',
  '  installproof --version',
  '',
  'Options for check:',
  '  --expected TAG    release to look for (default: the latest git tag here)',
  '  --config FILE     default: installproof.json',
  '  --output DIR      default: installproof-report',
  '  --only ID[,ID]    check just these routes',
  '  --jobs N          check up to N routes at once (default: 1)',
  '  --wait DURATION   keep rechecking unverified routes for this long, such as',
  '                    20m or 1h, while registries catch up with the release',
  '  --history SOURCE  add to an earlier history.json (a file or HTTPS URL)',
  '  --verbose         print the end of each install log',
].join('\n');

const RETRY_SECONDS = 60;

function parseDuration(text) {
  const match = /^(\d{1,5})(s|m|h)$/.exec(text);
  const seconds = match ? Number(match[1]) * { s: 1, m: 60, h: 3600 }[match[2]] : NaN;
  if (!(seconds >= 0 && seconds <= 21_600)) {
    throw new Error('--wait takes a duration of up to 6h, such as 90s, 20m, or 1h.');
  }
  return seconds;
}

function parseJobs(text) {
  if (!/^\d{1,2}$/.test(text) || Number(text) < 1 || Number(text) > 12) {
    throw new Error('--jobs takes a number from 1 to 12.');
  }
  return Number(text);
}

function resolveExpected(value) {
  if (value !== undefined) return value;
  const git = spawnSync('git', ['describe', '--tags', '--abbrev=0'], { encoding: 'utf8' });
  const tag = git.status === 0 ? git.stdout.trim() : '';
  if (!tag) throw new Error('--expected is required: there is no git tag here to use instead.');
  validateTag(tag);
  console.log('Expecting ' + tag + ' (the latest git tag).');
  return tag;
}

function selectRoutes(routes, only) {
  if (only === undefined) return routes;
  const ids = new Set(only.split(',').map(id => id.trim()).filter(Boolean));
  const unknown = [...ids].find(id => !routes.some(route => route.id === id));
  if (unknown || !ids.size) {
    throw new Error('--only: no route named ' + JSON.stringify(unknown || only) + '. Configured: ' +
      routes.map(route => route.id).join(', ') + '.');
  }
  return routes.filter(route => ids.has(route.id));
}

function describe(result) {
  return result.id + ': ' + result.status + (result.observed ? ' (' + result.observed + ')' : '') +
    ' in ' + result.seconds + ' s';
}

async function checkRoutes(routes, expected, { jobs, wait, verbose, signal }) {
  const deadline = Date.now() + wait * 1000;
  const results = new Map();
  let pending = routes;
  for (let attempt = 1; ; attempt++) {
    console.log((attempt === 1 ? 'Checking ' : 'Checking again: ') + pending.map(route => route.id).join(', ') + '...');
    await pool(pending, jobs, async route => {
      const result = await runRoute(route, expected, { verbose, signal });
      if (attempt > 1) result.attempts = attempt;
      results.set(route.id, result);
      console.log('  ' + describe(result));
    });
    pending = pending.filter(route => RETRYABLE.has(results.get(route.id).status));
    const left = deadline - Date.now();
    if (!pending.length || left <= 0) break;
    const pause = Math.min(RETRY_SECONDS * 1000, left);
    console.log(pending.length + ' not verified yet. Next try in ' + Math.ceil(pause / 1000) + ' s, giving up in ' +
      Math.ceil(left / 60_000) + ' min.');
    try {
      await sleep(pause, undefined, { signal });
    } catch {
      throw new Error('Check interrupted.');
    }
  }
  return routes.map(route => results.get(route.id));
}

async function init(values) {
  const path = resolve(values.config);
  const workflow = resolve('.github/workflows/installproof.yml');
  const targets = values.workflow ? [path, workflow] : [path];
  const taken = targets.find(target => existsSync(target));
  if (taken && !values.force) throw new Error(taken + ' already exists. Pass --force to replace it.');
  const { config, notes } = await detect(process.cwd());
  for (const note of notes) console.log(note);
  if (!config) {
    throw new Error('Found nothing published here. Looked for package.json, pyproject.toml, Cargo.toml, ' +
      'a PKGBUILD, and GitHub release files. See docs/configuration.md to write the file by hand.');
  }
  writeFileSync(path, JSON.stringify(config, null, 2) + '\n');
  console.log('Wrote ' + path + ':');
  for (const route of config.routes) console.log('  ' + route.id + ' (' + route.kind + ') ' + route.source);
  if (values.workflow) {
    mkdirSync(dirname(workflow), { recursive: true });
    writeFileSync(workflow, readFileSync(join(__dirname, 'workflow.yml'), 'utf8').replaceAll('{{version}}', 'v' + version));
    console.log('Wrote ' + workflow);
  }
  console.log('Next: installproof check --expected YOUR_TAG');
}

const STRING = { type: 'string' };
const FLAG = { type: 'boolean' };
const CONFIG = { type: 'string', default: 'installproof.json' };
const OUTPUT = { type: 'string', default: 'installproof-report' };
const OPTIONS = {
  init: { config: CONFIG, workflow: FLAG, force: FLAG },
  validate: { config: CONFIG, expected: STRING },
  demo: { output: OUTPUT },
  check: { config: CONFIG, expected: STRING, output: OUTPUT, only: STRING, jobs: { type: 'string', default: '1' },
    wait: { type: 'string', default: '0s' }, history: STRING, verbose: FLAG },
};

async function main(args = process.argv.slice(2)) {
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    console.log(HELP);
    return 0;
  }
  if (args.length === 1 && args[0] === '--version') {
    console.log('installproof ' + version);
    return 0;
  }
  const [mode, ...flags] = args;
  const abort = new AbortController();
  const interrupt = () => abort.abort();
  try {
    if (!Object.hasOwn(OPTIONS, mode)) throw new Error('Unknown command: ' + mode);
    const { values } = parseArgs({ args: flags, options: OPTIONS[mode] });
    if (mode === 'init') {
      await init(values);
      return 0;
    }
    const output = values.output === undefined ? undefined : resolve(values.output);
    if (mode === 'demo') {
      writeReport(output, demoReport());
      console.log('Sample report: ' + join(output, 'index.html'));
      return 0;
    }
    const wait = parseDuration(values.wait ?? '0s');
    const jobs = parseJobs(values.jobs ?? '1');
    const expected = resolveExpected(values.expected);
    if (!existsSync(values.config)) {
      throw new Error('No ' + values.config + ' here. Create one with: installproof init');
    }
    const config = parseConfig(JSON.parse(readFileSync(values.config, 'utf8')), expected);
    if (mode === 'validate') {
      console.log('Configuration valid (' + config.routes.length + ' routes).');
      return 0;
    }
    const selected = selectRoutes(config.routes, values.only);
    const history = values.history ? await loadHistory(values.history) : [];
    checkDocker();
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    const routes = await checkRoutes(selected, expected,
      { jobs, wait, verbose: values.verbose, signal: abort.signal });
    const report = createReport(config.project, expected, routes, { history });
    writeReport(output, report);
    console.log(report.passed + '/' + routes.length + ' routes verified. Report: ' + join(output, 'index.html'));
    return report.conclusion === 'pass' ? 0 : 1;
  } catch (error) {
    console.error('installproof: ' + error.message);
    return abort.signal.aborted ? 130 : 2;
  } finally {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
}

if (require.main === module) main().then(code => { process.exitCode = code; });
module.exports = { main, parseDuration };
