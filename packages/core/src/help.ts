import type { Analysis, Declaration, Occurrence } from './model.ts';
import { callsConstructor, chooseFunction, constructorType, declarationOf, occurrenceAt, typeKeyOf } from './navigate.ts';
import { builtinFor, declaredSignature, documentationOf, hasFnFunction, signatureOf } from './functions.ts';
import { callsAt, maskedOf } from './calls.ts';

/**
 * Where a function is declared: in the analyzed document, by the extent of its name, or in another module, by the name of
 * the module and the line. For a host that opens the module, `id` tells which one it is (names are not enough), and
 * `nameBegin` and `nameEnd` are the extent of the name in it.
 */
export type Definition = { begin: number; end: number } | {
  module: string; line: number; id?: string; nameBegin: number; nameEnd: number;
  use?: Occurrence;   // the call, by which the declaration can be looked up again in the module as it is then
};

/** Finds the declaration of a function that is not declared in the analyzed module, e.g. in a module that it imports. */
export type Imported = (use: Occurrence) => { declaration: Declaration; module: string; line: number; id?: string } | undefined;

/** The definition of a declaration of another module. */
const there = ({ declaration: { nameBegin, nameEnd }, module, line, id }: NonNullable<ReturnType<Imported>>, use: Occurrence): Definition =>
  ({ module, line, nameBegin, nameEnd, use, ...(id === undefined ? {} : { id }) });

/**
 * What the hover over a function call shows: its signature, and where it is defined (a declared function), or the URL
 * of its documentation (a built-in function).
 */
export interface Hover { begin: number; end: number; signature: string; documentation?: string; definition?: Definition }

/** The declaration in a module that is declared at a name occurrence: that of its kind, as a record declares two at its name. */
export const declarationAtName = (analysis: Analysis, o: Occurrence) => analysis.declarations.find(d => d.nameBegin === o.begin && d.kind === o.kind);

/** The declaration of the type of the document whose constructor function a call may be. */
function constructing(analysis: Analysis, use: Occurrence): Declaration | undefined {
  const type = constructorType(analysis.occurrences, analysis.names, use);
  return type && declarationAtName(analysis, type);
}

/** The definition of a declaration of the analyzed document. */
const here = (d: Declaration): Definition => ({ begin: d.nameBegin, end: d.nameEnd });

/** The hover at an offset: the signature of the function that is called there, declared here or in an import, or built in. */
export function hoverAt(analysis: Analysis, offset: number, imported?: Imported): Hover | undefined {
  const { occurrences } = analysis;
  const i = occurrenceAt(occurrences, offset);
  if (i < 0 || occurrences[i].kind !== 'function') return undefined;
  const use = occurrences[i], declaration = declarationOf(occurrences, i);
  const hover = (signature: string, documentation?: string, definition?: Definition): Hover =>
    ({ begin: use.begin, end: use.end, signature, documentation, definition });
  if (declaration >= 0) {
    const d = declarationAtName(analysis, occurrences[declaration]);
    return d && hover(declaredSignature(d).label, undefined, here(d));
  }
  const type = constructing(analysis, use);
  if (type) return hover(declaredSignature(type).label, undefined, here(type));
  const found = imported?.(use);
  if (found) return hover(declaredSignature(found.declaration).label, undefined, there(found, use));
  const builtin = builtinFor(use, analysis.names);
  return builtin && hover(signatureOf(builtin).label, documentationOf(builtin));
}

/**
 * The signature of the function whose arguments are being written: the label, the extent of each parameter in it, which is
 * active, and the definition or the documentation as for the hover.
 */
export interface SignatureHelp { label: string; parameters: [number, number][]; active: number; documentation?: string; definition?: Definition }

/** A call that is being typed, and has no use in the syntax tree: the use, as the text gives it, and the index of its declaration in the module, or -1. */
export interface IncompleteCall { use: Occurrence; declaration: number }

/**
 * The call at an offset that has no closing parenthesis (`p:f(`, `Q{uri}f(`). The parser has no use of it, so the name is read from the text, and its arguments
 * are counted as for the signature help; the declaration is chosen as for a complete call, so that a built-in function wins where `resolve` lets it.
 */
