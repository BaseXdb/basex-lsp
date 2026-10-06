import { XQuery } from './parser/XQuery.ts';
import type { Declaration, DeclarationKind, Fold, Hint, Import, Literal, Occurrence, TokenType } from './model.ts';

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
  TypeName: 'type', ItemTypeDecl: 'type', NominativeRecordTypeDecl: 'type',
  DirElemConstructor: 'class', ElementName: 'class', CompNodeName: 'class', CompNodeNCName: 'class', MarkedNCName: 'class',
  DirAttributeList: 'property', AttributeName: 'property', NameTest: 'property', Selector: 'property',
  FieldName: 'property', KeySpecifier: 'property', JNodeType: 'property', OptionDecl: 'property',
  FTExtensionOption: 'property', DecimalFormatDecl: 'property', ProcessingInstructionNodeType: 'property',
  KeywordArgument: 'parameter', Annotation: 'decorator', Pragma: 'decorator', QNameLiteral: 'enumMember',
};

/** Nonterminals whose multi-line extent can be folded, with the kind of fold. */
const FOLDS: Record<string, 'region' | 'comment' | 'list'> = {
  EnclosedExpr: 'region', ParenthesizedExpr: 'region', ArgumentList: 'region', PositionalArgumentList: 'region',
  MapConstructor: 'region', SquareArrayConstructor: 'region', Predicate: 'region',
  BracedSwitchCases: 'region', BracedTypeswitchCases: 'region', DirElemConstructor: 'region',
  CDataSection: 'region', StringConstructor: 'region', StringTemplate: 'region', DirCommentConstructor: 'comment',
  ParamList: 'list', ParamListWithDefaults: 'list', Pragma: 'region', DirPIConstructor: 'region',
};

/** Declaring nonterminals, and the role of the token that names the declared thing. */
const DECLARATIONS: Record<string, { kind: DeclarationKind; role: TokenType }> = {
  FunctionDecl: { kind: 'function', role: 'function' },
  VarDecl: { kind: 'variable', role: 'variable' },
  NamespaceDecl: { kind: 'namespace', role: 'namespace' },
  ModuleDecl: { kind: 'module', role: 'namespace' },
  ModuleImport: { kind: 'module', role: 'namespace' },
  OptionDecl: { kind: 'option', role: 'property' },
  ItemTypeDecl: { kind: 'type', role: 'type' },
  NominativeRecordTypeDecl: { kind: 'type', role: 'type' },
};

/** Nonterminals that close the scope of the variables declared inside them. */
const SCOPES = new Set(['FLWORExpr', 'QuantifiedExpr', 'FunctionDecl', 'InlineFunctionExpr', 'CaseClause', 'TypeswitchCases', 'CopyModifyExpr']);

/** Nonterminals binding a variable for what follows them (but not for their own expression). */
const BINDINGS = new Set(['ForItemBinding', 'ForMemberBinding', 'ForEntryBinding', 'LetValueBinding', 'LetSequenceBinding',
  'LetArrayBinding', 'LetMapBinding', 'QuantifierBinding']);

/** Nonterminals tracked for occurrences, in addition to SCOPES and BINDINGS. */
const TRACKED = new Set(['FunctionBody', 'ModuleImport', 'BaseURIDecl', 'DefaultNamespaceDecl', 'ArrowTarget', 'VarRef', 'VarName', 'VarNameAndType', 'VarDecl', 'FunctionCall', 'NamedFunctionRef', 'TypeName',
  'PositionalArguments', 'KeywordArguments', 'ArgumentList', 'ParamWithDefault', 'ParamListWithDefaults']);

/** The value of the character references in the content of a string literal: the predefined entities, and &#N; and &#xH;. */
function decodeReferences(text: string): string {
  return text.replace(/&(?:(amp|lt|gt|quot|apos)|#(x[0-9A-Fa-f]+|[0-9]+));/g, (all, name: string | undefined, code: string | undefined) => {
    if (name) return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name]!;
    const point = code![0] === 'x' ? parseInt(code!.slice(1), 16) : parseInt(code!, 10);
    return point <= 0x10FFFF ? String.fromCodePoint(point) : all;
  });
}

/** A run of tokens `first..last` (indices into `tokens`); `name` while it still awaits a role. */
interface Entry {
  first: number; last: number; name: boolean;
  args?: number;                                   // an argument list: the number of arguments
  optional?: boolean;                              // a parameter with a default value
  params?: { arity: number; required: number };    // a parameter list
  call?: Occurrence;                               // a function call
}

