# basex-lsp

An XQuery language server (TypeScript, LSP) plus a thin VS Code extension around it.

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
| `src/server.ts` | LSP server (stdio/IPC), full document sync; semantic tokens, diagnostics, document symbols, folding ranges, go to definition, references |
| `src/navigate.ts` | resolves uses of variables, functions and types to their declarations, within one file |
| `src/tokenizer.ts` | text → tokens (runs the parser, restarts after errors, adds comments) |
| `src/classify.ts` | parser events → token types, and the declarations of the prolog (outline) |
| `src/parser/XQuery.ts` | generated parser (do not edit; see below) |
| `grammar/` | the EBNF grammar, copied from the REx repository |
| `src/client.ts` | VS Code client, launches the server |
| `language-configuration.json` | comments, brackets, auto-closing (VS Code) |
| `syntaxes/` | the tiny string/comment grammar described above |

## Commands

```
npm install
npm run build        # bundle client and server into out/
npm run typecheck
npm test             # build + tokenizer and LSP lifecycle tests
npm run package      # typecheck + build + .vsix
npm run install:code # package, then install the .vsix into VS Code (default profile)
npm run grammar:update    # fetch the grammar from the REx repository, then regenerate the parser
npm run grammar:generate  # regenerate src/parser/XQuery.ts only
```

- **Parser generation** needs REx (`rex` on the PATH, or set `REX`) and Java; the generated parser is committed, so
  building does not. `scripts/grammar.mjs` runs `rex -glalr 1 -tree -typescript` and applies one small patch
  (public `Parser.reset(l, b, e)`), which goes away once the generator provides it.
- **Launch:** open the folder in VS Code and press F5 (Ctrl+F5 to skip the debugger); `sample.xq` opens.
- **Install:** `code --install-extension basex-lsp-0.0.1.vsix --force`, then reload the window.
- **Other editors:** run `node out/server.js --stdio` and map the XQuery extensions to it.
  Colours come from the editor's theme for `keyword` / `string`.

On Windows PowerShell with script execution disabled, use `npm.cmd` or another shell.
