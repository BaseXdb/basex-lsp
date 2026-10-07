/** The decoder of the platform: browsers and Node have it, but the core is compiled with neither library. */
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

/**
 * The relative path that BaseX makes of a namespace URI (`Strings.uri2path`): the host name is reversed, so that
 * `http://basex.org/modules/m` becomes `org/basex/modules/m`. It is the path of a module in the repository, and, with its
 * separators as those of packages, the class that a function of the namespace may be a method of.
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
