# basex-lsp <img src="assets/media/basex.svg" alt="BaseX" width="40" align="right">

XQuery language support for **VS Code**, **Eclipse**, **CodeMirror 6** and **Monaco**, from one analysis: a [REx](https://github.com/GuntherRademacher/rex-parser-generator) parser for a grammar of
XQuery 4.0 with the BaseX extensions (full text, update, and the BaseX syntax). BaseX itself defines the language and the
grammar follows it. VS Code and Eclipse get the analysis from a language server (LSP); CodeMirror and Monaco run it in the browser.
*Development (4.0.0-SNAPSHOT).*

## What it does

- **Syntax highlighting** from the parser itself, not from regular expressions: keywords used as names (`<return/>`,
  `$for`) are names, and functions, variables, types, namespaces and attributes are told apart.
- **Syntax errors** with the position, as you type (`XPST0003`), worded as BaseX words them (`packages/core/src/errors.ts` ports the post-processing of its parser; `test/shared/syntax-errors.json` holds the cases that both must agree on).
- **Static errors** that BaseX would report before it runs the query, with its codes, where the text has no syntax error:
  `XPST0008` (undeclared variable), `XPST0017` (unknown function, or one that has another number of arguments), `XPST0051` (unknown type, except in the type annotations of schema-aware element and attribute tests), `XPST0081` (a namespace
  prefix that is not declared), `XQST0034` (a function that is declared twice, which includes the constructor function of a record), `XQST0148` (a field of a record without a default value after one that has it), and `XQST0059` (a module that is not found, see [Modules and the repository](#modules-and-the-repository)).
- **Warnings** for what BaseX accepts, but that may fail or is probably not meant. They carry no code of XQuery, as they are no static errors:
  the context value in the body of a function (`context-value`), which is undefined unless the function is evaluated with a focus; and
  unused variables, functions, types and namespace prefixes (`unused-variable`, `unused-function`, `unused-type`, `unused-namespace`).
  The context value is a warning; what is unused is a hint, which editors may fade out (CodeMirror has the hint level as well).
  What other modules may use is not reported: in a library module, everything that is not `%private`, and in any module a function
  with an annotation of another module (such as `%rest:path`). Parameters, external variables, and variables whose names begin with an
  underscore are not reported either. A prefix counts as used where a name has it, but not in a string (`xs:QName("p:x")`), and a function
  that is only called through `function-lookup` counts as unused.
- **Matching tags**: with the cursor on the name in the start tag or the end tag of a direct element, the name in the other tag is marked
  (document highlights in VS Code and Eclipse).
- **Outline** of the prolog: functions with their signatures, variables, namespaces, imports, options and types.
- **Folding** of blocks, parameter lists, direct elements, comments, pragmas, processing instructions and multi-line strings.
  Typing `<!--`, `<?`, `<![CDATA[` or `` ``[ `` adds the closer (VS Code and Eclipse).
- **Hover** on a function call shows its signature, with a link to the BaseX documentation for a built-in function, or the line where a
  declared function is defined (with the module, if it is imported). A record declaration implies a constructor function of its name, with a parameter for each field that is not static (BaseX does this for every record): it is a declared function in this sense, with the arguments that its defaults allow. Where the display keeps line breaks (the hover, the completion
  information, and the signature help of clients that show them, such as Eclipse and CodeMirror), a signature with three or more parameters, or with two that
  make it longer than 80 characters, has one parameter per line; one with a single parameter always stays on one line. The signature
  help of VS Code (and of the editors that are based on it) shows one line, because it does not show line breaks.
- **Completion** of variables in scope (after `$`), functions of the module, built-in functions (unprefixed for `fn`, prefixed for the
  BaseX modules, and after a prefix those of its namespace) and keywords. What is proposed is what the parser accepts at the cursor, where it
  can tell: keywords, and variables and functions only where a `$` or a name may start (not after a word that is a keyword and a name,
  such as `declare`, and not after a syntax error). The list may be too wide, but not too narrow. Calls are inserted with the required parameters as placeholders.
  The names of elements and attributes that the file writes (in constructors, steps, tests and computed constructors) are proposed where
  the parser accepts a name: elements after `/` and after the `<` of a constructor (not after a `<` that compares), attributes after `@`
  and in a start tag. Nothing is proposed in closing tags or after `::`. Names with a URI in braces (`Q{urn:x}name`) are not collected or proposed yet. Functions of imported modules are not yet.
- **Signature help** while typing the arguments of a call, for declared and built-in functions, with the current parameter marked.
  The call is found in the text, so it works in incomplete code; strings, comments and the character data of direct constructors are skipped as far as the parser has recognized them.
- **Go to definition** and **find references** for variables, functions (by name and number of arguments, with
  default parameters and the arrow operator, and including the constructor functions of records) and types, within a file; go to definition also reaches into the modules
  that a file imports.
- **Rename** of variables, functions and types that the file declares: the declaration and all its uses change, the prefix stays,
  and so do the other arities of a function. For a type, the calls of its constructor function change too (the function that a record implies, or the one of a type that has one argument), and the rename can start at such a call.
  A new name is refused if it is no NCName, if it is taken (also by the constructor function of a type, or by a type for a function, where the numbers of arguments overlap),
  if a variable would capture another one or be captured, if a call that is not renamed (such as one of a built-in function of that name) would
  reach the renamed function, and in a file with syntax errors. A type and a function may share a name if the numbers of arguments of the function and of the constructor of the type are apart: a record constructor takes the numbers of arguments that its fields and their defaults allow, the constructor of another type takes none or one. Namespace prefixes cannot be renamed. In a library module, other files that use a public name are not changed. A rename is refused
  where a direct element declares a namespace with a computed value (`xmlns:p="{ ... }"`), as a name in it might be a use of the name.
- **Namespaces of direct elements** count where they apply: `xmlns:p="uri"` and `xmlns="uri"` (for type names) in a direct element bind the
  names in it (its attributes and content), the innermost one first, so that go to definition, references, rename and the static errors
  and warnings follow the namespace URI and not the prefix text. Declarations of elements inside of attribute values belong to those
  elements. A value that is no literal makes the namespace of the names in it unknown: they are not judged.
- **Module imports**: `import module ... at "file.xqm"` is a link, and a module that cannot be found is reported
  (`XQST0059`). See [Modules and the repository](#modules-and-the-repository).

## Installation

Download packages from [Releases](/../../releases), or build them locally as described in
[DEVELOPMENT.md](DEVELOPMENT.md#packaging).

**VS Code** (1.91 or later): download `basex-lsp-<version>.vsix` from a release
(or build it with `npm run package:vscode`), then in the Extensions view choose *...* → *Install from VSIX...*, or run
`code --install-extension basex-lsp-<version>.vsix`. Reload the window.

**Eclipse**: copy the plugin jar into the `dropins` folder. It needs LSP4E and TM4E, and Node.js 20 or later. See
[editors/eclipse/README.md](editors/eclipse/README.md).

**CodeMirror 6** (web editors): the package `@basex/codemirror-lang-xquery`, built as `dist/basex-codemirror-lang-xquery-<version>.tgz`
with `npm run package:codemirror`, has the same analysis in the browser, without a server. See [editors/codemirror/README.md](editors/codemirror/README.md).

**Monaco** (web editors): the package `@basex/monaco-xquery`, built as `dist/basex-monaco-xquery-<version>.tgz`
with `npm run package:monaco`, has the analysis of single documents in the browser, without a server. See [editors/monaco/README.md](editors/monaco/README.md).

**BaseX DBA**: `dist/basex-cm6-<version>.js`, the editor of the DBA (CodeMirror 6 with this language support), is built with `npm run package:cm6`. See
[editors/basex-cm6/README.md](editors/basex-cm6/README.md).

**Other editors**: see [below](#using-the-server-in-other-editors).

## Settings

| Setting | Meaning |
| --- | --- |
| `basex.repository` (VS Code) | The repository of BaseX, in which modules without a location hint are looked up. Eclipse and other clients use the environment variable `BASEX_REPOPATH` instead. Empty by default: see below. |
| `basex.maxAnalysisLength` (VS Code) | The longest document, in characters, that is analyzed (1,000,000 by default; 0 for no limit): the analysis is made again at every change, and takes about 0.4 s for 975,000 characters. A longer document has no colours, marks or completion, and one information that says so. A module that is imported and too long is not read either, so that its names are not judged. |
| `basex.unusedCode.severity` (VS Code) | How unused variables, functions, types and namespace prefixes are reported: `hint` (the default: faded out in the editor, not listed in the Problems view), `information` or `warning` (faded out as well, and listed in the Problems view). |

## Modules and the repository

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

## Known limits

- Only **local files** are followed; `http:` hints, EXPath packages and Java modules are not.
- **Find references** and **rename** stay within one file.
- **Bracket matching** in VS Code uses a deliberately minimal grammar that only knows strings and comments. An apostrophe
  in the text of a direct element (`<p>it's</p>`) confuses the matching of brackets, not the colours.
- **Static errors** are found from the module alone, and from the modules it imports where they can be read: they are not judged
  where something may come from elsewhere. That is the case for a namespace of a module that cannot be read, for a Java class
  (a namespace that BaseX could take for a class name, as it makes one of every URI: `java:java.util.Random`,
  `de/bottlecaps/Parser`, or `http://lang.java/String` for `java.lang.String`; not one with a hyphen in a package, a digit to start with, or a
  character other than letters, digits and underscores, nor the namespace of the module itself, one that it declares functions or
  types in, one of BaseX, or of an imported module that can be read), and for an imported schema. The built-in functions are those of
  BaseX 13: a function of another version may be reported as unknown. The `context-value` warning is given in the body of a declared function or of an inline function with a signature (a focus function such as `fn { . }` has the focus of its call),
  not for implicit uses of the context value such as `string()`; whether the function is evaluated at all, only BaseX can tell.
- Errors after the first one are shown only after a few lines were read again successfully, so one mistake does not
  produce a cascade of messages.

The server reads only the files that belong to the document and its imports. It makes no network connections and sends
no telemetry.

## Using the server in other editors

The server is plain LSP over stdio. `out/server.js` is one self-contained bundle: it needs Node 20 or later, and
nothing else. Take it from the installed VS Code extension (`~/.vscode/extensions/basex.basex-lsp-<version>/out/server.js`)
or build it as described in [DEVELOPMENT.md](DEVELOPMENT.md). Start it as

```
node /path/to/out/server.js --stdio
```

(`--node-ipc`, `--socket=<port>` and `--pipe=<name>` work as well.) A client has to provide:

- **Files:** the extensions `.xq .xqm .xqy .xql .xqu .xquery .xpath`, which are those of BaseX, with the language id `xquery`.
- **Semantic tokens:** the server offers `textDocument/semanticTokens/full`, with the standard token types `keyword`,
  `string`, `number`, `operator`, `comment`, `regexp`, `decorator`, `variable`, `function`, `method`, `parameter`,
  `namespace`, `type`, `class`, `property`, `enumMember` and `macro` (the delimiters of tags in direct constructors: `<`, `</`, `>`, `/>`, and those
  of CDATA sections and processing instructions), and no modifiers. The colours come from the editor's theme; the VS Code extension maps `macro` to
  the scope `punctuation.definition.tag` and `class` (element names) to `entity.name.tag`, so that tags look as in XML.
  There is no colour grammar to fall back on, so an editor without semantic token support shows plain text.

It provides semantic tokens, diagnostics, document symbols, folding ranges, go to definition, find references, rename, document highlights and
document links, with full document sync. The server has been tried in VS Code and Eclipse. As an untested starting
point, Neovim 0.11 or later:

```lua
vim.filetype.add({ extension = { xq = 'xquery', xqm = 'xquery', xqy = 'xquery', xql = 'xquery',
                                 xqu = 'xquery', xquery = 'xquery', xpath = 'xquery' } })
vim.lsp.config('basex', { cmd = { 'node', '/path/to/out/server.js', '--stdio' }, filetypes = { 'xquery' } })
vim.lsp.enable('basex')
```

Other clients that can run a stdio server (Emacs eglot, Sublime LSP, IntelliJ with LSP4IJ) should
work with the same command and file association. Check whether they support semantic tokens and folding ranges.

## Feedback and development

Questions, problems and ideas: [GitHub issues](/../../issues). How the
project is built, tested and structured: [DEVELOPMENT.md](DEVELOPMENT.md).

## Acknowledgments

AI coding tools were used during the development of this project.

## License

BSD 3-Clause License, see [LICENSE](LICENSE). The parser is generated by REx, and code fragments that originate from REx
are under the Apache License 2.0; the bundles include MIT licensed libraries. See [LICENSES](LICENSES).
