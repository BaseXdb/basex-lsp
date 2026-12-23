# basex-cm6

The editor of the BaseX DBA: CodeMirror 6 with the language support of this repository (`@basex/codemirror-lang-xquery`), built into
one script, `dist/basex-cm6-<version>.js`. The workspace is private and is not published to npm; the built script is available from
[Releases](/../../releases). BaseX takes the script and copies it into the DBA as `basex-cm6.js`. The old DBA bundle is `cm6.js`, which the DBA pages (and basex-help) still load: their includes will name the new file when the editor is integrated.

## Interface

The script sets `window.CM6 = { fromTextArea, EditorView, EditorState, EditorSelection }`, as the DBA expects it. `fromTextArea(textarea, options)`
(see `src/editor.ts`) replaces a textarea by an editor, and returns a handle with `getValue`, `setValue`, `setLanguage`, `historySize`, ...

The option `modules` gives XQuery what it imports (see `XQueryModules` of the package), for go to definition across
files; the handle then has `select(begin, end)` and `refreshModules()`. The DBA passes it in its workspace.

Languages: `xquery`, `xml`, `xml-markdown` (XML whose text is Markdown, with XQuery in fenced blocks, as the pages of the BaseX wiki), `html`, `json`;
any other name is plain text. With `parseErrors`, XQuery marks its errors with the lint of the package (codes of BaseX) and the gutter; XML and
JSON mark the error nodes of their Lezer parse (`src/parse-errors.ts`). `setLanguage` switches the language and these marks.

## Build

```
npm run build:cm6      # dist/basex-cm6-<version>.js
npm run package:cm6    # typecheck, then the same
```

Each release includes `basex-cm6-<version>.js`; its banner holds the notices and the full license texts (MIT, BSD 3-Clause, Apache 2.0), so the script is all that is needed. The banner of the script names the commit of this repository that it was built from
(`+local changes` for a build from a modified working tree) and the time of the build (UTC): that of the commit, or the current time for a modified working tree, so that the script of a commit is always the same: when BaseX takes a new script (into the static files of the DBA), record that commit.
