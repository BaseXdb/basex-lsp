import { constructorRange, declarationOf, localName, occurrenceAt } from './navigate.ts';
import type { Analysis, Occurrence } from './model.ts';

/** An extent of the text. */
export interface Extent { begin: number; end: number }

/** The result of a rename: the extents that get the new name, or the reason why it is not possible. */
export type Renamed = { edits: Extent[] } | { error: string };

/** An NCName as XML defines it: the characters that may start a name, and those that may continue it. */
const START = 'A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}';
const NCNAME = new RegExp(`^[${START}][${START}.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040-]*$`, 'u');

/** The extent of the local name of an occurrence: it ends where the occurrence does, and `$` and prefix are before it. */
const localExtent = (o: Occurrence): Extent => ({ begin: o.end - localName(o.name).length, end: o.end });

/**
 * The index of the declaration that the name at an offset stands for, or -1: that of a variable, function or type, or for
 * a call of the constructor function of a declared type, that of the type.
 */
function declarationAt(analysis: Analysis, offset: number): number {
  const { occurrences, names } = analysis, i = occurrenceAt(occurrences, offset);
  if (i < 0) return -1;
  const found = declarationOf(occurrences, i), o = occurrences[i];
  if (found >= 0 && occurrences[found].record) return occurrences.findIndex(d => d.declaration && d.kind === 'type' && d.begin === occurrences[found].begin);   // the record
  if (found >= 0 || o.kind !== 'function') return found;
  return occurrences.findIndex(d => d.declaration && d.kind === 'type' && !d.noConstructor && `function ${names.key(d).slice('type '.length)}` === names.key(o));
}

/** The local name at an offset and its extent, if it can be renamed: a variable, function or type that the module declares. */
export function renameTarget(analysis: Analysis, offset: number): (Extent & { name: string }) | undefined {
  const i = occurrenceAt(analysis.occurrences, offset);
  if (i < 0 || declarationAt(analysis, offset) < 0) return undefined;
  const o = analysis.occurrences[i];
  return { ...localExtent(o), name: localName(o.name) };
}

/**
 * The reason why a declaration cannot get a new name, if there is one: another declaration that has the name already, or a
 * variable that the new name would make another one capture or be captured by.
 */
