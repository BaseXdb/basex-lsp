// The jars that the Eclipse plugin is compiled against when no Eclipse installation is used: what they are, and where they come from.
// scripts/fetch-eclipse-libs.mjs downloads them, and scripts/package-eclipse.mjs uses exactly these files. Every jar is pinned and
// checked, so that a new release cannot change the build without a change here:
//   - LSP4E (it is not on Maven Central): from the repository of the Eclipse release 2026-09, by its SHA-256. Only the launcher
//     class of the plugin is compiled against it, and the API it uses is old and stable. To move to another release, take
//     the jar from the repository of that release (https://download.eclipse.org/releases/<release>/<build>/plugins/) and set the
//     URL and the SHA-256. If Eclipse removes the file one day, the download fails and says so.
//   - core.runtime and equinox.common: from Maven Central, pinned by SHA-256 below. These digests were computed from downloads
//     verified against Maven Central's published SHA-1 checksums; builds need only the JARs, not checksum sidecars.

export const LSP4E = {
  url: 'https://download.eclipse.org/releases/2026-09/202609091000/plugins/org.eclipse.lsp4e_0.19.15.202608181341.jar',
  sha256: '5aed5cf77aaafad9f9918f431b7cc7515ef2ce0505e78b2ed2f26a977a972e66',
};
export const CENTRAL = 'https://repo1.maven.org/maven2/org/eclipse/platform';
export const MAVEN = [
  { id: 'org.eclipse.core.runtime', version: '3.31.100', sha256: 'aa484a9f9ecb6a2575d19d1a73bd943dbc9b2292751f4874109b7ac67fd904a8' },
  { id: 'org.eclipse.equinox.common', version: '3.20.0', sha256: '617c5d7e759276b7e9ed363c56a6714b7f21d4a812d533fcb90e48723cc4c001' },
];

/** The file names of the downloaded jars, by plugin id, as in an Eclipse installation: `<id>_<version>.jar`. */
export const JARS = {
  'org.eclipse.lsp4e': LSP4E.url.slice(LSP4E.url.lastIndexOf('/') + 1),
  ...Object.fromEntries(MAVEN.map(({ id, version }) => [id, `${id}_${version}.jar`])),
};
