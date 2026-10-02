import { statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** A location as a URL: a native Windows path, which would look like a URI scheme, or a URI relative to `base`. */
function toUrl(location: string, base?: string | URL): URL {
  return /^[A-Za-z]:[\\/]/.test(location) ? pathToFileURL(location) : new URL(location.replaceAll('\\', '/'), base);
}

/**
 * The URI of the file that a location hint of `import module ... at "hint"` designates, or undefined if it is not
 * an existing local file. As in BaseX, a relative hint is resolved against the base URI of the module, which is the
 * location of the importing document unless the prolog declares another one (itself relative to the document).
 */
export function resolveHint(hint: string, documentUri: string, baseUri?: string): string | undefined {
  if (hint === '') return undefined;   // which would resolve to the base itself
  try {
    const url = toUrl(hint, baseUri ? toUrl(baseUri, documentUri) : documentUri);
    return url.protocol === 'file:' && statSync(fileURLToPath(url)).isFile() ? url.href : undefined;
  } catch {
    return undefined;   // not a URI, not a file URL, or no such file
  }
}
