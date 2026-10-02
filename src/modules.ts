import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Import, Literal } from './classify.ts';
import { isProvided, repoModule, repositories } from './repository.ts';

/** A location as a URL: a native Windows path, which would look like a URI scheme, or a URI relative to `base`. */
function toUrl(location: string, base?: string | URL): URL {
  return /^[A-Za-z]:[\\/]/.test(location) ? pathToFileURL(location) : new URL(location.replaceAll('\\', '/'), base);
}

/**
 * The URL that a location hint of `import module ... at "hint"` designates, or undefined if it is empty or invalid. As
 * in BaseX, a relative hint is resolved against the base URI of the module, which is the location of the importing
 * document unless the prolog declares another one (itself relative to the document).
 */
function hintUrl(hint: string, documentUri: string, baseUri?: string): URL | undefined {
  if (hint === '') return undefined;   // which would resolve to the base itself
  try {
    return toUrl(hint, baseUri ? toUrl(baseUri, documentUri) : documentUri);
  } catch {
    return undefined;   // not a URI
  }
}

/** The URI of the file that a location hint designates, or undefined if it is not an existing local file. */
export function resolveHint(hint: string, documentUri: string, baseUri?: string): string | undefined {
  const url = hintUrl(hint, documentUri, baseUri);
  try {
    return url?.protocol === 'file:' && statSync(fileURLToPath(url)).isFile() ? url.href : undefined;
  } catch {
    return undefined;   // not a file URL, or no such file
  }
}

/** The places of an import that lead to its module files: its location hints, or its namespace if it has none. */
export const sites = (imported: Import): Literal[] => imported.hints.length ? imported.hints : [imported.namespace];

/**
 * The URI of the module file that a site of an import designates, if there is such a file. Without location hints,
 * BaseX looks in its repository, which is determined by `repositories`, given the configured `repository`.
 */
export function resolveSite(imported: Import, site: Literal, documentUri: string, baseUri?: string, repository?: string): string | undefined {
  if (imported.hints.length) return resolveHint(site.text, documentUri, baseUri);
  const namespace = imported.namespace.text;
  if (isProvided(namespace)) return undefined;
  const file = repoModule(namespace, repositories(documentUri, repository));
  return file ? pathToFileURL(file).href : undefined;
}

/** The URIs of the module files of an import. */
export function importFiles(imported: Import, documentUri: string, baseUri?: string, repository?: string): string[] {
  const files = sites(imported).flatMap(site => resolveSite(imported, site, documentUri, baseUri, repository) ?? []);
  return [...new Set(files)];
}

/** An import for which no module could be found, as XQST0059 demands: the extent of its site, and what to say. */
export interface ModuleProblem extends Literal { severity: 'error' | 'warning' }

/**
 * The imports of a local document for which no module file is found. A location hint that is not an existing local file
 * is an error, as BaseX looks nowhere else. An import without hints is only a warning, as the module may be one that
 * is not looked for here, such as a Java class, or a package of the repository.
 */
export function moduleProblems(imports: Import[], documentUri: string, baseUri?: string, repository?: string): ModuleProblem[] {
  if (!documentUri.startsWith('file:')) return [];
  const problems: ModuleProblem[] = [];
  for (const imported of imports) {
    if (imported.hints.length) {
      for (const hint of imported.hints) {
        // remote hints are not looked at
        if (hintUrl(hint.text, documentUri, baseUri)?.protocol === 'file:' && !resolveHint(hint.text, documentUri, baseUri)) {
          problems.push({ ...hint, text: `Cannot retrieve module: ${hint.text}.`, severity: 'error' });
        }
      }
    } else if (!isProvided(imported.namespace.text) && !resolveSite(imported, imported.namespace, documentUri, baseUri, repository)) {
      const repos = repositories(documentUri, repository), relative = repos.find(r => r.source === 'relative');
      const searched = repos.filter(r => r.source !== 'relative').map(r => r.path);
      const details = [searched.length && `searched: ${searched.join(', ')}`,
        relative && `REPOPATH "${relative.path}" in ${relative.file} is relative to the working directory of BaseX, and not used`].filter(Boolean);
      const where = details.length ? details.join('; ') + (relative ? '; see the setting basex.repository' : '') : 'no repository found, see the setting basex.repository';
      problems.push({ ...imported.namespace, text: `Module not found: ${imported.namespace.text} (${where}).`, severity: 'warning' });
    }
  }
  return problems;
}

/**
 * The text of a module file, decoded as BaseX does: as UTF-16 if the file begins with the byte order mark of one, and
 * as UTF-8 otherwise. An `encoding` in the version declaration is ignored there as well. The byte order mark is dropped.
 */
export function readModule(path: string): string {
  const bytes = readFileSync(path);
  const encoding = bytes[0] === 0xFF && bytes[1] === 0xFE ? 'utf-16le' : bytes[0] === 0xFE && bytes[1] === 0xFF ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding).decode(bytes);
}
