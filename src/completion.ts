import { XQuery } from './parser/XQuery.ts';
import { NAMESPACES } from './builtins.ts';
import { builtinsIn, declaredSignature, documentationOf, signatureOf } from './functions.ts';
import type { Analysis, Declaration, Occurrence } from './model.ts';

/** A proposal: what to show, and the text that replaces the word at the offset (a snippet, if it has `$0`). */
export interface Completion {
  label: string;
  kind: 'variable' | 'function' | 'keyword';
  detail?: string;
  documentation?: string;   // Markdown
  insert: string;
  snippet: boolean;
  sort: string;   // proposals are ordered by this: variables, then functions of the module, built-ins, keywords
}

/** The proposals for the word before an offset, and where that word begins. */
export interface Completions { begin: number; items: Completion[] }

const KEYWORDS = [...new Set(XQuery.Parser.TOKEN.filter(t => /^'[A-Za-z][A-Za-z-]*'$/.test(t)).map(t => t.slice(1, -1)))].sort();

const NAME = '[\\p{L}_][\\p{L}\\p{N}_.\\-]*';
const WORD = new RegExp(`(\\$?)(${NAME})?(:(${NAME})?)?$`, 'u');

/** The name part of a name as written: `local` for `prefix:local`. */
const localOf = (name: string) => name.startsWith('Q{') ? name.slice(name.indexOf('}') + 1) : name.slice(name.lastIndexOf(':') + 1);

/** The name of a parameter in its text, without the `$`: a prefixed or URI-qualified name is kept whole. */
const PARAMETER = new RegExp(`^\\$((?:Q\\{[^}]*\\})?${NAME}(?::${NAME})?)`, 'u');

/** Escapes the characters that have a meaning in a snippet: `$`, `}` and the backslash. */
const escape = (text: string) => text.replace(/[\\$}]/g, '\\$&');

/** Snippet text for a call: the required parameters become placeholders. */
function call(name: string, parameters: string[]): string {
  const placeholders = parameters.map((p, i) => '${' + (i + 1) + ':' + escape('$' + p) + '}');
  return `${escape(name)}(${placeholders.join(', ')}${placeholders.length ? ')$0' : '$0)'}`;
}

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

  if (dollar) {
    const seen = new Map<string, Occurrence>();
    for (const o of occurrences) {
      if (o.declaration && o.kind === 'variable' && o.scopeBegin <= offset && offset <= o.scopeEnd) seen.set(o.name, o);   // the innermost wins
    }
    const typed = `${first ?? ''}${colon ?? ''}`.toLowerCase();   // variable names may be prefixed: $p:name
    for (const name of seen.keys()) {
      if (name.toLowerCase().includes(typed)) items.push({ label: `$${name}`, kind: 'variable', insert: `$${name}`, snippet: false, sort: '0' });
    }
    return { begin, items };
  }

  const functionDeclarations = declarations.filter(d => d.kind === 'function');
  const parametersOf = (d: Declaration) => {   // the names of the required parameters
    const o = occurrences.find(o => o.declaration && o.kind === 'function' && o.begin === d.nameBegin);
    return (d.parameters ?? []).slice(0, o?.required ?? 0).map(([b, e]) => PARAMETER.exec(d.detail!.slice(b, e))?.[1] ?? 'arg');
  };
  // the signature is shown as in the hover: in a code block, followed by the link to the documentation
  const shown = (signature: string, url?: string) => '```xquery\n' + signature + '\n```' + (url ? `\n[Documentation](${url})` : '');
  const declared = (label: string, d: Declaration) => items.push({
    label, kind: 'function', documentation: shown(declaredSignature({ ...d, name: label }).label),
    insert: call(label, parametersOf(d)), snippet: true, sort: '1',
  });
  const builtin = (label: string, b: ReturnType<typeof builtinsIn>[number], sort: string) => items.push({
    label, kind: 'function', documentation: shown(signatureOf({ ...b, name: label }).label, documentationOf(b)),
    insert: call(label, b.params.slice(0, b.required).map(p => p[0])), snippet: true, sort,
  });
  const use = (name: string): Occurrence => ({ kind: 'function', name, begin: 0, end: 0, declaration: false, target: -1, scopeBegin: 0, scopeEnd: Infinity });

  if (colon) {   // a prefix: the functions of its namespace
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
  for (const d of functionDeclarations) declared(d.name, d);
  const unprefixed = names.fallsBackToFn(use('x')) ? NAMESPACES.fn : names.namespace(use('x'));   // where unprefixed calls go
  for (const [prefix, uri] of Object.entries(NAMESPACES)) {
    for (const b of builtinsIn(uri)) {
      if (uri === unprefixed) builtin(localOf(b.name), b, '2');
      else if (prefix !== 'fn') builtin(b.name, b, '3');
    }
  }
  for (const k of KEYWORDS) items.push({ label: k, kind: 'keyword', insert: k, snippet: false, sort: '4' });
  return { begin, items: items.filter(i => i.label.toLowerCase().includes(typed)) };
}
