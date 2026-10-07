import { uriToPath } from './uri.ts';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Whether BaseX could take a function of a namespace for a Java function: it looks for a class of the name that it makes of the
 * URI, unless the URI starts with `java:`, which names the class. That works for every URI, as the host of `http://lang.java/String`
 * is reversed to a package: `java.lang.String`. As far as can be told without the class path, it is the case if that is a valid class
 * name: the path that `uriToPath` makes of the URI has its slashes and periods as the separators of packages, and a hyphen (which is
 * what any other character has become) is no part of a package name. The last segment is the class, where hyphens only capitalize the
 * letter that follows (`Strings.uriToClasspath`).
 */
export function mayBeJavaClass(uri: string): boolean {
  if (uri === '') return false;   // no namespace: no class
  if (uri.startsWith('java:')) return true;
  const segments = uriToPath(uri).split(/[./]+/);
  const camelCase = segments.pop()!.replace(/-+(.?)/g, (_, c: string) => c.toUpperCase());
  return segments.every(s => IDENTIFIER.test(s)) && IDENTIFIER.test(camelCase);
}
