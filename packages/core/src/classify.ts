import { XQuery } from './parser/XQuery.ts';
import { validChar } from './errors.ts';
import { decodeReferences, uriValue } from './navigate.ts';
import { isBuiltInType } from './types.ts';
import type { Declaration, DeclarationKind, ElementBinding, Fold, Import, Literal, Names, Occurrence, TagPair, TokenType } from './model.ts';

/** A terminal; `type` is 'name' while a name token is waiting for its role, undefined for plain text. */
export interface Raw { begin: number; end: number; type: TokenType | 'name' | undefined; qualified: boolean; content?: boolean }

/** Token types by terminal name; quoted alphabetic terminals are keywords, other quoted ones operators. */
const TERMINALS: Record<string, TokenType | 'name' | undefined> = {
  StringLiteral: 'string', QuotAttrContentChar: 'string', AposAttrContentChar: 'string', EscapeApos: 'string',
  "'\"\"'": 'string', "'\"'": 'string', "'''": 'string', "'`'": 'string', "'``['": 'string', "']``'": 'string',
  "'{{'": 'string', "'}}'": 'string', StringTemplateFixedPart: 'string', StringConstructorChars: 'string',
  PragmaContents: 'string', CDataSectionContents: 'string', DirPIContents: 'string',
  PredefinedEntityRef: 'regexp', CharRef: 'regexp',
  IntegerLiteral: 'number', DecimalLiteral: 'number', DoubleLiteral: 'number',
  HexIntegerLiteral: 'number', BinaryIntegerLiteral: 'number',
  DirCommentContents: 'comment', "'<!--'": 'comment', "'-->'": 'comment',
  "'<![CDATA['": 'operator', "']]>'": 'operator', "'<?'": 'operator', "'?>'": 'operator', PITarget: 'keyword',
  "'(#'": 'decorator', "'#)'": 'decorator', "'%'": 'decorator', "'$'": 'variable',
  Wildcard: 'operator',
  UnreservedNCName: 'name', NonKeywordQName: 'name', URIQualifiedName: 'name',
  // plain: whitespace, element content, EOF, and delimiters
  S: undefined, ElementContentChar: undefined, EOF: undefined,
  "'('": undefined, "')'": undefined, "'{'": undefined, "'}'": undefined, "'['": undefined, "']'": undefined,
  "','": undefined, "';'": undefined, "':'": undefined,
};

/** The terminals that are character data, not code, in direct constructors. */
const CONTENT = new Set(['ElementContentChar', 'QuotAttrContentChar', 'AposAttrContentChar', 'CDataSectionContents', 'DirCommentContents', 'DirPIContents', 'PragmaContents']);

const types = new Map(Object.entries(TERMINALS));
export function terminalType(name: string): TokenType | 'name' | undefined {
  let t = types.get(name);
  if (t === undefined && !types.has(name)) {
    t = /^'[A-Za-z]/.test(name) ? 'keyword' : name.startsWith("'") ? 'operator' : undefined;
    types.set(name, t);
  }
  return t;
}

/** Terminals whose text may be qualified, as in prefix:local. */
const QUALIFIED = new Set(['NonKeywordQName', 'URIQualifiedName', 'Wildcard']);

/** Nonterminals whose completion makes their tokens names, even if they are keywords. */
const NAMES = new Set(['NCName', 'QName', 'EQName', 'UnreservedFunctionQName']);

/** Nonterminals that give their direct name children a role. */
const ROLES: Record<string, TokenType> = {
  ModuleDecl: 'namespace', NamespaceDecl: 'namespace', SchemaPrefix: 'namespace', ModuleImport: 'namespace',
  UnreservedFunctionEQName: 'function', MethodCall: 'method',
  TypeName: 'type', ItemTypeDecl: 'type', LabeledRecordTypeDecl: 'type',
  DirElemConstructor: 'class', CompElemConstructor: 'class', ElementName: 'class', CompNodeNCName: 'class', MarkedNCName: 'class',
  DirAttributeList: 'property', CompAttrConstructor: 'property', AttributeName: 'property', NameTest: 'property', Selector: 'property',
  FieldName: 'property', FieldNameAndType: 'property', KeySpecifier: 'property', JNodeType: 'property', OptionDecl: 'property',
  FTExtensionOption: 'property', DecimalFormatDecl: 'property', ProcessingInstructionNodeType: 'property',
  KeywordArgument: 'parameter', Annotation: 'decorator', Pragma: 'decorator', QNameLiteral: 'enumMember',
};

/** Nonterminals whose multi-line extent can be folded, with the kind of fold. */
const FOLDS: Record<string, 'region' | 'comment' | 'list'> = {
  EnclosedExpr: 'region', ParenthesizedExpr: 'region', ArgumentList: 'region', PositionalArgumentList: 'region', MethodArgumentList: 'region',
  MapConstructor: 'region', SquareArrayConstructor: 'region', Predicate: 'region',
  BracedSwitchCases: 'region', BracedTypeswitchCases: 'region', DirElemConstructor: 'region',
  CDataSection: 'region', StringConstructor: 'region', StringTemplate: 'region', DirCommentConstructor: 'comment',
  ParamList: 'list', ParamListWithDefaults: 'list', Pragma: 'region', DirPIConstructor: 'region',
};

/** Declaring nonterminals, and the role of the token that names the declared thing. */
const DECLARATIONS: Record<string, { kind: DeclarationKind; role: TokenType; record?: boolean }> = {
  FunctionDecl: { kind: 'function', role: 'function' },
  VarDecl: { kind: 'variable', role: 'variable' },
  NamespaceDecl: { kind: 'namespace', role: 'namespace' },
  ModuleDecl: { kind: 'module', role: 'namespace' },
  ModuleImport: { kind: 'module', role: 'namespace' },
  SchemaImport: { kind: 'namespace', role: 'namespace' },
  OptionDecl: { kind: 'option', role: 'property' },
  ItemTypeDecl: { kind: 'type', role: 'type' },
  LabeledRecordTypeDecl: { kind: 'type', role: 'type', record: true },
};

/** Nonterminals that close the scope of the variables declared inside them. */
const SCOPES = new Set(['FLWORExpr', 'QuantifiedExpr', 'FunctionDecl', 'InlineFunctionExpr', 'CaseClause', 'TypeswitchCases', 'CopyModifyExpr']);

