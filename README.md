<img src="media/basex.svg" alt="BaseX" width="96" align="right">

# basex-lsp

An XQuery language server (TypeScript, LSP) with VS Code and Eclipse integrations.

**Colouring is server-driven only.** All colouring comes from LSP semantic tokens (`textDocument/semanticTokens/full`), using standard token types
only, so any LSP client can use the server.

`syntaxes/xquery.tmLanguage.json` is a deliberately tiny TextMate grammar for VS Code that colours nothing: it only marks
strings, comments and `Q{...}` literals, through `meta.*` scopes that themes ignore, so that bracket matching and
auto-closing skip them. Without it, VS Code counts brackets inside strings and comments. Its known weak spot is XML
content: an apostrophe in element text (`<p>it's</p>`) starts a "string" up to the next apostrophe, which affects
only bracket matching, not colours.

The tokens come from a REx-generated GLALR parser for the BaseX XQuery 4.0 grammar. `src/classify.ts` turns its
bottom-up events into token types: terminals give keywords, operators, literals; the completion of nonterminals such
as `QName`, `VarRef` or `FunctionCall` turns names (including keywords used as names) into variables, functions, types,
... Comments are not reported by the parser and are recovered from the gaps between tokens. After a syntax error the
parser is restarted at the error position (or behind the offending token), so the rest of the file stays highlighted.

| File | Role |
| --- | --- |
| `src/server.ts` | LSP server (stdio/IPC), full document sync; semantic tokens, diagnostics, document symbols, folding ranges, go to definition, references, document links |
| `src/navigate.ts` | resolves uses of variables, functions and types to their declarations within a module, by namespace URI and local name |
| `src/modules.ts` | finds the files of module imports (location hints relative to the document or `declare base-uri`, or the repo), and reports imports without a module |
| `src/imports.ts` | finds the declaration of a name in the modules of its imports |
| `src/repository.ts` | the repositories of BaseX (setting, `.basex`, nearest `repo`), its rule for the file of a namespace, and the modules BaseX provides |
| `src/tokenizer.ts` | text → tokens (runs the parser, restarts after errors, adds comments) |
| `src/classify.ts` | parser events → token types, and the declarations of the prolog (outline) |
| `src/parser/XQuery.ts` | generated parser (do not edit; see below) |
| `grammar/` | the EBNF grammar, copied from the REx repository |
| `src/client.ts` | VS Code client, launches the server |
| `eclipse/` | Eclipse plugin: file type, empty TM4E grammar, and LSP4E launcher |
| `language-configuration.json` | comments, brackets, auto-closing (VS Code and Eclipse) |
| `syntaxes/` | the tiny string/comment grammar described above |

## Commands

```
npm install
npm run build        # bundle client and server into out/
npm run typecheck
npm test             # build + tokenizer and LSP lifecycle tests
npm run package      # typecheck + build + dist/basex-lsp-<version>.vsix
npm run install:code # package, then install the .vsix into VS Code (default profile)
npm run package:eclipse # typecheck + build + Eclipse plugin jar (requires ECLIPSE_HOME and JDK)
npm run grammar:update    # fetch the grammar from the REx repository, then regenerate the parser
npm run grammar:generate  # regenerate src/parser/XQuery.ts only
```

- **Parser generation** needs REx (`rex` on the PATH, or set `REX`). The generated parser is committed, so
  building, testing and packaging do not need it. `scripts/grammar.mjs` runs `rex -glalr 1 -tree -typescript`;
  the output is used as generated.
- **Launch:** open the folder in VS Code and press F5 (Ctrl+F5 to skip the debugger); `sample.xq` opens.
- **Install:** `code --install-extension dist/basex-lsp-<version>.vsix --force`, then reload the window.
- **Versions:** `package.json` holds the version, `x.y.z-SNAPSHOT` during development and `x.y.z` for a release (drop
  the suffix, then tag). The `.vsix` carries it as it is. The Eclipse plugin maps it as Tycho does: its manifest has
  `x.y.z.qualifier`, and a snapshot gets the UTC build time as qualifier (`0.1.0.202610020950`), or `$BUILD_QUALIFIER`
  if set, a release has none. A new version in `package.json` also needs the new base in `eclipse/META-INF/MANIFEST.MF`.
  The VS Code Marketplace does not accept `-SNAPSHOT`; publishing pre-releases there would need plain `x.y.z` numbers.
