# xquery-lsp

An XQuery language server (TypeScript, LSP) plus a thin VS Code extension around it.

**Highlighting is server-driven only.** There is deliberately no TextMate grammar: all colouring
comes from LSP semantic tokens (`textDocument/semanticTokens/full`), using standard token types
only, so any LSP client can use the server. The tokenizer in `src/tokenizer.ts` is a placeholder.

| File | Role |
| --- | --- |
| `src/server.ts` | LSP server (stdio/IPC), full document sync, semantic tokens |
| `src/tokenizer.ts` | text → tokens |
| `src/client.ts` | VS Code client, launches the server |
| `language-configuration.json` | comments, brackets, auto-closing (VS Code) |

## Commands

```
npm install
npm run build        # bundle client and server into out/
npm run typecheck
npm test             # build + tokenizer and LSP lifecycle tests
npm run package      # typecheck + build + .vsix
```

- **Launch:** open the folder in VS Code and press F5 (Ctrl+F5 to skip the debugger); `sample.xq` opens.
- **Install:** `code --install-extension xquery-lsp-0.0.1.vsix --force`, then reload the window.
- **Other editors:** run `node out/server.js --stdio` and map the XQuery extensions to it.
  Colours come from the editor's theme for `keyword` / `string`.

On Windows PowerShell with script execution disabled, use `npm.cmd` or another shell.