/** Nonterminals binding a variable for what follows them (but not for their own expression). */
const BINDINGS = new Set(['ForItemBinding', 'ForMemberBinding', 'ForEntryBinding', 'LetValueBinding', 'LetSequenceBinding',
  'LetArrayBinding', 'LetMapBinding', 'QuantifierBinding']);

/** Nonterminals tracked for occurrences, in addition to SCOPES and BINDINGS. */
const TRACKED = new Set(['FunctionBody', 'ModuleImport', 'BaseURIDecl', 'DefaultNamespaceDecl', 'ArrowTarget', 'VarRef', 'VarName', 'VarNameAndType', 'VarDecl', 'FunctionCall', 'NamedFunctionRef', 'TypeName', 'CastTarget',
  'PositionalArguments', 'KeywordArguments', 'ArgumentList', 'ParamWithDefault', 'ParamListWithDefaults', 'LabeledFieldDecl']);

/** A run of tokens `first..last` (indices into `tokens`); `name` while it still awaits a role. */
/** A declared record: its name (a type), the occurrence of the record that it extends, the function that it implies, and the fields that are its parameters. */
interface RecordInfo {
  type: Occurrence; base?: Occurrence; declaration: Declaration; occurrence: Occurrence;
  own: { text: string; default: boolean }[];
  fields?: { text: string; default: boolean }[]; unknown?: boolean;
}

/**
 * What the item type of a `declare type` is made of, as far as its constructor function depends on it: a choice of types,
 * the name of one, an enumeration, or something else (a map, node, function or record type, `item()`).
 */
type Shape = { choice: Shape[] } | { name: Occurrence } | 'enum' | 'other';

interface Entry {
  first: number; last: number; name: boolean;
  args?: number;                                   // an argument list: the number of arguments
  keywords?: boolean;                              // an argument list with keyword arguments
  optional?: boolean;                              // a parameter with a default value
  params?: { arity: number; required: number };    // a parameter list
  call?: Occurrence;                               // a function call
  field?: { fixed: boolean; default: boolean };   // a field of a record declaration
}

/** What the classifier does when a nonterminal completes; nonterminals without a rule are chain rules or irrelevant. */
interface Rule {
  name?: boolean; role?: TokenType; declaration?: { kind: DeclarationKind; role: TokenType; record?: boolean };
  fold?: 'region' | 'comment' | 'list'; tracked?: boolean;
}

const NO_RULE: Rule = {};
const RULES = new Map<string, Rule>();
const rule = (name: string): Rule => {
  let r = RULES.get(name);
  if (!r) RULES.set(name, r = {});
  return r;
};
for (const name of NAMES) rule(name).name = true;
for (const [name, role] of Object.entries(ROLES)) rule(name).role = role;
for (const [name, declaration] of Object.entries(DECLARATIONS)) rule(name).declaration = declaration;
for (const [name, fold] of Object.entries(FOLDS)) rule(name).fold = fold;
for (const name of [...TRACKED, ...SCOPES, ...BINDINGS]) rule(name).tracked = true;

/** Nonterminals that tell where the focus is needed and where it is set, and where direct elements declare namespaces. */
const WATCHED = new Set(['ContextValueRef', 'AxisStep', 'UnaryLookup', 'AbsolutePathExpr', 'RelativePathExpr', 'SimpleMapExpr', 'PipelineExpr',
  'Predicate', 'TransformWithExpr', 'InlineFunctionExpr', 'FunctionDecl', 'DirElemConstructor', 'SchemaImport', 'ElementNodeType', 'AttributeNodeType', 'ValidateExpr',
  'ModuleDecl', 'ParamList', 'ParamListWithDefaults', 'CDataSection', 'DirPIConstructor',
  'AbbreviatedStep', 'FullStep', 'DirAttributeList', 'CompElemConstructor', 'CompAttrConstructor', 'ElementName', 'AttributeName']);

/** Whether the name of an attribute declares a namespace: `xmlns`, or `xmlns:p`, and not `xmlnsfoo`. */
const isNamespaceDeclaration = (name: string): boolean => name === 'xmlns' || name.startsWith('xmlns:');

/** The names in a test that is a union of name tests (`a | b`, `(a | b)`, `((a | b) | c)`), or just a name; what is no plain name (`*`, `element(a)`) gives none. */
function unionNames(text: string): string[] {
  const test = text.trim(), parts: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < test.length; i++) {
    if (test[i] === '(') depth++;
    else if (test[i] === ')') depth--;
    else if (test[i] === '|' && depth === 0) { parts.push(test.slice(from, i)); from = i + 1; }
  }
  if (parts.length) return [...parts, test.slice(from)].flatMap(unionNames);
  // one test: in parentheses that belong together (not `(a)|(b)`, which was split above), a union again
  if (test.startsWith('(') && test.endsWith(')')) return unionNames(test.slice(1, -1));
  return NODE_NAME.test(test) ? [test] : [];
}

/** A name, with a prefix or not: what a node name that can be proposed again looks like (not `*`, not `text()`). */
const NODE_NAME = /^[\p{L}_][\p{L}\p{N}_.\-]*(?::[\p{L}_][\p{L}\p{N}_.\-]*)?$/u;

/** The delimiters of tags, CDATA sections and processing instructions in direct constructors: no operators, though some of them are spelled like such. */
const DELIMITERS = new Set(['<', '</', '>', '/>', '<![CDATA[', ']]>', '<?', '?>']);

/** What a declaration of a variable, function or type says about its use: its annotations (names as written), and whether its value comes from outside. */
export interface Modifiers { annotations: string[]; external: boolean }

/** Collects terminals, and uses nonterminal events to turn names into variables, functions, types, ... */
export class Classifier implements XQuery.BottomUpEventHandler {
  readonly tokens: Raw[] = [];
  readonly declarations: Declaration[] = [];
  readonly folds: Fold[] = [];
  /** The extents of character data in direct constructors, in text order. */
  readonly content: [number, number][] = [];
  readonly occurrences: Occurrence[] = [];
  /** The default namespaces for functions, and for elements and types, as declared in the prolog. */
  readonly defaults: { function?: string; element?: string } = {};
  /** The module imports. */
  readonly imports: Import[] = [];
  /** The elements whose start tags are complete but that the parser does not complete, as it stops at a syntax error: their bindings end where it stops. */
  abandon(end: number): void {
    for (const b of this.provisional) b.end = Math.min(b.end, end);
    this.provisional.clear();
  }