function conflict(analysis: Analysis, declaration: number, name: string): string | undefined {
  const { occurrences, names } = analysis, target = occurrences[declaration];
  const renamed = { ...target, name: target.name.slice(0, target.name.length - localName(target.name).length) + name };
  const key = names.key(renamed), others = occurrences.filter((o, i) => i !== declaration && o.declaration);
  /** The numbers of arguments of the constructor function of a type, if it has one; for a record with known fields, those of its function. */
  const constructorArity = (type: Occurrence): [number, number] | undefined => {
    const record = occurrences.find(c => c.record && c.begin === type.begin);
    return record ? [record.required!, record.arity!] : constructorRange(type);
  };
  /** Whether a type has a constructor function that takes one of these numbers of arguments. */
  const constructs = (type: Occurrence, required: number, arity: number) => {
    const range = constructorArity(type);
    return !!range && range[0] <= arity && required <= range[1];
  };
  const overlap = (o: Occurrence) => o.required! <= target.arity! && target.required! <= o.arity!;
  if (target.kind === 'function') {
    if (others.some(o => o.kind === 'function' && names.key(o) === key && overlap(o))) return 'A function with this name is declared already.';
    // the constructor function of a type is a function of its name as well
    if (others.some(o => o.kind === 'type' && `function ${names.key(o).slice('type '.length)}` === key && constructs(o, target.required!, target.arity!))) return 'A type with this name is declared already: it has a constructor function of it.';
  } else if (target.kind === 'type') {
    if (others.some(o => o.kind === 'type' && names.key(o) === key)) return 'A type with this name is declared already.';
    const constructor = `function ${key.slice('type '.length)}`;
    if (others.some(o => o.kind === 'function' && names.key(o) === constructor && constructs(target, o.required!, o.arity!))) return 'A function with this name is declared already: it would be the constructor function of the type.';
  } else {
    const same = others.filter(o => o.kind === 'variable' && names.key(o) === key);
    if (same.some(o => o.scopeBegin === 0 && target.scopeBegin === 0)) return 'A variable with this name is declared already.';
    const within = (o: Occurrence, p: number) => o.scopeBegin <= p && p < o.scopeEnd;
    const uses = occurrences.filter(o => o.target === declaration);
    // a use of the new name in the scope that no inner variable binds would get bound to this variable, and a use of this one to another variable
    if (occurrences.some(o => o.kind === 'variable' && !o.declaration && names.key(o) === key && within(target, o.begin) && (o.target < 0 || occurrences[o.target].scopeBegin < target.scopeBegin))) return 'The new name is used in the scope of the variable: it would be captured.';
    if (same.some(d => d.scopeBegin > target.scopeBegin && uses.some(u => within(d, u.begin)))) return 'Another variable with this name is in scope of a use: it would capture it.';
  }
  // a call or reference that is not renamed, and that the renamed function (or constructor function) would now answer
  const range = target.kind === 'function' ? [target.required!, target.arity!] : target.kind === 'type' ? constructorArity(target) : undefined;
  if (range) {
    const constructor = target.kind === 'type' && `function ${names.key(target).slice('type '.length)}`;
    const [low, high] = range;
    const wanted = target.kind === 'function' ? key : `function ${key.slice('type '.length)}`;
    const taken = occurrences.some(o => o.kind === 'function' && !o.declaration && names.key(o) === wanted && (o.keywords || (o.arity! >= low && o.arity! <= high))
      && !(target.kind === 'function' ? o.target === declaration : o.target < 0 && names.key(o) === constructor));
    if (taken) return `A call or reference of this name that stays as it is would call the renamed ${target.kind === 'function' ? 'function' : 'type'}: it may be a built-in function.`;
  }
  return undefined;
}

/**
 * The extents to change when the variable, function or type at an offset (or a call of its constructor function) gets a new
 * local name: its declaration and all uses that resolve to it, and for a type the calls of its constructor function.
 * Prefixes stay as they are, and so does the namespace. A name in an element with namespace declarations of
 * its own is followed by the namespace that it ends up in.
 */
export function renameAt(analysis: Analysis, offset: number, name: string): Renamed | undefined {
  const declaration = declarationAt(analysis, offset);
  if (declaration < 0) return undefined;
  if (!NCNAME.test(name)) return { error: `Not a valid name: ${name}` };
  if (analysis.errors.length > 0) return { error: 'The module has syntax errors: not every use of the name may be known.' };
  const error = conflict(analysis, declaration, name);
  if (error) return { error };

  const { occurrences, names } = analysis, target = occurrences[declaration];
  // an element declares the namespace of a name with this local name with a computed value: it may be a use that cannot be told
  // (for a type, a call of the constructor function may be one: its name is that of the type)
  if (occurrences.some(o => !o.declaration && (o.kind === target.kind || (target.kind === 'type' && o.kind === 'function')) && names.unknown(o) && localName(o.name) === localName(target.name))) return { error: 'A name in an element that declares a namespace with a computed value may be a use of it: not every use is known.' };
  const constructor = target.kind === 'type' && !target.noConstructor ? `function ${names.key(target).slice('type '.length)}` : undefined;
  const constructors = new Set(occurrences.flatMap((c, i) => c.record && c.begin === target.begin ? [i] : []));   // of a record: its calls are uses as well
  const edits = occurrences.flatMap((o, i) =>
    i === declaration || o.target === declaration || constructors.has(o.target) || (constructor && o.kind === 'function' && !o.declaration && o.target < 0 && names.key(o) === constructor) ? [localExtent(o)] : []);
  return { edits };
}
