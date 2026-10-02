import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The suffixes of XQuery files, as BaseX defines them (`IO.XQSUFFIXES`): it looks for modules with these in its repository,
 * in this order, and treats such files as XQuery. The files that the editors open with this server are the same; the
 * extensions in package.json and eclipse/plugin.xml are checked against this list by a test.
 */
export const XQUERY_SUFFIXES = ['.xq', '.xqm', '.xqy', '.xql', '.xqu', '.xquery', '.xpath'];

/**
 * The namespaces of the modules that BaseX provides itself, which need no module file: the function libraries of
 * W3C, EXPath and EXQuery, and the modules of BaseX and its web application.
 */
const BUILT_IN = new Set([
  'http://www.w3.org/2005/xpath-functions', 'http://www.w3.org/2005/xpath-functions/map',
  'http://www.w3.org/2005/xpath-functions/array', 'http://www.w3.org/2005/xpath-functions/math',
  ...['binary', 'crypto', 'file', 'http-client'].map(m => `http://expath.org/ns/${m}`),
  ...['request', 'restxq'].map(m => `http://exquery.org/ns/${m}`),
  ...['admin', 'archive', 'cache', 'client', 'convert', 'csv', 'db', 'fetch', 'ft', 'html', 'index', 'inspect', 'job', 'json', 'lazy',
    'proc', 'prof', 'random', 'repo', 'session', 'sessions', 'sql', 'store', 'string', 'unit', 'update', 'user', 'util', 'validate',
    'web', 'webdav', 'ws', 'xquery', 'xslt'].map(m => `http://basex.org/modules/${m}`),
]);

/** Whether BaseX needs no module file for a namespace: it is a built-in module, or a Java class (`java:`). */
export function isProvided(namespace: string): boolean {
  return BUILT_IN.has(namespace) || namespace.startsWith('java:');
}

/**
 * The relative path of the module file of a namespace in a repository, without suffix, by the rule of BaseX
 * (`Strings.uri2path`): the host name is reversed, so that `http://basex.org/modules/m` becomes `org/basex/modules/m`.
 */