  /** The prefixes of the qualified names, with their extents: all of them have to be bound. */
  readonly prefixes: { begin: number; end: number; prefix: string }[] = [];
  /** The namespaces that direct element constructors declare (`xmlns:p`, `xmlns`), with the extent of the element in which they are bound. */
  bindings: ElementBinding[] = [];
  private readonly provisional = new Set<ElementBinding>();   // the bindings of an element whose start tag is complete, and that is not complete itself
  /** The extents in which a type name is a type annotation (of an element or attribute test, or of `validate type`), not a type of a sequence type. */
  readonly annotations: { begin: number; end: number }[] = [];
  /** Whether the module imports a schema: its types have constructor functions that are not known here. */
  schemas = false;
  /** The extents of the bodies of declared functions and of inline functions with a signature: there is no focus in them. */
  readonly bodies: { begin: number; end: number }[] = [];
  /** The extents in which the focus is set, by a predicate, a step of a path, the right side of `!`, `->` and `update`, or a focus function. */
  readonly focused: [number, number][] = [];
  /** The expressions that need the focus: `.`, a step, an absolute path, a unary lookup. */
  readonly contextual: { begin: number; end: number }[] = [];
  /** Whether the module is a library module, whose declarations may be used by other modules. */
  library = false;
  /** The extents of parameter lists: the variables declared in them are parameters. */
  readonly parameters: { begin: number; end: number }[] = [];
  /** The names of the fields of records that have no default value, though an earlier field has one: the function that the record implies could not have the parameter. */
  readonly fieldsWithoutDefault: { begin: number; end: number; name: string }[] = [];
  /** The character references to characters that XML 1.1 does not allow, in string literals and in element and attribute content. */
  readonly invalidReferences: { begin: number; end: number; text: string }[] = [];
  /** The annotations and the `external` flag of declared variables, functions and types, by the position of their names. */
  readonly modifiers = new Map<number, Modifiers>();
  /** The declared records, with what the functions that they imply need: see `finishRecords`. */
  private readonly recordList: RecordInfo[] = [];
  /** The declared types that are not records, with what they are made of: see `finishTypes`. */
  private readonly shapes: { type: Occurrence; shape: Shape; first: number; last: number }[] = [];
  /** The targets of casts, as their types may not all be atomic: the alternatives of each, which are one if it is no choice. */
  private readonly targets: { first: number; last: number; shape: Shape }[][] = [];
  readonly invalidTargets: { begin: number; end: number; name: string }[] = [];
  /** The names of elements and of attributes that the module writes: in constructors, in steps of paths, and in tests. */
  readonly elementNames = new Set<string>();
  readonly attributeNames = new Set<string>();
  /** The names in the start tags and end tags of direct elements, in the order in which the elements end. */
  readonly tags: TagPair[] = [];
  /** The base URI declared in the prolog, if any. */
  baseUri: string | undefined;
  /** End of the last terminal the parser has shifted, i.e. how far the input was successfully parsed. */
  consumed = 0;
  private input = '';
  private stack: Entry[] = [];
  private dollar = false;
  private open: Occurrence[] = [];   // variable declarations still waiting for the end of their scope, by position
  private body: { begin: number; end: number } | undefined;   // the function body completed last

  reset(input?: string): void {   // also called when the parser is restarted: the tokens are kept
    this.stack.length = 0;
    if (input !== undefined) this.input = input;
  }

  ambiguity(_begin: number, _end: number): void {}   // the parser has resolved it: nothing to do

  terminal(id: number, begin: number, end: number): void {
    const name = XQuery.Parser.getTerminalName(id);
    // a name token may be claimed by its parent directly, e.g. a URIQualifiedName in a function name
    this.stack.push({ first: this.tokens.length, last: this.tokens.length, name: this.token(name, begin, end).type === 'name' });
    this.consumed = end;
    if (name === 'CharRef' || name === 'StringLiteral') this.checkReferences(begin, end);
  }

