# Eclipse target

The plugin registers XQuery files with Eclipse Generic Editor and starts the bundled
language server through LSP4E. All syntax coloring comes from the server. The TM4E grammar is the one of the
VS Code extension (the packaging script copies it under another scope name): it colours nothing, but marks strings and comments,
which TM4E needs to not close a delimiter inside them. The plugin also uses the
shared `language-configuration.json` for comments, brackets, and auto-closing pairs.

## Build and install

Building requires Node.js 22.7 or later (as for the rest of the project, see `DEVELOPMENT.md`) and JDK 21 or later (the plugin's classes are for Java 17, but the compiler has to read the Java 21 class files of LSP4E).
No Eclipse installation is needed: from the repository root, run `npm install`, `npm run eclipse:libs` (it downloads the jars that the
plugin is compiled against, each pinned and checked: LSP4E from the Eclipse release repository, and two platform jars from Maven Central) and `npm run package:eclipse`.
To compile against an Eclipse installation instead, set `ECLIPSE_HOME` to its directory, and skip `eclipse:libs`. The result is
`dist/org.basex.lsp.eclipse_<version>.jar`, where a snapshot version carries the build time
as its last part (`0.1.0.202610020950`; set `BUILD_QUALIFIER` to fix it) and a release has none. The pipeline builds it too (job `package:eclipse`).

Copy the jar into `<ECLIPSE_HOME>/dropins`, remove any older jar of this plugin from there, and restart Eclipse. Open `.xq`, `.xqm`,
`.xqy`, `.xql`, `.xqu`, `.xquery`, or `.xpath` files: the plugin registers its "XQuery Editor", which is the Generic Editor of Eclipse, as
their default. A file that was opened with another editor before keeps it (right-click > Open With). No workspace
LSP launch association or grammar configuration is needed.

To run the plugin, Node.js 20 or later must be available on Eclipse's `PATH`. On macOS and Linux, Eclipse started from
an application launcher may not inherit a shell's Node configuration. In that case,
set `BASEX_LSP_NODE` to the full Node executable path before starting Eclipse.

The repository of BaseX, in which modules without a location hint are looked up, is found as described in the main
README. To configure it, set `BASEX_REPOPATH` to its path before starting Eclipse; the VS Code setting does not exist here.

To uninstall, close Eclipse, remove this plugin jar from `dropins`, and restart.
The packaging script creates a single jar; a p2 update site and bundled Node runtime
are not included.
