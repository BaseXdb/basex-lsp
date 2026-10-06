import type { Classifier } from './classify.ts';
import { chooseFunction } from './navigate.ts';
import type { Analysis, Occurrence, Warning } from './model.ts';

/** What the classifier has found out about the module that warnings are made from. */
export type WarningFacts = Pick<Classifier, 'bodies' | 'focused' | 'contextual' | 'library' | 'parameters' | 'modifiers' | 'prefixes' | 'elementNamespaces'>;

/** What a check looks at: the text, the analysis, and the facts of the classifier. */
interface Module { text: string; analysis: Pick<Analysis, 'declarations' | 'occurrences' | 'names'>; facts: WarningFacts }

/** A check for a situation that is valid, but probably not what was meant. */
type Check = (module: Module) => Warning[];

/** The context value in the body of a function: undefined, unless the function is evaluated with a focus, which only the caller can tell. */
const contextValue: Check = ({ text, facts }) => {
  const found: Warning[] = [];
  // nothing but a predicate, a step, a map or a focus function sets the focus in a body; one outside of the innermost body does not reach into it
  for (const { begin, end } of facts.contextual) {
    const body = facts.bodies.filter(b => b.begin <= begin && end <= b.end).sort((a, b) => b.begin - a.begin)[0];
    if (!body || facts.focused.some(([from, to]) => body.begin <= from && from <= begin && end <= to)) continue;
    const expression = text.slice(begin, end).replace(/\s+/g, ' ');
    found.push({ begin, end, code: 'context-value', severity: 'warning', message: `${expression.length > 40 ? `${expression.slice(0, 39)}…` : expression}: The context value is undefined if the function is evaluated.` });
  }
  return found;
};

/**
 * Whether other modules may use a declaration: that of a library module is public unless it is private, and one with an annotation
 * of another module (such as `%rest:path`) is called from outside as well. A main module is used by nobody.
 */
const exposed = ({ facts }: Module, o: Occurrence): boolean => {
  const { annotations = [] } = facts.modifiers.get(o.begin) ?? {};
  return (facts.library && !annotations.includes('private')) || annotations.some(a => a.includes(':') && !a.startsWith('basex:'));
};

/** The innermost enclosing direct element that binds a prefix at an extent: it wins over the prolog. */
const reboundBy = ({ elementNamespaces }: WarningFacts, prefix: string, begin: number, end: number) =>
  elementNamespaces.filter(n => n.prefix === prefix && n.begin <= begin && end <= n.end).sort((a, b) => b.begin - a.begin)[0];
const rebound = (facts: WarningFacts, prefix: string, begin: number, end: number): boolean => reboundBy(facts, prefix, begin, end) !== undefined;

/** The indices of the occurrences that are used, and where they are used. */
const usesOf = ({ analysis, facts }: Module): Map<number, number[]> => {
  const { occurrences, names } = analysis, uses = new Map<number, number[]>();
  const add = (target: number, use: number) => uses.set(target, [...uses.get(target) ?? [], use]);
  occurrences.forEach((o, i) => {
    if (o.declaration) return;
    const colon = o.name.indexOf(':'), binding = colon > 0 && !o.name.startsWith('Q{') ? reboundBy(facts, o.name.slice(0, colon), o.begin, o.end) : undefined;
    if (!binding) { if (o.target >= 0) add(o.target, i); return; }
    // the prefix is an element's own: the use is of the declaration with the same namespace URI (any one, if the element's is not fixed) and local name
    const local = o.name.slice(colon + 1), key = `${o.kind} ${binding.uri ? `{${binding.uri}}` : ''}${local}`;
    const same = occurrences.flatMap((d, j) => d.declaration && d.kind === o.kind && (binding.uri === undefined ? d.name.slice(d.name.indexOf(':') + 1) === local : names.key(d) === key) ? [j] : []);
    if (o.kind === 'function') {
      const chosen = chooseFunction(o, same.map(j => occurrences[j]));
      if (chosen) add(occurrences.indexOf(chosen), i);
    } else if (o.kind === 'variable') {
      // the innermost scope wins, i.e. the one that started last, as in `resolve`
      const visible = same.filter(j => occurrences[j].scopeBegin <= o.begin && o.begin < occurrences[j].scopeEnd);
      if (visible.length) add(visible.reduce((a, b) => occurrences[b].scopeBegin >= occurrences[a].scopeBegin ? b : a), i);
    } else for (const j of same) add(j, i);
  });
  return uses;
};