  /** Remembers the character references in a token that name a character that XML 1.1 does not have. */
  private checkReferences(begin: number, end: number): void {
    const text = this.input.slice(begin, end);
    if (!text.includes('&#')) return;
    for (const m of text.matchAll(/&#(x[0-9A-Fa-f]+|[0-9]+);/g)) {
      const digits = m[1], point = digits[0] === 'x' ? parseInt(digits.slice(1), 16) : parseInt(digits, 10);
      if (!validChar(point)) this.invalidReferences.push({ begin: begin + m.index, end: begin + m.index + m[0].length, text: m[0] });
    }
  }

  nonterminal(id: number, begin: number, end: number, count: number): void {
    const name = XQuery.Parser.getNonterminalName(id);
    const stack = this.stack, rule = RULES.get(name) ?? NO_RULE;
    if (WATCHED.has(name)) this.watch(name, begin, end, count);
    if (count === 1 && rule === NO_RULE) return;   // a chain rule: the child stands for the parent
    if (rule.fold) this.folds.push({ begin, end, kind: rule.fold });
    if (count === 0) { stack.push({ first: this.tokens.length, last: this.tokens.length - 1, name: false }); return; }
    const base = stack.length - count;
    const entry: Entry = { first: stack[base].first, last: stack[stack.length - 1].last, name: !!rule.name };
    if (rule.role) for (let i = base; i < stack.length; i++) if (stack[i].name) this.give(stack[i], rule.role);
    if (rule.name) for (let i = entry.first; i <= entry.last; i++) if (this.tokens[i].type === 'keyword') this.tokens[i].type = 'name';
    if (rule.tracked) this.track(name, begin, end, count, entry);
    if (rule.declaration) this.declare(rule.declaration.kind, rule.declaration.role, begin, end, entry, base, rule.declaration.record);
    stack.length = base;
    stack.push(entry);
  }

  /** The parser has stopped at this token, which is not part of any event. */
  skipped(name: string, begin: number, end: number): void {
    this.token(name, begin, end);
  }

  private token(name: string, begin: number, end: number): Raw {
    let type = terminalType(name);
    if (this.dollar && type) type = 'variable';   // a name right after `$` is a variable, whatever its (possibly keyword) spelling
    this.dollar = name === "'$'";
    const token: Raw = { begin, end, type, qualified: QUALIFIED.has(name) };
    if (token.qualified) {   // a name with a prefix, which has to be bound
      const text = this.input.slice(begin, end), colon = text.indexOf(':');
      if (colon > 0 && text[0] !== '*' && !text.startsWith('Q{')) this.prefixes.push({ begin, end: begin + colon, prefix: text.slice(0, colon) });
    }
    if (CONTENT.has(name)) {
      token.content = true;
      const last = this.content.at(-1);
      if (last && last[1] === begin) last[1] = end; else this.content.push([begin, end]);
    }
    this.tokens.push(token);
    return token;
  }

  private give(e: Entry, role: TokenType): void {
    for (let i = e.first; i <= e.last; i++) this.tokens[i].type = role;
    e.name = false;
  }

  private declare(kind: DeclarationKind, role: TokenType, begin: number, end: number, e: Entry, base: number, record = false): void {
    const text = this.input, tokens = this.tokens;
    const isDollar = (t: Raw) => t.end - t.begin === 1 && text[t.begin] === '$';
    const find = (type: TokenType, from = e.first) => {
      for (let i = from; i <= e.last; i++) if (tokens[i].type === type && !isDollar(tokens[i])) return i;
      return -1;
    };
    let n = find(role), name: string, detail: string | undefined, parameters: [number, number][] | undefined;
    if (n >= 0) {
      const uri = find('string', n + 1);
      name = text.slice(tokens[n].begin, tokens[n].end);
      if (kind === 'variable') name = '$' + name;
      if (uri >= 0 && (kind === 'namespace' || kind === 'module')) detail = this.uriLiteral(tokens[uri]);
      if (kind === 'function') ({ detail, parameters } = this.signature(tokens[n].end, end, e));
    } else if (kind === 'module' && (n = find('string')) >= 0) name = this.uriLiteral(tokens[n]);   // import without prefix
    else return;
    const first = kind === 'variable' && n > 0 && isDollar(tokens[n - 1]) ? n - 1 : n;
    this.declarations.push({ kind, name, detail, parameters, begin, end, nameBegin: tokens[first].begin, nameEnd: tokens[n].end });
    if (kind === 'function' || kind === 'variable' || kind === 'type') {
      const annotations: string[] = [];
      for (let i = e.first; i < first; i++) if (tokens[i].type === 'decorator' && text[tokens[i].begin] !== '%') annotations.push(text.slice(tokens[i].begin, tokens[i].end));
      let external = false;
      for (let i = n + 1; i <= e.last; i++) if (tokens[i].type === 'keyword' && text.slice(tokens[i].begin, tokens[i].end) === 'external') external = true;
      this.modifiers.set(tokens[first].begin, { annotations, external });
    }
    if (kind === 'function' || kind === 'type') {
      const params = this.stack.slice(base).find(k => k.params)?.params;
      const o = this.occurrence(kind, true, tokens[n].begin, n, n, params?.arity ?? 0);
      o.required = params?.required ?? 0;
      if (record) o.recordType = true;
      else if (kind === 'type') this.shapes.push({ type: o, shape: this.shapeOf(n + 2, e.last), first: n + 2, last: e.last });   // [name, as, type...]
      if (record) this.constructorFunction(name, tokens[first].begin, tokens[n].end, begin, end, n, base, o);
    }
  }

  /** The shape of the item type in the tokens `first..last`. */
  private shapeOf(first: number, last: number): Shape {
    const word = this.text(first, first);
    if (word === '(') {   // in parentheses: one type, or a choice of the types that `|` separates
      const choice = this.parts(first, last).map(([from, to]) => this.shapeOf(from, to));
      return choice.length === 1 ? choice[0] : { choice };
    }
    if (word === 'enum' && first < last) return 'enum';
    if (first === last) {   // a name: its use is one of those noted last, before the declaration that it is part of
      for (let i = this.occurrences.length - 1; i >= 0; i--) {
        const o = this.occurrences[i];
        if (o.declaration) continue;
        if (o.begin === this.tokens[first].begin && o.kind === 'type') return { name: o };
        if (o.begin < this.tokens[first].begin) break;
      }
    }
    return 'other';
  }

  /** The token ranges of the types in the parentheses `first..last`, which `|` separates. */
  private parts(first: number, last: number): [number, number][] {
    const parts: [number, number][] = [];
    for (let i = first + 1, from = i, depth = 0; i <= last; i++) {
      const t = this.text(i, i);
      if (i === last || (t === '|' && depth === 0)) { parts.push([from, i - 1]); from = i + 1; }
      else if (t === '(') depth++;
      else if (t === ')') depth--;
    }
    return parts;
  }

  /** The token ranges of the alternatives of the type `first..last`, with those of nested choices: itself, if it is none. */
  private alternatives(first: number, last: number): [number, number][] {
    return this.text(first, first) === '(' ? this.parts(first, last).flatMap(([from, to]) => this.alternatives(from, to)) : [[first, last]];
  }

  /**
   * Notes the declared types that have no constructor function: there is one for a type that expands to a generalized atomic
   * type, through aliases as well. As in BaseX, not for `xs:anyAtomicType` or `xs:NOTATION` alone, though for a choice with one
   * of them. A type that is not declared here (built-in, of a schema, or imported) is taken to be atomic. Call after `finishRecords`.
   */
  finishTypes(names: Names): void {
    type Kind = 'atomic' | 'assumed' | 'abstract' | 'other';
    const declared = new Map<string, { shape: Shape; first?: number; last?: number }>(this.shapes.map(s => [names.key(s.type), s]));
    for (const r of this.recordList) declared.set(names.key(r.type), { shape: 'other' });
    const kinds = new Map<Shape, Kind | 'open'>();   // 'open' while the parts are being resolved
    const aliasOf = (shape: { name: Occurrence }) => declared.get(names.key(shape.name))?.shape;
    const partsOf = (shape: Shape): Shape[] => typeof shape === 'string' ? [] : 'choice' in shape ? shape.choice : [aliasOf(shape) ?? []].flat();
    const resolved = (shape: Shape): Kind => {
      if (typeof shape === 'string') return shape === 'enum' ? 'atomic' : 'other';
      const kind = kinds.get(shape);
      return kind === undefined || kind === 'open' ? 'other' : kind;   // open: a type that refers to itself is none
    };
    const resolve = (shape: Shape): Kind => {
      if (typeof shape === 'string') return resolved(shape);
      if ('choice' in shape) {
        const parts = shape.choice.map(resolved);
        return parts.includes('other') ? 'other' : parts.includes('assumed') ? 'assumed' : 'atomic';
      }
      const alias = aliasOf(shape);
      if (alias) return resolved(alias);
      if (names.namespace(shape.name) !== 'http://www.w3.org/2001/XMLSchema') return 'assumed';   // of a schema, or imported
      return /(^|[:}])(anyAtomicType|NOTATION)$/.test(shape.name.name) ? 'abstract' : 'atomic';
    };
    /** As `resolve`, with a stack of its own: a chain of aliases may be longer than the call stack is deep. */
    const kindOf = (root: Shape): Kind => {
      const todo = [root];
      while (todo.length) {
        const shape = todo.at(-1)!, kind = typeof shape === 'string' ? 'other' : kinds.get(shape);
        if (kind !== undefined && kind !== 'open') { todo.pop(); continue; }
        if (kind === undefined) {   // the parts first
          kinds.set(shape, 'open');
          const before = todo.length;
          for (const part of partsOf(shape)) if (typeof part !== 'string' && !kinds.has(part)) todo.push(part);
          if (todo.length > before) continue;
        }
        kinds.set(shape, resolve(shape));
        todo.pop();
      }
      return resolved(root);
    };
    for (const { type, shape } of this.shapes) {
      const kind = kindOf(shape);
      if (kind === 'assumed') type.assumedConstructor = true;
      else if (kind !== 'atomic') type.noConstructor = true;
    }
    this.checkTargets(names, kindOf, declared);
  }

