'use strict';

const VERSION = /^v?[0-9][0-9A-Za-z.+_-]{0,127}$/;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
const ROUTE_ID = /^[a-z][a-z0-9-]{0,39}$/;
const DEFAULT_PATTERN = '(?:[^\\r\\n]*?[ \\t])?(?<version>v?[0-9][0-9A-Za-z.+_-]{0,127})';
const CHANNELS = {
  pipx: { label: 'PyPI / pipx', image: 'ubuntu:24.04', timeout: 360 },
  aur: { label: 'Arch AUR', image: 'archlinux:base-devel', timeout: 900 },
  binary: { label: 'Release binary', image: 'ubuntu:24.04', timeout: 360 },
};

function fail(message) {
  throw new Error(message);
}

function validateTag(tag) {
  if (typeof tag !== 'string' || !VERSION.test(tag) || /\s/.test(tag)) {
    fail('Use a plain release tag such as v1.2.3 or 2.0.0-rc.1.');
  }
}

function exactKeys(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(label + ': expected an object.');
  const unknown = Object.keys(value).find(key => !keys.includes(key));
  if (unknown) fail(label + ': unknown field ' + JSON.stringify(unknown) + '.');
}

function binaryUrl(value, tag, label) {
  const url = value.replaceAll('{tag}', tag);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail(label + ': source must be a public HTTPS download URL.');
  }
  if (!/^https:\/\//.test(url) || parsed.protocol !== 'https:' ||
      parsed.username || parsed.password || parsed.port ||
      parsed.pathname === '/' || /[{}?#\\]|[^\x21-\x7e]/.test(url)) {
    fail(label + ': source must be a public HTTPS download URL. {tag} is supported.');
  }
  return url;
}

function parseConfig(data, tag) {
  validateTag(tag);
  exactKeys(data, ['project', 'routes'], 'Configuration');
  if (typeof data.project !== 'string' || !data.project.trim() ||
      data.project.length > 80 || /\p{C}/u.test(data.project)) {
    fail('project must be a printable name of 1 to 80 characters.');
  }
  if (!Array.isArray(data.routes) || data.routes.length < 1 || data.routes.length > 12) {
    fail('Configure between 1 and 12 routes.');
  }
  const ids = new Set();
  const routes = data.routes.map((route, index) => {
    const label = 'Route ' + (index + 1);
    exactKeys(route, ['id', 'kind', 'source', 'command', 'versionArgs', 'versionPattern',
      'versionStream', 'timeoutSeconds', 'sha256', 'archiveMember'], label);
    const { id, kind, command, versionArgs = ['--version'], versionPattern = DEFAULT_PATTERN,
      versionStream = 'stdout', sha256 = '', archiveMember = '' } = route;
    let { source } = route;
    if (typeof id !== 'string' || !ROUTE_ID.test(id) || /\s/.test(id) || ids.has(id)) {
      fail(label + ': id must be a unique lowercase slug.');
    }
    ids.add(id);
    if (typeof kind !== 'string' || !Object.hasOwn(CHANNELS, kind)) {
      fail(label + ': kind must be pipx, aur, or binary.');
    }
    if (typeof source !== 'string' || !source || source.length > 2048) {
      fail(label + ': source is required.');
    }
    if (kind === 'binary') {
      source = binaryUrl(source, tag, label);
    } else {
      const packageName = kind === 'aur' ? /^[a-z0-9][a-z0-9@._+-]*$/ :
        /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
      if (!packageName.test(source) || /\s/.test(source) || source.length > 128) {
        fail(label + ': source must be a plain package name.');
      }
    }
    if (typeof command !== 'string' || !TOKEN.test(command) || /\s/.test(command)) {
      fail(label + ': command must be a bare executable name.');
    }
    if (!Array.isArray(versionArgs) || versionArgs.length > 12 ||
        versionArgs.some(arg => typeof arg !== 'string' || !arg || arg.length > 256 || /\p{C}/u.test(arg))) {
      fail(label + ': versionArgs must be an array of up to 12 printable strings.');
    }
    if (versionStream !== 'stdout' && versionStream !== 'stderr') {
      fail(label + ': versionStream must be stdout or stderr.');
    }
    if (typeof versionPattern !== 'string' || versionPattern.length > 250 ||
        !versionPattern.includes('(?<version>')) {
      fail(label + ': versionPattern needs a named capture group (?<version>...).');
    }
    let versionRegex;
    try {
      versionRegex = new RegExp('^(?:' + versionPattern + ')$');
    } catch (error) {
      fail(label + ': invalid versionPattern: ' + error.message);
    }
    const timeoutSeconds = route.timeoutSeconds === undefined ? CHANNELS[kind].timeout : route.timeoutSeconds;
    if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 1800) {
      fail(label + ': timeoutSeconds must be an integer from 1 to 1800.');
    }
    if (Object.hasOwn(route, 'sha256') &&
        (kind !== 'binary' || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256) ||
         sha256.length !== 64)) {
      fail(label + ': sha256 must be a 64-character hexadecimal digest on a binary route.');
    }
    if (Object.hasOwn(route, 'archiveMember') &&
        (kind !== 'binary' || typeof archiveMember !== 'string' || archiveMember.length > 256 ||
         !source.endsWith('.tar.gz') ||
         !archiveMember.replace(/^\.\//, '').split('/').every(part => TOKEN.test(part) && !/\s/.test(part)))) {
      fail(label + ': archiveMember must name a relative file in a .tar.gz download.');
    }
    if (kind === 'binary' && source.endsWith('.tar.gz') && !archiveMember) {
      fail(label + ': specify archiveMember for a .tar.gz download.');
    }
    return { id, kind, source, command, versionArgs, versionRegex, versionStream,
      timeoutSeconds, sha256, archiveMember };
  });
  return { project: data.project.trim(), routes };
}

module.exports = { CHANNELS, VERSION, parseConfig, validateTag };