/** Variables that are never used; not parameters, which a signature may need, nor names that begin with an underscore. */
const unusedVariable: Check = module => {
  const { analysis: { occurrences }, facts } = module, uses = usesOf(module);
  return occurrences.flatMap((o, i) => {
    if (o.kind !== 'variable' || !o.declaration || o.name.startsWith('_') || uses.has(i)) return [];
    if (facts.parameters.some(p => p.begin <= o.begin && o.end <= p.end)) return [];
    const global = facts.modifiers.get(o.begin);   // a variable of the prolog: its value may be set from outside
    if (global && (global.external || exposed(module, o))) return [];
    return [{ begin: o.begin, end: o.end, code: 'unused-variable', severity: 'hint', unnecessary: true, message: `Unused variable: $${o.name}.` }];
  });
};

/** Functions and types that are not used, apart from by themselves; a call of the constructor function counts as a use of a type. */
const unusedDeclaration = (kind: 'function' | 'type'): Check => module => {
  const { analysis: { declarations, occurrences, names } } = module, uses = usesOf(module);
  const constructors = new Set(occurrences.filter(o => o.kind === 'function' && !o.declaration && o.target < 0).map(o => names.key(o)));
  return occurrences.flatMap((o, i) => {
    if (o.kind !== kind || !o.declaration || exposed(module, o)) return [];
    const own = declarations.find(d => d.kind === kind && d.nameBegin === o.begin);
    if (uses.get(i)?.some(u => !own || occurrences[u].begin < own.begin || occurrences[u].begin >= own.end)) return [];
    if (kind === 'type' && constructors.has(`function ${names.key(o).slice('type '.length)}`)) return [];
    const name = kind === 'function' ? `${o.name}#${o.arity}` : o.name;
    return [{ begin: o.begin, end: o.end, code: `unused-${kind}`, severity: 'hint', unnecessary: true, message: `Unused ${kind}: ${name}.` }];
  });
};

/** Prefixes of namespaces that are declared or imported, but that no name uses. */
const unusedNamespace: Check = ({ text, analysis: { declarations }, facts }) =>
  declarations.flatMap(d => {
    // the namespace of a library module itself is no declaration of a prefix; an import without a prefix has none either
    if ((d.kind !== 'namespace' && d.kind !== 'module') || d.detail === undefined || !/^(declare|import)/.test(text.slice(d.begin, d.end))) return [];
    if (facts.prefixes.some(p => p.prefix === d.name && !rebound(facts, p.prefix, p.begin, p.end))) return [];
    return [{ begin: d.nameBegin, end: d.nameEnd, code: 'unused-namespace', severity: 'hint', unnecessary: true, message: `Unused namespace prefix: ${d.name}.` }];
  });

/** All checks: to add a warning, write a check and list it here. */
const CHECKS: Check[] = [contextValue, unusedVariable, unusedDeclaration('function'), unusedDeclaration('type'), unusedNamespace];

/**
 * The warnings for a module: situations that BaseX accepts when it compiles the query, but that may fail or surprise when it is
 * evaluated. Unlike the problems, they are no static errors, and have no code of XQuery.
 */
export function findWarnings(text: string, analysis: Module['analysis'], facts: WarningFacts): Warning[] {
  return CHECKS.flatMap(check => check({ text, analysis, facts })).sort((a, b) => a.begin - b.begin || a.end - b.end);
}