  /**
   * Notes the alternatives of targets of casts that are not atomic. As in BaseX, a map, an array or a record is a target on its
   * own, also by name, but not in a choice. BaseX counts alternatives that are the same as one. Types are not compared here:
   * nothing is noted for a choice of one kind, such as `(array(xs:int) | array(xs:string))`, though BaseX may reject it, nor for
   * one with a type that is not known here, as an imported one may be of any kind.
   */
  private checkTargets(names: Names, kindOf: (shape: Shape) => string, declared: Map<string, { first?: number; last?: number }>): void {
    const suspects = this.targets.filter(alternatives => alternatives.some(a => kindOf(a.shape) === 'other'));
    if (!suspects.length) return;
    const records = new Set(this.recordList.map(r => names.key(r.type)));
    const uses = new Map(this.occurrences.filter(o => o.kind === 'type' && !o.declaration).map(o => [o.begin, o]));
    /** The kind of a named type that no `declare type` stands for, or nothing for `xs:error`, which BaseX drops from a choice. */
    const namedKind = (key: string): string | undefined => {
      if (records.has(key)) return 'record';
      const [, uri, local] = /^type \{(.*)\}(.*)$/.exec(key) ?? [];
      if (uri === 'http://www.w3.org/2001/XMLSchema') return local === 'error' ? undefined : 'atomic';
      return uri !== undefined && isBuiltInType(uri, local) ? 'record' : 'unknown';   // the built-in types of other namespaces are records
    };
    /** The kinds of the types that a type consists of, through choices and the names of declared types: `atomic`, `map`, `array`, ... */
    const kindsOf = (first: number, last: number): string[] => {
      const kinds: string[] = [], seen = new Set<string>(), todo: [number, number][] = [[first, last]];
      while (todo.length) {
        const [from, to] = todo.pop()!;
        const use = from === to ? uses.get(this.tokens[from].begin) : undefined;
        const key = use && names.key(use), alias = key ? declared.get(key) : undefined, word = this.text(from, from);
        if (word === '(') todo.push(...this.parts(from, to));
        else if (alias?.first !== undefined) { if (!seen.has(key!)) { seen.add(key!); todo.push([alias.first, alias.last!]); } }
        else if (key) { const kind = namedKind(key); if (kind) kinds.push(kind); }
        else kinds.push(word === 'enum' ? 'atomic' : word === 'function' ? 'fn' : word);
      }
      return kinds;
    };
    const known = new Map<string, string[]>();   // the kinds by name, as many casts may go through the same chain of names
    const kindsOfAlternative = ({ first, last }: { first: number; last: number }): string[] => {
      const name = first === last ? this.text(first, first) : undefined;
      if (name === undefined) return kindsOf(first, last);
      const use = uses.get(this.tokens[first].begin), key = use ? names.key(use) : name;
      let kinds = known.get(key);
      if (!kinds) known.set(key, kinds = kindsOf(first, last));
      return kinds;
    };
    for (const alternatives of suspects) {
      const kinds = new Set(alternatives.flatMap(kindsOfAlternative));
      const [kind] = kinds;
      if (kinds.has('unknown')) continue;
      if (kinds.size === 1 && (alternatives.length > 1 || /^(atomic|map|array|record)$/.test(kind))) continue;
      for (const { first, last, shape } of alternatives) {
        if (kindOf(shape) !== 'other') continue;
        this.invalidTargets.push({ begin: this.tokens[first].begin, end: this.tokens[last].end, name: this.text(first, last) });
      }
    }
  }

  /**
   * The function that a record declaration implies (whatever its annotations say, as in BaseX): one parameter for each field that is not fixed, with its type and
   * default value, and the record type as its result. It is declared at the name of the record, next to the type. The fields of the record that it extends
   * come first; the parameters without a default value come before the others. If that record is not declared here, its fields are not known, and neither is the function.
   */
  private constructorFunction(name: string, nameBegin: number, nameEnd: number, begin: number, end: number, n: number, base: number, type: Occurrence): void {
    const all = this.stack.slice(base).filter(k => k.field);
    let defaulted = false;   // as in BaseX, only a field that is a parameter starts the defaults: not a fixed one, nor the fields of the extended record
    for (const k of all) {
      if (k.field!.default) { if (!k.field!.fixed) defaulted = true; }
      else if (defaulted) this.fieldsWithoutDefault.push({ begin: this.tokens[k.first].begin, end: this.tokens[k.first].end, name: this.text(k.first, k.first) });
    }
    const own = all.filter(k => !k.field!.fixed).map(k => {
      let field = '$';   // the tokens of the field, as in a signature: no comments, a gap is one space
      for (let i = k.first; i <= k.last; i++) {
        if (i > k.first && this.tokens[i].begin > this.tokens[i - 1].end) field += ' ';
        field += this.text(i, i).replace(/\s+/g, ' ');
      }
      return { text: field, default: k.field!.default };
    });
    const extended = this.tokens[n + 1] && this.text(n + 1, n + 1) === 'extends';
    let base_: Occurrence | undefined;
    if (extended) base_ = this.occurrence('type', false, this.tokens[n + 2].begin, n + 2, n + 2);
    // the signature is completed by `finishRecords`, once the names are known: the record that is extended may be declared later, or be named with another prefix
    const declaration: Declaration = { kind: 'function', name, detail: '', parameters: [], begin, end, nameBegin, nameEnd, implicit: true };
    this.declarations.push(declaration);
    const occurrence = this.occurrence('function', true, nameBegin, n, n, 0);
    occurrence.record = true;
    this.recordList.push({ type, base: base_, declaration, occurrence, own });
  }

