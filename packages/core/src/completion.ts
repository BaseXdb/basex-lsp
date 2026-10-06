import { XQuery } from './parser/XQuery.ts';
import { NAMESPACES } from './builtins.ts';
import { builtinsIn, declaredSignature, documentationOf, signatureOf } from './functions.ts';
import type { Analysis, Declaration, Occurrence } from './model.ts';

/** A proposal: what to show, and the text that replaces the word at the offset. */
export interface Completion {
  label: string;
  kind: 'variable' | 'function' | 'keyword';
  signature?: string;   // functions: the signature, laid out for display
  documentation?: string;   // the URL of the documentation of a built-in function
  definition?: { begin: number; end: number };   // a function of the document: the extent of its name
  insert: string;
  parameters?: string[];   // functions: the names of the required parameters, which a call can start with
  sort: string;   // proposals are ordered by this: variables, then functions of the module, built-ins, keywords
}

/** The proposals for the word before an offset, and where that word begins. */
export interface Completions { begin: number; items: Completion[] }

const KEYWORDS = [...new Set(XQuery.Parser.TOKEN.filter(t => /^'[A-Za-z][A-Za-z-]*'$/.test(t)).map(t => t.slice(1, -1)))].sort();

/** The longest text that is parsed to find out what may follow, as that takes time in proportion: about 1 ms per 1000 characters. */
const PROBE_LIMIT = 64_000;

const SUB = String.fromCharCode(26);   // no token starts with it: the lexer fails there

/**
 * The tokens that the parser accepts after a text (as the generated parser names them), or `undefined` if that cannot be told. The parser is made to fail at a
 * character that no token starts with (SUB), which reports the tokens that its state accepts: too many rather than too few, as the
 * states of an LALR parser merge the lookaheads of all their contexts. But a word that is a keyword and also a name (`declare`,
 * `import`, `order`) is read as a name, and the state after it knows nothing of the keywords that may follow, so nothing is told then.
 */
export function expectedTokens(prefix: string): Set<string> | undefined {
  const parser = new XQuery.Parser(prefix + SUB, { reset() {}, terminal() {}, nonterminal() {} });
  try {
    parser.parse_Module();
  } catch (e) {
    if (!(e instanceof XQuery.ParseException)) throw e;
    if (e.getBegin() !== prefix.length || e.getExpected() >= 0) return undefined;   // an error before the end, or one that is no lexical error
    const tokens = new Set(parser.getExpectedTokenSet(e));
    const word = /([A-Za-z][\w.-]*)\s*$/.exec(prefix)?.[1];
    if (word && KEYWORDS.includes(word) && tokens.has("'+'")) return undefined;   // read as a name: an operator may follow
    return tokens;
  }
  return undefined;
}

/**
 * Where to start parsing to find out what may follow at an offset: at the declaration of the prolog that contains it, or behind
 * the last one before it, as every declaration begins a module and what is accepted in it does not depend on those before it.
 */
function probeStart(text: string, declarations: Declaration[], offset: number): number {
  let last: Declaration | undefined;
  for (const d of declarations) if (d.begin < offset && (!last || d.begin > last.begin)) last = d;
  if (!last || offset <= last.end) return last?.begin ?? 0;
  const semicolon = text[last.end - 1] === ';' ? last.end - 1 : text.indexOf(';', last.end);
  return semicolon >= 0 && semicolon < offset ? semicolon + 1 : last.begin;
}

const NAME = '[\\p{L}_][\\p{L}\\p{N}_.\\-]*';
const WORD = new RegExp(`(\\$?)(${NAME})?(:(${NAME})?)?$`, 'u');

/** The name part of a name as written: `local` for `prefix:local`. */
const localOf = (name: string) => name.startsWith('Q{') ? name.slice(name.indexOf('}') + 1) : name.slice(name.lastIndexOf(':') + 1);

/** The name of a parameter in its text, without the `$`: a prefixed or URI-qualified name is kept whole. */
const PARAMETER = new RegExp(`^\\$((?:Q\\{[^}]*\\})?${NAME}(?::${NAME})?)`, 'u');

/**
 * The proposals at an offset: variables in scope after `$`, functions of the module and built-in ones, and keywords. The
 * word before the offset is looked at in the text, as the code around it is mostly incomplete. `masked` are the extents of
 * strings, comments and character data, which are no code. Names after `/`, `@`, `<` and `::` are no functions.
 */
