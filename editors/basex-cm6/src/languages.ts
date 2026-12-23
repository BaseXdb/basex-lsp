/** The languages that the DBA names, and what each needs: the language support, and the marks of its syntax errors. */
import type { Extension } from '@codemirror/state';
import { html } from '@codemirror/lang-html';
import { json } from '@codemirror/lang-json';
import { xml } from '@codemirror/lang-xml';
import { lintGutter } from '@codemirror/lint';
import { xquery, type XQueryModules } from '@basex/codemirror-lang-xquery';
import { parseErrorLinter } from './parse-errors.ts';
import { xmlMarkdown } from './xml-markdown.ts';

/** Language extension factories, keyed by the name the DBA passes. Any other name (or "text") resolves to no language: plain text. */
const LANGUAGES: Record<string, (parseErrors: boolean, modules?: XQueryModules) => Extension> = {
  // all that the package does for XQuery: the colours and the errors (REx parser), completion, hover, signatures, names; the colours of the
  // default style are those of the theme of the editor (`syntaxHighlighting` of the editor itself)
  xquery: (parseErrors, modules) => xquery({ defaultStyle: false, lint: parseErrors, modules }),
  xml: () => xml(),
  'xml-markdown': () => xmlMarkdown(),
  html: () => html(),
  json: () => json(),
};

/** Resolves a language name to its extension (empty for plain text); `parseErrors` is whether XQuery reports its errors, `modules` gives it its imports. */
export const languageOf = (name?: string, parseErrors = false, modules?: XQueryModules): Extension => (name && LANGUAGES[name]?.(parseErrors, modules)) || [];

/**
 * The marks of the syntax errors of a language, as the gutter and as underlines. XQuery reports its own errors, with those of BaseX (its
 * extension is part of `xquery()`), and needs the gutter only; XML and JSON are parsed by Lezer, whose error nodes are the errors; HTML
 * has none, as its parser accepts what a browser does; plain text has no syntax.
 */
export function diagnosticsOf(name: string | undefined, parseErrors: boolean | undefined): Extension {
  if (!parseErrors) return [];
  if (name === 'xquery') return lintGutter();
  return name === 'xml' || name === 'xml-markdown' || name === 'json' ? [lintGutter(), parseErrorLinter] : [];
}
