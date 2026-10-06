// The TextMate grammar of the Eclipse plugin is the grammar of the VS Code extension under another scope name. It colours
// nothing (see DEVELOPMENT.md), but marks strings, comments and the code in string templates by scope names that contain
// `string`, `comment` and `meta.embedded`: TM4E derives the token types from these, and the language configuration of the
// editor uses them to not close a delimiter inside a string or a comment.

/** The scope name that the plugin registers the grammar under; another plugin may have the one of VS Code, `source.xquery`. */
export const ECLIPSE_SCOPE = 'source.basex-lsp-xquery';

/** The text of the grammar of VS Code, as the grammar of the Eclipse plugin. */
export function eclipseGrammar(vscodeGrammar) {
  const grammar = JSON.parse(vscodeGrammar);
  if (grammar.scopeName !== 'source.xquery') throw new Error(`Unexpected scope name ${grammar.scopeName}`);
  return JSON.stringify({ ...grammar, scopeName: ECLIPSE_SCOPE }, null, 2) + '\n';
}
