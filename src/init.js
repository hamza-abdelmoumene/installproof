'use strict';

// Write a starting configuration by looking at how the project is published.

const { readFileSync, readdirSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { basename, join } = require('node:path');
const { NPM_NAME, parseConfig } = require('./config');

const SKIP = new Set(['node_modules', 'target', 'build', 'dist', 'vendor', 'venv']);

function read(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// Just enough TOML for the flat string fields of a package manifest.
function tomlSection(text, name) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(line => line.trim() === '[' + name + ']');
  const values = {};
  if (start < 0) return values;
  for (const line of lines.slice(start + 1)) {
    if (/^\s*\[/.test(line)) break;
    const match = /^\s*"?([A-Za-z0-9_.-]+)"?\s*=\s*(["'])(.*?)\2/.exec(line);
    if (match) values[match[1]] = match[3];
  }
  return values;
}

function find(directory, name, depth = 3) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = entries.some(entry => entry.isFile() && entry.name === name) ? [join(directory, name)] : [];
  if (depth > 0) {
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name)) {
        found.push(...find(join(directory, entry.name), name, depth - 1));
      }
    }
  }
  return found;
}

// Routes the files in the project say it publishes.
function detectManifests(directory) {
  const routes = [];
  let command;

  const pkg = read(join(directory, 'package.json'));
  if (pkg) {
    let data = {};
    try {
      data = JSON.parse(pkg) || {};
    } catch { /* not ours to report: npm will */ }
    const bin = typeof data.bin === 'string' ? basename(String(data.name || '')) : Object.keys(data.bin || {})[0];
    if (bin) {
      command ||= bin;
      if (!data.private && NPM_NAME.test(data.name || '')) {
        routes.push({ id: 'npm', kind: 'npm', source: data.name, command: bin });
      }
    }
  }
  const pyproject = read(join(directory, 'pyproject.toml'));
  if (pyproject) {
    const name = tomlSection(pyproject, 'project').name || tomlSection(pyproject, 'tool.poetry').name;
    const script = Object.keys({ ...tomlSection(pyproject, 'project.scripts'),
      ...tomlSection(pyproject, 'tool.poetry.scripts') })[0];
    if (name && script) {
      command ||= script;
      routes.push({ id: 'pypi', kind: 'pipx', source: name, command: script });
    }
  }
  const cargo = read(join(directory, 'Cargo.toml'));
  if (cargo) {
    const name = tomlSection(cargo, 'package').name;
    if (name) {
      const bin = tomlSection(cargo, '[bin]').name || name;
      command ||= bin;
      routes.push({ id: 'crates', kind: 'cargo', source: name, command: bin });
    }
  }
  const aur = new Set();
  for (const path of find(directory, 'PKGBUILD')) {
    const name = /^pkg(?:base|name)=\(?["']?([a-z0-9][a-z0-9@._+-]*)/m.exec(read(path) || '')?.[1];
    // A -git package reports a commit, not the release being verified.
    if (name && !name.endsWith('-git')) aur.add(name);
  }
  for (const name of aur) {
    routes.push({ id: aur.size > 1 ? 'aur-' + name.replace(/[^a-z0-9]+/g, '-') : 'aur', kind: 'aur',
      source: name, command: command || name.replace(/-bin$/, '') });
  }
  return { routes, command: command || [...aur][0]?.replace(/-bin$/, '') };
}

function githubRepository(directory) {
  const remote = spawnSync('git', ['-C', directory, 'remote', 'get-url', 'origin'], { encoding: 'utf8' });
  return /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?\s*$/.exec(remote.stdout || '')?.[1];
}

const OTHER = /darwin|macos|osx|apple|windows|win(?:32|64)|\.exe|arm|aarch64|i[36]86|386|riscv|ppc|s390|freebsd|musl-?dev/i;

// Release files that run on Linux x86-64, as {tag} / {version} templates.
function detectAssets(release, repository, command) {
  const tag = release.tag_name;
  const version = tag.replace(/^v/, '');
  const routes = [];
  for (const { name } of release.assets || []) {
    if (OTHER.test(name) || !/^[\w.+-]+$/.test(name)) continue;
    const template = name.replaceAll(tag, '{tag}').replaceAll(version, '{version}');
    const source = 'https://github.com/' + repository + '/releases/download/{tag}/' + template;
    if (/\.AppImage$/i.test(name) && !routes.some(route => route.kind === 'appimage')) {
      routes.push({ id: 'appimage', kind: 'appimage', source, command });
    } else if (/linux/i.test(name) && /(?:x86[_-]?64|amd64|x64)$/i.test(name) &&
               !routes.some(route => route.kind === 'binary')) {
      routes.push({ id: 'linux-binary', kind: 'binary', source, command });
    }
  }
  return routes;
}

const REGISTRY = {
  npm: source => 'https://registry.npmjs.org/' + source.replace('/', '%2f'),
  pipx: source => 'https://pypi.org/pypi/' + source + '/json',
  cargo: source => 'https://crates.io/api/v1/crates/' + source,
  aur: source => 'https://aur.archlinux.org/rpc/v5/info/' + encodeURIComponent(source),
};

// false only when the registry says it has no such package; unknown counts as yes.
async function isPublished(route, get) {
  const url = REGISTRY[route.kind]?.(route.source);
  if (!url) return true;
  const { status, data } = await get(url);
  if (route.kind === 'aur') return data?.resultcount !== 0;
  return status !== 404;
}

async function httpGet(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000),
      headers: { accept: 'application/json', 'user-agent': 'installproof' } });
    return { status: response.status, data: response.ok ? await response.json() : null };
  } catch {
    return { status: 0, data: null };
  }
}

async function detect(directory, get = httpGet) {
  const notes = [];
  const { routes: candidates, command } = detectManifests(directory);
  const repository = githubRepository(directory);
  const routes = [];
  for (const route of candidates) {
    if (await isPublished(route, get)) routes.push(route);
    else notes.push('Skipped ' + route.kind + ' ' + route.source + ': not published yet.');
  }
  if (repository) {
    const { data } = await get('https://api.github.com/repos/' + repository + '/releases/latest');
    const assets = data?.tag_name ? detectAssets(data, repository, command || basename(repository)) : [];
    if (assets.some(route => route.kind === 'appimage')) {
      notes.push('An AppImage may need libraries every desktop has; list them in systemPackages if its check fails.');
    }
    routes.push(...assets);
  }
  if (!routes.length) return { config: null, notes };
  const project = repository ? basename(repository) : command || basename(directory);
  const config = { project, routes: routes.slice(0, 12) };
  parseConfig(config, 'v1.0.0');   // never hand out a file that check would refuse
  return { config, notes };
}

module.exports = { detect, detectAssets, detectManifests };