export function completionsAt(text: string, analysis: Analysis, masked: [number, number][], offset: number): Completions | undefined {
  if (masked.some(([b, e]) => b < offset && offset < e)) return undefined;
  const match = WORD.exec(text.slice(Math.max(0, offset - 256), offset));
  if (!match) return undefined;
  const [word, dollar, first, colon, local] = match;
  const begin = offset - word.length;
  if (/[/@<]$/.test(text.slice(0, begin)) || (!first && colon)) return undefined;   // names of nodes, and `::`
  const { names, occurrences, declarations } = analysis;
  const items: Completion[] = [];
  // what may start here, if the parser can tell: no variable where no `$` is accepted, and no function where no name is
  const from = probeStart(text, declarations, begin);
  const expected = begin - from > PROBE_LIMIT ? undefined : expectedTokens(text.slice(from, begin));
  const nameAllowed = !expected || expected.has('NonKeywordQName') || expected.has('URIQualifiedName');

  if (dollar) {
    if (expected && !expected.has("'$'")) return undefined;
    const seen = new Map<string, Occurrence>();
    for (const o of occurrences) {
      if (o.declaration && o.kind === 'variable' && o.scopeBegin <= offset && offset <= o.scopeEnd) seen.set(o.name, o);   // the innermost wins
    }
    const typed = `${first ?? ''}${colon ?? ''}`.toLowerCase();   // variable names may be prefixed: $p:name
    for (const name of seen.keys()) {
      if (name.toLowerCase().includes(typed)) items.push({ label: `$${name}`, kind: 'variable', insert: `$${name}`, sort: '0' });
    }
    return { begin, items };
  }

  const functionDeclarations = declarations.filter(d => d.kind === 'function');
  const parametersOf = (d: Declaration) => {   // the names of the required parameters
    const o = occurrences.find(o => o.declaration && o.kind === 'function' && o.begin === d.nameBegin);
    return (d.parameters ?? []).slice(0, o?.required ?? 0).map(([b, e]) => PARAMETER.exec(d.detail!.slice(b, e))?.[1] ?? 'arg');
  };
  const declared = (label: string, d: Declaration) => items.push({
    label, kind: 'function', signature: declaredSignature({ ...d, name: label }).label, definition: { begin: d.nameBegin, end: d.nameEnd },
    insert: label, parameters: parametersOf(d), sort: '1',
  });
  const builtin = (label: string, b: ReturnType<typeof builtinsIn>[number], sort: string) => items.push({
    label, kind: 'function', signature: signatureOf({ ...b, name: label }).label, documentation: documentationOf(b),
    insert: label, parameters: b.params.slice(0, b.required).map(p => p[0]), sort,
  });
  const use = (name: string): Occurrence => ({ kind: 'function', name, begin: 0, end: 0, declaration: false, target: -1, scopeBegin: 0, scopeEnd: Infinity });

  if (colon) {   // a prefix: the functions of its namespace
    if (!nameAllowed) return undefined;
    const uri = names.namespace(use(`${first}:x`)) ?? NAMESPACES[first!];   // BaseX binds the prefixes of its modules
    if (uri === undefined) return undefined;
    for (const d of functionDeclarations) {
      const o = occurrences.find(o => o.declaration && o.kind === 'function' && o.begin === d.nameBegin);
      if (o && names.namespace(o) === uri) declared(`${first}:${localOf(d.name)}`, d);
    }
    for (const b of builtinsIn(uri)) builtin(`${first}:${localOf(b.name)}`, b, '2');
    return { begin, items: items.filter(i => i.label.toLowerCase().includes(`${first}:${local ?? ''}`.toLowerCase())) };
  }

  const typed = (first ?? '').toLowerCase();
  if (nameAllowed) for (const d of functionDeclarations) declared(d.name, d);
  const unprefixed = names.fallsBackToFn(use('x')) ? NAMESPACES.fn : names.namespace(use('x'));   // where unprefixed calls go
  for (const [prefix, uri] of nameAllowed ? Object.entries(NAMESPACES) : []) {
    for (const b of builtinsIn(uri)) {
      if (uri === unprefixed) builtin(localOf(b.name), b, '2');
      else if (prefix !== 'fn') builtin(b.name, b, '3');
    }
  }
  for (const k of KEYWORDS) if (!expected || expected.has(`'${k}'`)) items.push({ label: k, kind: 'keyword', insert: k, sort: '4' });
  return { begin, items: items.filter(i => i.label.toLowerCase().includes(typed)) };
}