- **Other editors:** see below.

On Windows PowerShell with script execution disabled, use `npm.cmd` or another shell.

## Using the server in other editors

The server is plain LSP over stdio. `out/server.js` is one self-contained bundle: it needs Node 20 or later, and
nothing else. Build it with `npm run build`, or take it from the installed VS Code extension
(`~/.vscode/extensions/basex.basex-lsp-<version>/out/server.js`). Start it as

```
node /path/to/out/server.js --stdio
```

(`--node-ipc`, `--socket=<port>` and `--pipe=<name>` work as well.) A client has to provide:

- **Files:** the extensions `.xq .xqm .xqy .xql .xqu .xquery .xpath`, which are those of BaseX, with the language id `xquery`.
- **Semantic tokens:** the server offers `textDocument/semanticTokens/full`, with the standard token types `keyword`,
  `string`, `number`, `operator`, `comment`, `regexp`, `decorator`, `variable`, `function`, `method`, `parameter`,
  `namespace`, `type`, `class`, `property` and `enumMember`, and no modifiers. The colours come from the editor's theme.
  There is no colour grammar to fall back on, so an editor without semantic token support shows plain text.

What the server provides: semantic tokens, syntax error diagnostics (code `XPST0003`), document symbols, folding
ranges, go to definition and find references, document links, and diagnostics for module imports that cannot be
resolved, with full document sync.

Module imports are followed as far as BaseX does it for local files. With location hints (`import module ... at
"file.xqm"`), a hint is a link and go to definition opens its module; a hint that is not an existing local file is an
error (`XQST0059`, "Cannot retrieve module"). Without hints, the module is looked for in the repository of BaseX, by the
path that BaseX derives from the namespace (`http://basex.org/modules/m` becomes `org/basex/modules/m.xqm`), and the
namespace is the link. Modules that BaseX provides itself, and `java:` modules, need no file. Go to definition also finds
functions, variables and types in the modules of the imports, using the unsaved version of a module if it is open; find
references stays within one file. Module files are read as BaseX reads them: as UTF-8, or as UTF-16 if they begin with
a byte order mark, and an `encoding` in the version declaration is ignored, as in BaseX.

**The repository** is the option `REPOPATH` of BaseX, which the server cannot ask a running BaseX for. It is determined in
this order:

1. The setting `basex.repository` (VS Code), or else the environment variable `BASEX_REPOPATH` of the server (for other
   clients, e.g. set before starting Eclipse). If given, it is the only repository; a relative path is taken from the
   folder of the document.
2. The repository of the BaseX home, as BaseX finds it: the nearest folder with a `.basexhome` or `.basex` file above the
   document (BaseX looks from its working directory), or else `~/basex` if that exists. The repository is the option
   `REPOPATH` in the file `.basex` of that home, or else its folder `repo`. A relative `REPOPATH` is not used: BaseX takes
   it from its own working directory, which the server does not know, so the warning below says so, and the repository
   has to be configured. Options set when starting BaseX, such as `-Dorg.basex.path` or `-Dorg.basex.REPOPATH`, are not
   visible either.
3. As a fallback that BaseX itself does not know: the nearest folder `repo` next to the document or above it.

The modules are looked for in these repositories in this order, and the first one that has the module is used. If none
has it, this is only a warning (`XQST0059`, "Module not found") that lists the folders searched, because the module may
be in a package of the repository, on the Java class path, or in a repository that the server does not know. Diagnostics
are refreshed when a document or the setting changes, not when a module file appears.

The server has been tried in VS Code and Eclipse. As an untested starting point, Neovim 0.11 or later:

```lua
vim.filetype.add({ extension = { xq = 'xquery', xqm = 'xquery', xqy = 'xquery', xql = 'xquery',
                                 xqu = 'xquery', xquery = 'xquery', xpath = 'xquery' } })
vim.lsp.config('basex', { cmd = { 'node', '/path/to/out/server.js', '--stdio' }, filetypes = { 'xquery' } })
vim.lsp.enable('basex')
```

Other clients that can run a stdio server (Emacs eglot, Sublime LSP, IntelliJ with LSP4IJ) should
work with the same command and file association. Check whether they support semantic tokens and folding ranges.

## Eclipse

Run `npm run package:eclipse` to build the Eclipse plugin jar. See [eclipse/README.md](eclipse/README.md) for requirements and installation.
