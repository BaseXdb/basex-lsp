import { lineStartsOf } from './analysis.ts';
import type { Analysis, Declaration, Occurrence } from './model.ts';
import { chooseFunction, declarationOf, occurrenceAt } from './navigate.ts';
import { builtinFor, declaredSignature, documentationOf, hasFnFunction, signatureOf } from './functions.ts';
import { callsAt, maskedOf } from './calls.ts';

/** Where a function is declared: in the analyzed document, by the extent of its name, or in another module, by its name and line. */
export type Definition = { begin: number; end: number } | { module: string; line: number };

/** Finds the declaration of a function that is not declared in the analyzed module, e.g. in a module that it imports. */
export type Imported = (use: Occurrence) => { declaration: Declaration; module: string; line: number } | undefined;

/**
 * What the hover over a function call shows: its signature, and where it is defined (a declared function), or the URL
 * of its documentation (a built-in function).
 */
export interface Hover { begin: number; end: number; signature: string; documentation?: string; definition?: Definition }

/** The declaration in a module that is declared at a name occurrence. */
const declarationAtName = (analysis: Analysis, o: Occurrence) => analysis.declarations.find(d => d.nameBegin === o.begin && d.kind === o.kind);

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
  const found = imported?.(use);
  if (found) return hover(declaredSignature(found.declaration).label, undefined, { module: found.module, line: found.line });
  const builtin = builtinFor(use, analysis.names);
  return builtin && hover(signatureOf(builtin).label, documentationOf(builtin));
}

/**
 * The signature of the function whose arguments are being written: the label, the extent of each parameter in it, which is
 * active, and the definition or the documentation as for the hover.
 */
export interface SignatureHelp { label: string; parameters: [number, number][]; active: number; documentation?: string; definition?: Definition }

/**
 * The signature help at an offset. The call is found in the text and not in the syntax tree, as it is mostly incomplete:
 * the function is looked up as if it were a use, and the first enclosing call of a known function counts. With `wrap`, a long
 * signature has one parameter per line; labels that are shown without line breaks need a single line.
 */
export function signatureHelpAt(text: string, analysis: Analysis, offset: number, options: { wrap?: boolean; imported?: Imported } = {}): SignatureHelp | undefined {
  const { names, occurrences } = analysis, wrap = options.wrap ?? true;
  const lineStarts = lineStartsOf(text);   // the tokens are located by the lines of the analysis
  const masked = maskedOf(analysis, (line, character) => lineStarts[line] + character);
  for (const call of callsAt(text, masked, offset)) {   // innermost first
    // a call that the parser completed has its full number of arguments, the scan counts those up to the offset
    const arguments_ = occurrences.find(o => !o.declaration && o.kind === 'function' && o.begin === call.begin)?.arity ?? call.arguments;
    const use: Occurrence = { kind: 'function', name: call.name, begin: call.begin, end: call.begin + call.name.length, declaration: false, target: -1, arity: arguments_, scopeBegin: 0, scopeEnd: Infinity };
    const fits = (d: Occurrence) => arguments_ >= d.required! && arguments_ <= d.arity!;
    const declared = chooseFunction(use, occurrences.filter(o => o.declaration && o.kind === 'function' && names.key(o) === names.key(use)));
    // a declared function does not fit an unprefixed call that goes to `fn` instead (see `resolve`)
    const local = declared && !(names.fallsBackToFn(use) && hasFnFunction(use.name) && !fits(declared)) ? declarationAtName(analysis, declared) : undefined;
    const imported = declared ? undefined : options.imported?.(use);
    if (local) {
      const { label, parameters } = declaredSignature(local, wrap);
      return { label, parameters, active: call.active, definition: here(local) };
    }
    if (imported) {
      const { label, parameters } = declaredSignature(imported.declaration, wrap);
      return { label, parameters, active: call.active, definition: { module: imported.module, line: imported.line } };
    }
    const builtin = builtinFor(use, names);
    if (!builtin) continue;
    const { label, parameters } = signatureOf(builtin, wrap);
    return { label, parameters, active: builtin.variadic ? Math.min(call.active, parameters.length - 1) : call.active, documentation: documentationOf(builtin) };
  }
  return undefined;
}