  /**
   * Completes the functions that the record declarations imply, with the names expanded: the fields of the record that a record extends come first, and the
   * parameters without a default value come before the others. If the record that is extended is not declared here (or extends itself), its fields are not known,
   * and neither is the function: it is dropped. Call before the occurrences are resolved.
   */
  finishRecords(names: Names): void {
    const byKey = new Map<string, RecordInfo>();
    for (const r of this.recordList) byKey.set(names.key(r.type), r);
    // the records that a record extends, up to one that is done, and then down again: a chain may be longer than the call stack is deep
    const fieldsOf = (record: RecordInfo): { text: string; default: boolean }[] | undefined => {
      const chain = new Set<RecordInfo>();
      let r: RecordInfo | undefined = record;
      while (r && r.fields === undefined && !r.unknown && !chain.has(r)) {
        chain.add(r);
        if (!r.base) { r = undefined; break; }
        r = byKey.get(names.key(r.base));
        if (!r) break;
      }
      const open = [...chain].reverse(), top = open[0];
      let inherited = !top ? undefined : !top.base ? [] : r?.fields;   // no fields: the base is not declared here, or the records extend each other
      for (const next of open) {
        if (inherited) next.fields = inherited = [...inherited, ...next.own].sort((a, b) => Number(a.default) - Number(b.default));   // stable: the order within each group stays
        else next.unknown = true;
      }
      return record.fields;
    };
    const dropped = new Set<Declaration | Occurrence>(), unknown = new Set<number>();
    for (const r of this.recordList) {
      const fields = fieldsOf(r);
      if (!fields) {
        r.type.unknownArity = true;
        unknown.add(r.declaration.nameBegin);
        dropped.add(r.declaration).add(r.occurrence);
        continue;
      }
      let detail = '(';
      const parameters: [number, number][] = [];
      for (const f of fields) {
        if (parameters.length) detail += ', ';
        parameters.push([detail.length, detail.length + f.text.length]);
        detail += f.text;
      }
      r.declaration.detail = `${detail}) as ${r.declaration.name}`;
      r.declaration.parameters = parameters;
      r.occurrence.arity = fields.length;
      r.occurrence.required = fields.filter(f => !f.default).length;
    }
    if (!dropped.size) return;
    const keep = <T extends Declaration | Occurrence>(list: T[]) => {   // in place: the lists are shared
      let n = 0;
      for (const item of list) if (!dropped.has(item)) list[n++] = item;
      list.length = n;
    };
    keep(this.declarations);
    keep(this.occurrences);
    for (const d of this.declarations) if (d.kind === 'type' && unknown.has(d.nameBegin)) d.unknownFields = true;
  }

  /** The namespace URI that a string literal token has: its character references are decoded once, and its whitespace is normalized. */
  private uriLiteral(t: Raw): string {
    const quote = this.input[t.begin];
    return uriValue(this.input.slice(t.begin + 1, t.end - 1).split(quote + quote).join(quote));
  }

  /** The content of a string literal token: its extent within the quotes, and its value, i.e. without doubled quotes and character references. */
  private literal(t: Raw): Literal {
    const quote = this.input[t.begin], begin = t.begin + 1, end = t.end - 1;
    return { begin, end, text: decodeReferences(this.input.slice(begin, end).split(quote + quote).join(quote)) };
  }

  /** The text between the name of a function and its body (or `external`): its parameters and result type. */
  private signature(from: number, end: number, e: Entry): { detail: string; parameters: [number, number][] } {
    const last = this.tokens[e.last];
    let to = this.body?.end === end ? this.body.begin : end;   // an enclosing function's body is not ours
    if (to === end && this.input.slice(last.begin, last.end) === 'external') to = last.begin;
    let detail = '', prev = from, depth = 0, start = 0, listed = false;   // listed: the parameter list is complete, and the result type may contain parentheses too
    const parameters: [number, number][] = [];
    const add = (to: number) => {   // a parameter, without the spaces around it
      let b = start, e = to;
      while (detail[b] === ' ') b++;
      while (e > b && detail[e - 1] === ' ') e--;
      if (e > b) parameters.push([b, e]);
    };
    for (let i = e.first; i <= e.last; i++) {   // the tokens only: whitespace and comments lie between them
      const t = this.tokens[i], text = this.input.slice(t.begin, t.end).replace(/\s+/g, ' ');
      if (t.begin < from || t.begin >= to) continue;
      if (t.begin > prev && detail && !'(['.includes(detail.at(-1)!) && !',)]'.includes(text[0])) detail += ' ';   // a gap is one space
      if (!listed && !t.content && text.length === 1 && '([{)]},'.includes(text)) {   // delimiters of the parameter list, and of expressions in it
        if (text === ',' && depth === 1) { add(detail.length); start = detail.length + 1; }
        else if (text === ')' && depth === 1) { add(detail.length); listed = true; }
        if ('([{'.includes(text)) { if (++depth === 1 && text === '(') start = detail.length + 1; } else if (text !== ',') depth--;
      }
      detail += text;
      prev = t.end;
    }
    return { detail, parameters };
  }

