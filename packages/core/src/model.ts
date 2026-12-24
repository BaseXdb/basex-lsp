/**
 * The data that the analysis of a module produces and the features of the server use. Positions are offsets into the
 * text, except where lines and columns are said.
 */

import type { Span } from './analysis.ts';

/** Standard LSP semantic token types only, so any client can map them. */
export const tokenTypes = [
  'keyword', 'string', 'number', 'operator', 'comment', 'regexp', 'decorator',
  'variable', 'function', 'method', 'parameter', 'namespace', 'type', 'class', 'property', 'enumMember',
  'macro',   // the delimiters of tags of direct constructors: `<`, `</`, `>`, `/>`, and those of CDATA sections and processing instructions
] as const;
export type TokenType = (typeof tokenTypes)[number];

/** A token of one line, for the semantic tokens of LSP. */
export interface Token { line: number; start: number; length: number; type: TokenType }

/** A syntax error. */
/** A syntax error; `code` is the error code of XQuery if it is not XPST0003. */
export interface ParseError { begin: number; end: number; message: string; code?: string }

/** Lines `startLine..endLine` can be folded; the first line stays visible. */
export interface FoldingRange { startLine: number; endLine: number; kind?: 'comment' }

/** The extent of something foldable. */
export interface Fold { begin: number; end: number; kind: 'region' | 'comment' | 'list' }   // a list: its parentheses are outside of it

/** A literal's extent within the quotes, and its value. */
export interface Literal { begin: number; end: number; text: string }

/** A location hint of `import module ... at "hint"`, with the namespace URI of that import. */
export interface Hint extends Literal { namespace: string }

/** A module import: the extent and value of its namespace URI, and its location hints. */
export interface Import { namespace: Literal; hints: Hint[] }

export type DeclarationKind = 'function' | 'variable' | 'namespace' | 'module' | 'option' | 'type';

/** A declaration of the prolog, for the outline: the whole declaration, and the name within it. */
export interface Declaration {
  kind: DeclarationKind; name: string; detail?: string;
  parameters?: [number, number][];   // functions: the extent of each parameter in `detail`
  begin: number; end: number; nameBegin: number; nameEnd: number;
  implicit?: boolean;   // the constructor function of a record declaration: there is no declaration of its own in the text
  private?: boolean;   // annotated with %private: other modules do not see it
  unknownFields?: boolean;   // types: a record whose inherited fields, and so the parameters of its constructor, are not known here
}

/** A use or declaration of a variable, function or type, as the name's extent; `target` is the index of its declaration. */
export interface Occurrence {
  kind: 'variable' | 'function' | 'type'; name: string; begin: number; end: number; declaration: boolean;
  target: number;
  arity?: number; required?: number;   // functions: arguments of a call, or parameters of a declaration
  keywords?: boolean;   // a call with keyword arguments: its arity does not say which parameters are supplied
  reference?: boolean;   // a function reference `f#2`, not a call
  cast?: 'single' | 'choice';   // types: the target of a cast, or a member of a choice that is one
  incomplete?: boolean;   // a call that is being typed: its arguments are not all there yet
  record?: boolean;   // the declaration of the constructor function of a record: it has the namespace of a type name
  recordType?: boolean;   // the declaration of the type of a record declaration
  unknownArity?: boolean;   // ... whose constructor function is left out, as the fields that it inherits are not known here
  noConstructor?: boolean;   // a `declare type` of a record, map, node or other type for which BaseX has no constructor function
  assumedConstructor?: boolean;   // a `declare type` that depends on a type which is not declared here: it may have none
  scopeBegin: number; scopeEnd: number;   // variables: where a declaration is visible
}

/**
 * A namespace that a direct element declares for itself and what it contains: `xmlns:p="uri"`, or `xmlns="uri"` with the empty prefix.
 * `computed` is the explicit state of a value that is no literal (an enclosed expression): the URI is then not known, and `uri` is empty.
 */
export interface ElementBinding { prefix: string; uri: string; computed: boolean; begin: number; end: number }

/** How the names of a module are expanded into namespace URI and local name, where an enclosing direct element may declare namespaces of its own. */
export interface Names {
  /** The namespace URI of the name of an occurrence, if it has one (and it is known). */
  namespace(o: Occurrence): string | undefined;
  /** Whether the namespace of the name depends on a namespace declaration of an element with a computed value, and so is not known. */
  unknown(o: Occurrence): boolean;
  /** Whether a prefix is bound: predeclared, declared in the prolog, or (if `at`, the extent of the use, is given) by a direct element around it. */
  bound(prefix: string, at?: { begin: number; end: number }): boolean;
  /** Whether a direct element around the extent declares the prefix: for that use, the prolog does not. */
  elementBound(prefix: string, at: { begin: number; end: number }): boolean;
  /** Whether an unprefixed function name falls back to the `fn` namespace: it does unless a default function namespace is declared, even an empty one. */
  fallsBackToFn(o: Occurrence): boolean;
  /** The identity of the name of an occurrence: its kind, namespace URI and local name. */
  key(o: Occurrence): string;
}

/** The analysis of a module. */
export interface Analysis {
  tokens: Token[]; errors: ParseError[]; declarations: Declaration[]; folds: FoldingRange[];
  spans: Span[];   // the coloured spans of the text, in its order, in offsets: what `tokens` has by line, with comments in their whole (they nest)
  open?: number;   // where a comment, string, CDATA section, processing instruction or pragma starts that has no end: it runs to the end of the text
  text: [number, number][];   // the extents of character data in direct constructors, which is not code
  occurrences: Occurrence[];   // sorted by position, with uses resolved to their declarations
  imports: Import[];           // the module imports
  names: Names;                // how the names of the module are expanded
  baseUri?: string;            // the base URI declared in the prolog
  tags: TagPair[];             // the direct elements: the names of their start tags and end tags
  nodeNames: { elements: string[]; attributes: string[] };   // the names of elements and attributes that the module writes, as written, sorted
  warnings: Warning[];         // what is valid but may fail or surprise when evaluated; none if there are syntax errors
  problems: Problem[];         // the static errors that BaseX would report; none if there are syntax errors, as then it reports no others
}

/** The name in the start tag of a direct element, and the one in its end tag, if it has one: the extents of the names. */
export interface TagPair { open: [number, number]; close?: [number, number] }

/** A situation that BaseX accepts when it compiles the query, but that may fail or surprise when the query is evaluated. */
export interface Warning {
  begin: number; end: number; code: string; message: string;
  severity: 'warning' | 'hint';   // a hint is for what is merely superfluous
  unnecessary?: boolean;   // the code is not needed: editors may fade it out
}

/** A static error that BaseX reports for a query before it is evaluated, found without evaluating anything. */
export interface Problem { begin: number; end: number; code: string; message: string }
