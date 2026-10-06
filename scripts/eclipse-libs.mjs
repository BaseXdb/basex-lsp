// The jars that the Eclipse plugin is compiled against when no Eclipse installation is used: what they are, and where they come from.
// scripts/fetch-eclipse-libs.mjs downloads them, and scripts/package-eclipse.mjs uses exactly these files. Every jar is pinned and
// checked, so that a new release cannot change the build without a change here:
//   - LSP4E (it is not on Maven Central): from the repository of the Eclipse release 2026-09, by its SHA-256. Only the launcher
//     class of the plugin is compiled against it, and the API it uses is old and stable. To move to another release, take
//     the jar from the repository of that release (https://download.eclipse.org/releases/<release>/<build>/plugins/) and set the
//     URL and the SHA-256. If Eclipse removes the file one day, the download fails and says so.
//   - core.runtime and equinox.common: from Maven Central, by the SHA-1 that it publishes next to each jar.

export const LSP4E = {
  url: 'https://download.eclipse.org/releases/2026-09/202609091000/plugins/org.eclipse.lsp4e_0.19.15.202608181341.jar',
  sha256: '5aed5cf77aaafad9f9918f431b7cc7515ef2ce0505e78b2ed2f26a977a972e66',
};
export const CENTRAL = 'https://repo1.maven.org/maven2/org/eclipse/platform';
export const MAVEN = [['org.eclipse.core.runtime', '3.31.100'], ['org.eclipse.equinox.common', '3.20.0']];

/** The file names of the downloaded jars, by plugin id, as in an Eclipse installation: `<id>_<version>.jar`. */
export const JARS = {
  'org.eclipse.lsp4e': LSP4E.url.slice(LSP4E.url.lastIndexOf('/') + 1),
  ...Object.fromEntries(MAVEN.map(([id, version]) => [id, `${id}_${version}.jar`])),
};