export function incompleteCallAt(text: string, analysis: Analysis, offset: number): IncompleteCall | undefined {
  let begin = offset, end = offset;
  const isName = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_.:-]/u.test(c);
  while (begin > 0 && isName(text[begin - 1])) begin--;
  while (end < text.length && isName(text[end])) end++;
  if (begin === end || !/^\s*\(/.test(text.slice(end, end + 64))) return undefined;
  const uri = /Q\{[^{}]*\}$/.exec(text.slice(0, begin));   // a braced URI in front of the name
  if (uri) begin = uri.index;
  const call = callsAt(text, maskedOf(analysis), text.length).find(c => c.begin === begin);   // the calls that are still open at the end of the text
  if (!call) return undefined;
  const { occurrences, names } = analysis;
  const use: Occurrence = { incomplete: true, kind: 'function', name: text.slice(begin, end), begin, end, declaration: false, target: -1, arity: call.arguments, scopeBegin: 0, scopeEnd: Infinity };
  const declared = chooseFunction(use, occurrences.filter(o => o.declaration && o.kind === 'function' && names.key(o) === names.key(use)));
  const fits = declared !== undefined && use.arity! >= declared.required! && use.arity! <= declared.arity!;
  const builtin = declared && names.fallsBackToFn(use) && hasFnFunction(use.name) && !fits;   // a declared function that does not fit goes to `fn` instead
  return { use, declaration: declared && !builtin ? occurrences.indexOf(declared) : -1 };
}

/**
 * The signature help at an offset. The call is found in the text and not in the syntax tree, as it is mostly incomplete:
 * the function is looked up as if it were a use, and the first enclosing call of a known function counts. With `wrap`, a long
 * signature has one parameter per line; labels that are shown without line breaks need a single line.
 */
export function signatureHelpAt(text: string, analysis: Analysis, offset: number, options: { wrap?: boolean; imported?: Imported } = {}): SignatureHelp | undefined {
  const { names, occurrences } = analysis, wrap = options.wrap ?? true;
  const masked = maskedOf(analysis);
  for (const call of callsAt(text, masked, offset)) {   // innermost first
    // a call that the parser completed has its full number of arguments, the scan counts those up to the offset
    const complete = occurrences.find(o => !o.declaration && o.kind === 'function' && o.begin === call.begin)?.arity;
    const arguments_ = complete ?? call.arguments;
    const use: Occurrence = { incomplete: complete === undefined, kind: 'function', name: call.name, begin: call.begin, end: call.begin + call.name.length, declaration: false, target: -1, arity: arguments_, scopeBegin: 0, scopeEnd: Infinity };
    const fits = (d: Occurrence) => arguments_ >= d.required! && arguments_ <= d.arity!;
    const declared = chooseFunction(use, occurrences.filter(o => o.declaration && o.kind === 'function' && names.key(o) === names.key(use)));
    // a declared function does not fit an unprefixed call that goes to `fn` instead (see `resolve`)
    const constructs = declared && callsConstructor(use, declared, occurrences.filter(o => o.declaration && o.kind === 'type' && names.key(o) === typeKeyOf(names.key(use))));
    const local = declared && !constructs && !(names.fallsBackToFn(use) && hasFnFunction(use.name) && !fits(declared)) ? declarationAtName(analysis, declared) : undefined;
    const own = local ?? (constructs || !declared ? constructing(analysis, use) : undefined);
    const imported = declared || own ? undefined : options.imported?.(use);
    if (own) {
      const { label, parameters } = declaredSignature(own, wrap);
      return { label, parameters, active: call.active, definition: here(own) };
    }
    if (imported) {
      const { label, parameters } = declaredSignature(imported.declaration, wrap);
      return { label, parameters, active: call.active, definition: there(imported, use) };
    }
    const builtin = builtinFor(use, names);
    if (!builtin) continue;
    const { label, parameters } = signatureOf(builtin, wrap);
    return { label, parameters, active: builtin.variadic ? Math.min(call.active, parameters.length - 1) : call.active, documentation: documentationOf(builtin) };
  }
  return undefined;
}