  /** Notes what the nonterminals in `WATCHED` say about the focus, and the namespaces of direct elements; the stack is not touched. */
  private watch(name: string, begin: number, end: number, count: number): void {
    const base = this.stack.length - count, tokens = this.tokens;
    const child = (i: number) => this.stack[base + i];
    const from = (i: number) => tokens[child(i).first].begin;   // where the child begins
    switch (name) {
      case 'ContextValueRef': case 'AxisStep': case 'UnaryLookup': this.contextual.push({ begin, end }); break;
      case 'AbsolutePathExpr':   // the steps have the root as focus, the path needs the context value for the root
        this.contextual.push({ begin, end });
        if (count > 1) this.focused.push([from(1), end]);
        break;
      case 'RelativePathExpr': case 'SimpleMapExpr': case 'PipelineExpr':   // [first, operator, second, ...]: all but the first have the focus
        if (count > 2) this.focused.push([from(2), end]);
        break;
      case 'Predicate': this.focused.push([begin, end]); break;
      case 'TransformWithExpr': {   // [expr, (transform with | update), {, expr?, }]: the braces
        let open = -1;
        for (let i = 0; i < count; i++) {
          const e = child(i);
          if (e.first !== e.last) continue;
          const word = this.text(e.first, e.first);
          if (word === '{') open = tokens[e.first].begin;
          else if (word === '}' && open >= 0) { this.focused.push([open, tokens[e.first].end]); open = -1; }
        }
        break;
      }
      case 'InlineFunctionExpr': {   // without a signature, `fn { . }` is a focus function: its body has the focus; with one, it has none, as for declared functions
        if (count < 2) break;
        const before = child(count - 2);
        const word = before.first === before.last ? this.text(before.first, before.first) : '';
        if (word === 'function' || word === 'fn') this.focused.push([from(count - 1), end]);
        else if (this.text(child(count - 1).first, child(count - 1).first) === '{') this.bodies.push({ begin: from(count - 1), end });
        break;
      }
      case 'FunctionDecl': {
        if (count > 0 && this.text(child(count - 1).first, child(count - 1).first) === '{') this.bodies.push({ begin: from(count - 1), end });
        break;
      }
      case 'SchemaImport': this.schemas = true; break;
      case 'ModuleDecl': this.library = true; break;
      case 'ParamList': case 'ParamListWithDefaults': this.parameters.push({ begin, end }); break;
      case 'ElementNodeType': case 'AttributeNodeType': {   // [element, (, names, ...]: the names are those of a union (a | b)
        this.annotations.push({ begin, end });
        if (count > 3) this.addName(name === 'ElementNodeType' ? this.elementNames : this.attributeNames, child(2));
        break;
      }
      case 'ValidateExpr':   // [validate, (lax | strict | type TypeName)?, {, expr, }]
        for (let i = 0; i + 1 < count; i++) {
          const e = child(i);
          if (e.first === e.last && this.text(e.first, e.first) === 'type') this.annotations.push({ begin: from(i + 1), end: tokens[child(i + 1).last].end });
        }
        break;
      case 'DirElemConstructor': {
        this.bindings = this.bindings.filter(b => !this.provisional.has(b) || b.begin < begin || b.begin > end);   // those of its start tag are replaced by the final ones
        this.declareNamespaces(child(0).first, child(count - 1).last, begin, end);
        let closing = -1;
        for (let c = 0; c < count; c++) {
          const e = child(c);
          if (e.first !== e.last) continue;
          const word = this.text(e.first, e.first);
          if (DELIMITERS.has(word)) tokens[e.first].type = 'macro';
          if (word === '</') closing = c;
        }
        const named = (c: number): [number, number] => [tokens[child(c).first].begin, tokens[child(c).last].end];
        this.tags.push({ open: named(1), close: closing > 0 && closing + 1 < count ? named(closing + 1) : undefined });
        this.addName(this.elementNames, child(1));
        break;
      }
      case 'AbbreviatedStep':   // [@ test] or [test]
        if (count === 2) this.addName(this.attributeNames, child(1)); else if (count === 1) this.addName(this.elementNames, child(0));
        break;
      case 'FullStep': {   // [axis, test]: the axis tells what the names are of
        const axis = this.text(child(0).first, child(0).first);
        if (axis === 'attribute') this.addName(this.attributeNames, child(1)); else if (axis !== 'namespace') this.addName(this.elementNames, child(1));
        break;
      }
      case 'DirAttributeList':   // the names of the attributes of this element, not those of elements in their values
        for (let c = 0; c < count; c++) if (child(c).name && !isNamespaceDeclaration(this.text(child(c).first, child(c).first))) this.addName(this.attributeNames, child(c));
        // the namespaces are bound from here on, until the element is complete: a call that is being typed in its content needs them, and the element may never complete
        if (count > 0) {
          const first = this.bindings.length;
          this.declareNamespaces(child(0).first, child(count - 1).last, begin, Infinity);
          for (let b = first; b < this.bindings.length; b++) this.provisional.add(this.bindings[b]);
        }
        break;
      case 'CompElemConstructor': if (count > 1) this.addName(this.elementNames, child(1)); break;   // [element, name, {, ... }]
      case 'CompAttrConstructor': if (count > 1) this.addName(this.attributeNames, child(1)); break;
      case 'ElementName': this.addName(this.elementNames, child(0)); break;
      case 'AttributeName': this.addName(this.attributeNames, child(0)); break;
      case 'CDataSection': case 'DirPIConstructor':
        for (let c = 0; c < count; c++) {
          const e = child(c);
          if (e.first === e.last && DELIMITERS.has(this.text(e.first, e.first))) tokens[e.first].type = 'macro';
        }
        break;
    }
  }

  /**
   * The namespaces that the start tag of a direct element declares, in the tokens `first..last` of the element that spans
   * `begin..end`: its `xmlns` and `xmlns:p` attributes. The names of attributes are at the top level of the tag: what is
   * within braces is an expression of an attribute value, and its elements declare for themselves.
   */
  private declareNamespaces(first: number, last: number, begin: number, end: number): void {
    const tokens = this.tokens, isOperator = (i: number, word: string) => !tokens[i].content && this.text(i, i) === word;   // not the character of a text
    let depth = 0;
    for (let i = first; i <= last; i++) {
      const t = tokens[i], text = this.input.slice(t.begin, t.end);
      if (isOperator(i, '{')) depth++;
      else if (isOperator(i, '}')) depth--;
      else if (depth === 0 && (isOperator(i, '>') || isOperator(i, '/>'))) return;   // the start tag ends: the content has its own elements
      else if (depth === 0 && t.qualified && isNamespaceDeclaration(text)) {
        // [xmlns:p, =, quote, content*, quote]: the content may be split into tokens, and an enclosed expression in it is no literal
        const quote = this.text(i + 2, i + 2);
        if (quote !== String.fromCharCode(34) && quote !== String.fromCharCode(39)) continue;
        let close = i + 3, computed = false;
        while (close <= last && this.text(close, close) !== quote) { if (isOperator(close, '{')) computed = true; close++; }
        if (close > last) continue;
        const value = close > i + 3 ? this.input.slice(tokens[i + 3].begin, tokens[close - 1].end) : '';
        this.bindings.push({ prefix: text.slice(6), uri: computed ? '' : uriValue(value.split(quote + quote).join(quote).replace(/\{\{/g, '{').replace(/\}\}/g, '}')), computed, begin, end });
      }
    }
  }

  /** Remembers the name that an entry is made of, if it is one, or the names of a union of name tests: `(a | b)`, or `a | b`. */
  private addName(names: Set<string>, e: Entry): void {
    for (const name of unionNames(this.text(e.first, e.last))) names.add(name);
  }

