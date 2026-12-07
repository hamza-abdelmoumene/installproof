#!/usr/bin/env node
'use strict';

const { readFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { parseArgs } = require('node:util');
const { version } = require('../package.json');
const { parseConfig } = require('./config');
const { createReport, demoReport, writeReport } = require('./report');
const { checkDocker, runRoute } = require('./runner');

const HELP = [
  'InstallProof verifies published CLI installs from clean environments.',
  '',
  '  installproof check --expected TAG [--config FILE] [--output DIR] [--verbose]',
  '  installproof validate --expected TAG [--config FILE]',
  '  installproof demo [--output DIR]',
  '  installproof --version',
  '',
  'Defaults: installproof.json and installproof-report.',
].join('\n');

async function main(args = process.argv.slice(2)) {
  if (args.length === 0 || args.includes('--help')) {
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
    if (!['check', 'validate', 'demo'].includes(mode)) throw new Error('Unknown command: ' + mode);
    const options = {};
    if (mode !== 'demo') {
      options.config = { type: 'string', default: 'installproof.json' };
      options.expected = { type: 'string' };
    }
    if (mode !== 'validate') options.output = { type: 'string', default: 'installproof-report' };
    if (mode === 'check') options.verbose = { type: 'boolean' };
    const { values } = parseArgs({ args: flags, options });
    const output = values.output === undefined ? undefined : resolve(values.output);
    if (mode === 'demo') {
      writeReport(output, demoReport());
      console.log('Sample report: ' + join(output, 'index.html'));
      return 0;
    }
    if (!values.expected) throw new Error('--expected is required.');
    const config = parseConfig(JSON.parse(readFileSync(values.config, 'utf8')), values.expected);
    if (mode === 'validate') {
      console.log('Configuration valid (' + config.routes.length + ' routes).');
      return 0;
    }
    checkDocker();
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    const routes = [];
    for (const route of config.routes) {
      console.log('Checking ' + route.id + ' (' + route.kind + ')...');
      const result = await runRoute(route, values.expected, { verbose: values.verbose, signal: abort.signal });
      routes.push(result);
      console.log('  ' + result.status + (result.observed ? ' (' + result.observed + ')' : ''));
    }
    const report = createReport(config.project, values.expected, routes);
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
module.exports = { main };
