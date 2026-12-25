'use strict';

// A rolling record of past checks, kept beside the report. Point --history at the
// published copy and a static status page remembers its own past.

const { readFileSync } = require('node:fs');

const KEEP = 90;
const STATUSES = new Set(['passed', 'version-mismatch', 'install-failed', 'probe-failed', 'timed-out', 'runner-error']);

// Keep only what we would have written ourselves: this file comes from outside.
function clean(data) {
  if (!Array.isArray(data?.checks)) return [];
  return data.checks.filter(check =>
    check && typeof check.expected === 'string' && check.expected.length <= 128 &&
    typeof check.checkedAt === 'string' && !Number.isNaN(Date.parse(check.checkedAt)) &&
    check.routes && typeof check.routes === 'object',
  ).map(check => ({
    checkedAt: new Date(check.checkedAt).toISOString(), expected: check.expected,
    routes: Object.fromEntries(Object.entries(check.routes)
      .filter(([id, status]) => /^[a-z][a-z0-9-]{0,39}$/.test(id) && STATUSES.has(status)).slice(0, 12)),
  })).slice(-KEEP);
}

async function loadHistory(source) {
  if (/^https:\/\//.test(source)) {
    const response = await fetch(source, { signal: AbortSignal.timeout(15_000) });
    // The first run has no published page to read yet.
    if (response.status === 404) return [];
    if (!response.ok) throw new Error('--history returned HTTP ' + response.status + '.');
    return clean(await response.json().catch(() => null));
  }
  let text;
  try {
    text = readFileSync(source, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  try {
    return clean(JSON.parse(text));
  } catch {
    throw new Error('--history is not valid JSON: ' + source);
  }
}

function appendHistory(checks, report) {
  return [...checks, {
    checkedAt: report.checkedAt, expected: report.expected,
    routes: Object.fromEntries(report.routes.map(route => [route.id, route.status])),
  }].slice(-KEEP);
}

module.exports = { appendHistory, loadHistory };