  private text(first: number, last: number): string {
    return this.input.slice(this.tokens[first].begin, this.tokens[last].end);
  }

  /** A use or declaration of the name made of the tokens `first..last`. */
  private occurrence(kind: Occurrence['kind'], declaration: boolean, begin: number, first: number, last: number, arity?: number): Occurrence {
    const end = this.tokens[last].end;
    const o: Occurrence = { kind, name: this.text(first, last), begin, end, declaration, target: -1, arity, scopeBegin: end, scopeEnd: Infinity };
    this.occurrences.push(o);
    return o;
  }

  /** The index into `open` from which the declarations lie within a construct that begins at `begin`. */
  private openSince(begin: number): number {
    let i = this.open.length;
    while (i > 0 && this.open[i - 1].begin >= begin) i--;
    return i;
  }

  /** Occurrences of variables, functions and types, and the extents of the scopes of variables. */
  private track(name: string, begin: number, end: number, count: number, entry: Entry): void {
    const stack = this.stack, base = stack.length - count, tokens = this.tokens;
    const first = stack[base], second = stack[base + 1];   // the children that matter, in most cases
    const start = (e: Entry) => tokens[e.first].begin;
    switch (name) {
      case 'VarRef': this.occurrence('variable', false, start(first), second.first, second.last); break;
      case 'VarName': case 'VarNameAndType': {
        const o = this.occurrence('variable', true, start(first), second.first, second.last);
        // the variable of a binding is not visible before the binding is complete, which sets `scopeBegin`: not in `let $x := $`
        if (first.first > 0 && /^(let|for|some|every)$/.test(this.text(first.first - 1, first.first - 1))) o.scopeBegin = Infinity;
        this.open.push(o);
        break;
      }
      case 'FunctionCall': {
        entry.call = this.occurrence('function', false, start(first), first.first, first.last, second.args ?? 0);
        if (second.keywords) entry.call.keywords = true;
        break;
      }
      case 'ArrowTarget': if (first.call) first.call.arity!++; break;   // the left-hand side of the arrow is the first argument
      case 'NamedFunctionRef':
        this.occurrence('function', false, start(first), first.first, first.last, Number(this.text(stack[base + 2].first, stack[base + 2].last))).reference = true; break;
      case 'TypeName': this.occurrence('type', false, start(first), first.first, first.last); break;
      case 'CastTarget': {   // the first child is the type, without an occurrence indicator
        // the targets are the name itself, or the alternatives of a choice, not the names that maps, arrays and records are made of
        const alternatives = this.alternatives(first.first, first.last);
        const names = new Set(alternatives.filter(([from, to]) => from === to).map(([from]) => tokens[from].begin));
        const cast = this.text(first.first, first.first) === '(' ? 'choice' : 'single';
        for (let i = this.occurrences.length - 1; i >= 0 && this.occurrences[i].begin >= begin; i--) {   // the names have just been added
          const o = this.occurrences[i];
          if (o.kind === 'type' && names.has(o.begin)) o.cast = cast;
        }
        this.targets.push(alternatives.map(([from, to]) => ({ first: from, last: to, shape: this.shapeOf(from, to) })));
        break;
      }
      // lists nest to the left: [list ',' item], or are flat: [item (',' item)*]
      case 'PositionalArguments': case 'KeywordArguments': entry.args = (first.args ?? 1) + ((count - 1) >> 1); if (name === 'KeywordArguments') entry.keywords = true; break;
      case 'ArgumentList': entry.args = stack.slice(base).reduce((n, k) => n + (k.args ?? 0), 0); entry.keywords = stack.slice(base).some(k => k.keywords); break;
      case 'ParamWithDefault': entry.optional = count > 1; break;
      case 'LabeledFieldDecl':
        entry.field = { fixed: this.text(first.first, first.first) === '%', default: stack.slice(base).some(k => k.first === k.last && this.text(k.first, k.first) === ':=') };
        break;
      case 'ParamListWithDefaults': {
        let { arity, required } = first.params ?? { arity: 1, required: first.optional ? 0 : 1 };
        for (let i = base + 2; i < stack.length; i += 2) { arity++; if (!stack[i].optional) required++; }
        entry.params = { arity, required };
        break;
      }
      case 'FunctionBody': this.body = { begin, end }; break;
      case 'ModuleImport': {   // import module [namespace p =] "uri" [at "hint" (, "hint")*]: the first string is the namespace
        let imported: Import | undefined;
        for (let i = entry.first; i <= entry.last; i++) {
          if (tokens[i].type !== 'string') continue;
          const literal = this.literal(tokens[i]);
          if (imported) imported.hints.push({ ...literal, namespace: imported.namespace.text });
          else this.imports.push(imported = { namespace: { ...literal, text: this.uriLiteral(tokens[i]) }, hints: [] });
        }
        break;
      }
      case 'BaseURIDecl': this.baseUri = this.literal(tokens[entry.last]).text; break;   // declare base-uri "uri"
      case 'DefaultNamespaceDecl': {   // declare [fixed] default (function|element) namespace "uri"
        let kind: 'function' | 'element' | undefined, uri: string | undefined;
        for (let i = entry.first; i <= entry.last; i++) {
          const word = this.text(i, i);
          if (tokens[i].type === 'string') uri = this.uriLiteral(tokens[i]);
          else if (word === 'function' || word === 'element') kind = word;
        }
        if (kind && uri !== undefined) this.defaults[kind] = uri;
        break;
      }
      case 'VarDecl':   // a global variable is visible everywhere
        for (const o of this.open.splice(this.openSince(begin))) o.scopeBegin = 0;
        break;
      case 'CopyModifyExpr':   // [copy, $v, :=, source, (',', $v, :=, source)*, modify, expr, return, expr]
        for (let k = 1; k + 2 < count - 4; k += 4) {   // a copy variable is visible behind its own source expression
          const v = this.open.find(o => o.begin === start(stack[base + k]));
          if (v) v.scopeBegin = tokens[stack[base + k + 2].last].end;
        }
        for (const o of this.open.splice(this.openSince(begin))) o.scopeEnd = end;
        break;
      default:
        if (BINDINGS.has(name))   // the variables declared inside become visible behind the binding
          for (let i = this.openSince(begin); i < this.open.length; i++) this.open[i].scopeBegin = end;
        else if (SCOPES.has(name))
          for (const o of this.open.splice(this.openSince(begin))) o.scopeEnd = end;
    }
  }
}