export function uriToPath(uri: string): string {
  let path = uri;
  // as java.net.URI, which rejects illegal characters and bad escapes, and decodes what it returns
  if (!/[\s"<>\\^`{|}]|%(?![0-9A-Fa-f]{2})/.test(uri)) {
    // escaped bytes are UTF-8, and what is not valid becomes the replacement character
    const decode = (s: string) => s.replace(/(?:%[0-9A-Fa-f]{2})+/g, run => new TextDecoder().decode(Uint8Array.from(run.slice(1).split('%'), h => parseInt(h, 16))));
    const [, scheme, authority, rest] = /^(?:([A-Za-z][A-Za-z0-9+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)/.exec(uri)!;
    const opaque = scheme && authority === undefined && !rest.startsWith('/') ? uri.slice(scheme.length + 1).split('#')[0] : undefined;
    if (opaque === '') {
      path = uri;   // an opaque URI needs something behind the scheme: not a valid URI
    } else if (opaque !== undefined) {   // the part behind the scheme, up to a fragment
      path = scheme + '/' + decode(opaque).replaceAll(':', '/');
    } else {
      path = authority ? decode(authority).split('.').reverse().map(c => '/' + c).join('') : '';
      path += rest === '' ? '/' : decode(rest).replaceAll('.', '/');
    }
  }
  path = path.replace(/[^\w./]+/g, '-').replace(/\/\/+/g, '/');   // special characters become dashes
  if (path.endsWith('/')) path += 'index';
  return path.startsWith('/') ? path.slice(1) : path;
}

/**
 * A repository that modules are looked up in, and how it was determined. A `relative` one is a value of REPOPATH in the
 * options file `file` that is not an absolute path: BaseX takes it from its working directory, which the server does
 * not know, so it is only reported, and not used.
 */
export interface Repository { path: string; source: 'setting' | 'basex' | 'nearest' | 'relative'; file?: string }

/**
 * The repositories in which BaseX would look for the modules of a document, in the order of trust:
 * 1. the configured repository (the setting), which excludes all others;
 * 2. the repository of BaseX: its option `REPOPATH`, as found in the options file `.basex` of its home directory. The home
 *    is that of the nearest folder with a `.basexhome` or `.basex` file above the document, as BaseX takes it from its
 *    working directory, or else `~/basex` if that exists. Without `REPOPATH` it is the folder `repo` of the home, and a
 *    relative `REPOPATH` is not used, as it is relative to the working directory of BaseX, which is not known;
 * 3. the nearest folder named `repo` next to the document or above it, which BaseX would not know, as a fallback.
 * The server cannot see the options of a running BaseX, such as `-Dorg.basex.path` or `-Dorg.basex.REPOPATH`: for those, the
 * repository has to be configured.
 */
export function repositories(documentUri: string, setting?: string): Repository[] {
  let dir: string;
  try {
    dir = dirname(fileURLToPath(documentUri));
  } catch {
    return setting ? [{ path: setting, source: 'setting' }] : [];   // not a file URI: only an absolute setting makes sense
  }
  if (setting) return [{ path: resolve(dir, setting), source: 'setting' }];

  const found: Repository[] = [];
  const home = baseXHome(dir);
  if (home) found.push(baseXRepository(home));
  const nearest = nearestRepo(dir);
  if (nearest) found.push({ path: nearest, source: 'nearest' });
  return found.filter((r, i) => r.source === 'relative' || found.findIndex(o => o.source !== 'relative' && resolve(o.path) === resolve(r.path)) === i);
}

/** The home directory of BaseX: the nearest folder with a `.basexhome` or `.basex` file above `dir`, or else `~/basex`. */
function baseXHome(dir: string): string | undefined {
  for (let d = dir; ; d = dirname(d)) {
    if (isFile(join(d, '.basexhome')) || isFile(join(d, '.basex'))) return d;
    if (dirname(d) === d) break;
  }
  const home = join(homedir(), 'basex');
  return isDirectory(home) ? home : undefined;
}

/** The repository of a BaseX home: the option `REPOPATH` of its options file, or the folder `repo` of the home. */
function baseXRepository(home: string): Repository {
  const file = join(home, '.basex'), configured = readOption(file, 'REPOPATH');
  if (!configured) return { path: join(home, 'repo'), source: 'basex' };
  return isAbsolute(configured) ? { path: configured, source: 'basex' } : { path: configured, source: 'relative', file };
}

/** The value of a global option in a BaseX options file (lines `NAME = value`; the local options follow a marker). */
function readOption(file: string, name: string): string | undefined {
  try {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.trim())) {
      if (line === '# Local Options') return undefined;
      const eq = line.indexOf('=');
      if (!line.startsWith('#') && eq >= 0 && line.slice(0, eq).trim() === name) return line.slice(eq + 1).trim();
    }
  } catch {
    // no such file
  }
  return undefined;
}

/** The nearest folder named `repo` in a folder or one of its ancestors, if any. */
function nearestRepo(dir: string): string | undefined {
  for (let d = dir; ; d = dirname(d)) {
    const repo = join(d, 'repo');
    if (isDirectory(repo)) return repo;
    if (dirname(d) === d) return undefined;
  }
}

/** The path of the module file of a namespace in the first of the repositories that has one, if there is one. */
export function repoModule(namespace: string, repos: Repository[]): string | undefined {
  const relative = uriToPath(namespace).split('/');
  for (const { path, source } of repos) {
    if (source === 'relative') continue;
    const base = join(path, ...relative);
    const file = XQUERY_SUFFIXES.map(suffix => base + suffix).find(f => isFile(f));
    if (file) return file;
  }
  return undefined;
}

function isDirectory(path: string): boolean {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

function isFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}