/** What the classifier does when a nonterminal completes; nonterminals without a rule are chain rules or irrelevant. */
interface Rule {
  name?: boolean; role?: TokenType; declaration?: { kind: DeclarationKind; role: TokenType };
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

  terminal(name: string, begin: number, end: number): void {
    // a name token may be claimed by its parent directly, e.g. a URIQualifiedName in a function name
    this.stack.push({ first: this.tokens.length, last: this.tokens.length, name: this.token(name, begin, end).type === 'name' });
    this.consumed = end;
  }

  nonterminal(name: string, begin: number, end: number, count: number): void {
    const stack = this.stack, rule = RULES.get(name) ?? NO_RULE;
    if (count === 1 && rule === NO_RULE) return;   // a chain rule: the child stands for the parent
    if (rule.fold) this.folds.push({ begin, end, kind: rule.fold });
    if (count === 0) { stack.push({ first: this.tokens.length, last: this.tokens.length - 1, name: false }); return; }
    const base = stack.length - count;
    const entry: Entry = { first: stack[base].first, last: stack[stack.length - 1].last, name: !!rule.name };
    if (rule.role) for (let i = base; i < stack.length; i++) if (stack[i].name) this.give(stack[i], rule.role);
    if (rule.name) for (let i = entry.first; i <= entry.last; i++) if (this.tokens[i].type === 'keyword') this.tokens[i].type = 'name';
    if (rule.tracked) this.track(name, begin, end, count, entry);
    if (rule.declaration) this.declare(rule.declaration.kind, rule.declaration.role, begin, end, entry, base);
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

  private declare(kind: DeclarationKind, role: TokenType, begin: number, end: number, e: Entry, base: number): void {
    const text = this.input, tokens = this.tokens;
    const isDollar = (t: Raw) => t.end - t.begin === 1 && text[t.begin] === '$';
    const find = (type: TokenType, from = e.first) => {
      for (let i = from; i <= e.last; i++) if (tokens[i].type === type && !isDollar(tokens[i])) return i;
      return -1;
    };
    const unquote = (t: Raw) => this.literal(t).text;
    let n = find(role), name: string, detail: string | undefined, parameters: [number, number][] | undefined;
    if (n >= 0) {
      const uri = find('string', n + 1);
      name = text.slice(tokens[n].begin, tokens[n].end);
      if (kind === 'variable') name = '$' + name;
      if (uri >= 0 && (kind === 'namespace' || kind === 'module')) detail = unquote(tokens[uri]);
      if (kind === 'function') ({ detail, parameters } = this.signature(tokens[n].end, end, e));
    } else if (kind === 'module' && (n = find('string')) >= 0) name = unquote(tokens[n]);   // import without prefix
    else return;
    const first = kind === 'variable' && n > 0 && isDollar(tokens[n - 1]) ? n - 1 : n;
    this.declarations.push({ kind, name, detail, parameters, begin, end, nameBegin: tokens[first].begin, nameEnd: tokens[n].end });
    if (kind === 'function' || kind === 'type') {
      const params = this.stack.slice(base).find(k => k.params)?.params;
      const o = this.occurrence(kind, true, tokens[n].begin, n, n, params?.arity ?? 0);
      o.required = params?.required ?? 0;
    }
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
      case 'FunctionCall': entry.call = this.occurrence('function', false, start(first), first.first, first.last, second.args ?? 0); break;
      case 'ArrowTarget': if (first.call) first.call.arity!++; break;   // the left-hand side of the arrow is the first argument
      case 'NamedFunctionRef':
        this.occurrence('function', false, start(first), first.first, first.last, Number(this.text(stack[base + 2].first, stack[base + 2].last))); break;
      case 'TypeName': this.occurrence('type', false, start(first), first.first, first.last); break;
      // lists nest to the left: [list ',' item], or are flat: [item (',' item)*]
      case 'PositionalArguments': case 'KeywordArguments': entry.args = (first.args ?? 1) + ((count - 1) >> 1); break;
      case 'ArgumentList': entry.args = stack.slice(base).reduce((n, k) => n + (k.args ?? 0), 0); break;
      case 'ParamWithDefault': entry.optional = count > 1; break;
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
          else this.imports.push(imported = { namespace: literal, hints: [] });
        }
        break;
      }
      case 'BaseURIDecl': this.baseUri = this.literal(tokens[entry.last]).text; break;   // declare base-uri "uri"
      case 'DefaultNamespaceDecl': {   // declare [fixed] default (function|element) namespace "uri"
        let kind: 'function' | 'element' | undefined, uri: string | undefined;
        for (let i = entry.first; i <= entry.last; i++) {
          const word = this.text(i, i);
          if (tokens[i].type === 'string') uri = word.slice(1, -1);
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
