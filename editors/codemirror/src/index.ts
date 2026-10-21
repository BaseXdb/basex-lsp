import { defaultHighlightStyle, LanguageSupport, syntaxHighlighting, type Language } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import { analysisField, analysisLimit, DEFAULT_LIMIT } from './analysis.ts';
import { completion, completionSource } from './completion.ts';
import { closers, indentation } from './editing.ts';
import { folding } from './fold.ts';
import { highlighting } from './highlight.ts';
import { hover } from './hover.ts';
import { createEmbedded } from './embedded.ts';
import { createLanguage } from './language.ts';
import { lint } from './lint.ts';
import { navigation } from './navigation.ts';
import { signatureHelp } from './signature.ts';

/** The features of the language support; all are on by default. */
export interface XQueryConfig {
  /**
   * The longest document, in characters, that is analyzed. The analysis is made again at every change, and takes time in proportion
   * to the length: about 0.4 s for 975,000 characters. A longer document has no colours, no marks and no completion, and one
   * information that says so. `Infinity` analyzes every document; the default is 1,000,000.
   */
  maxAnalysisLength?: number;
  /**
   * Colours the tokens with the default highlight style of CodeMirror, where the editor has no style of its own: a style that the
   * editor adds (or that `basicSetup` brings, as a fallback as well) is used instead. Without a style, there are only the classes `cm-xq-<type>`.
   */
  defaultStyle?: boolean;
  /** Marks syntax errors (needs the extension of `@codemirror/lint` to show them, e.g. in the gutter). */
  lint?: boolean;
  /** Proposes variables, functions and keywords (needs `autocompletion()` of `@codemirror/autocomplete`). */
  completion?: boolean;
  /** Shows the signature of a function when hovering over a call. */
  hover?: boolean;
  /** Shows the signature of a function while its arguments are written, with the current parameter marked. */
  signatureHelp?: boolean;
  /** Marks the uses of the name at the cursor (or the other tag of an element), and goes to the definition with F12 or Ctrl-click. */
  navigation?: boolean;
}

/** A declaration of the prolog of a document: a function, a variable, a namespace, a module, an option or a type. */
export interface XQueryDeclaration {
  kind: 'function' | 'variable' | 'namespace' | 'module' | 'option' | 'type';
  name: string;
  /** A function: its parameters and result type, as written. A namespace: its URI. */
  detail?: string;
  /** The extent of the name in the document. */
  nameBegin: number;
  nameEnd: number;
}

/** The declarations of the prolog of the document, in text order, for an outline; empty if the state has no `xquery()`. */
export function xqueryOutline(state: EditorState): XQueryDeclaration[] {
  const analysis = state.field(analysisField, false);
  return analysis ? analysis.declarations.filter(d => !d.implicit).map(({ kind, name, detail, nameBegin, nameEnd }) => ({ kind, name, detail, nameBegin, nameEnd })) : [];
}

/** The options of `xqueryEmbedded()`. */
export interface XQueryEmbeddedConfig {
  /**
   * The text is the text of an XML document, in which the character references are written for `<`, `>`, `&` and the quotes
   * (`$a =&gt; f()`), and these are what the XQuery has: so that the references are replaced for the parser, and the tokens that contain them
   * cover them in the text. Where the text is Markdown without XML, `&gt;` is what it is, and nothing is replaced (the default).
   */
  xmlEntities?: boolean;
}

/**
 * XQuery for use inside of another language, such as the fenced blocks of Markdown: register it as the language of a code block, for
 * example in `markdown({ codeLanguages: [LanguageDescription.of({ name: 'XQuery', alias: ['xquery'], support: xqueryEmbedded() })] })`.
 * The tokens get their colours from the highlight style of the editor, as with `xquery()`, from a shallow tree of the REx parser; the
 * other features of `xquery()` (errors, completion, hover, ...) are not part of it, as they work on a whole document.
 */
export function xqueryEmbedded(config: XQueryEmbeddedConfig = {}): LanguageSupport {
  return createEmbedded(!!config.xmlEntities);
}

/** The XQuery language: its data (comment syntax, brackets) for the extensions that ask for it. */
export const xqueryLanguage: Language = createLanguage();

/**
 * XQuery support for the dialect of BaseX, from a parser that REx generates from a grammar of XQuery 4.0 with the BaseX
 * extensions (BaseX defines the language, the grammar follows it): colours from the syntax (a name is told from a keyword
 * by where it stands), error marks, folding, completion, hover and signature help for the built-in functions of BaseX and
 * those declared in the document, closers for `(:` and the like.
 */
export function xquery(config: XQueryConfig = {}): LanguageSupport {
  const limit = config.maxAnalysisLength ?? DEFAULT_LIMIT, xq = limit === DEFAULT_LIMIT ? xqueryLanguage : createLanguage(limit);   // its tree is made by the analysis
  const extensions: Extension[] = [analysisLimit.of(limit), highlighting, folding, closers(), indentation];
  if (config.defaultStyle !== false) extensions.push(syntaxHighlighting(defaultHighlightStyle, { fallback: true }));
  if (config.lint !== false) extensions.push(lint);
  if (config.completion !== false) extensions.push(completion, xq.data.of({ autocomplete: completionSource }));
  if (config.hover !== false) extensions.push(hover);
  if (config.signatureHelp !== false) extensions.push(signatureHelp);
  if (config.navigation !== false) extensions.push(navigation);
  return new LanguageSupport(xq, extensions);
}
