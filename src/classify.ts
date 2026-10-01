import { XQuery } from './parser/XQuery.ts';

/** Standard LSP semantic token types only, so any client can map them. */
export const tokenTypes = [
  'keyword', 'string', 'number', 'operator', 'comment', 'regexp', 'decorator',
  'variable', 'function', 'method', 'parameter', 'namespace', 'type', 'class', 'property', 'enumMember',
] as const;
export type TokenType = (typeof tokenTypes)[number];

/** A terminal; `type` is 'name' while a name token is waiting for its role, undefined for plain text. */
export interface Raw { begin: number; end: number; type: TokenType | 'name' | undefined; qualified: boolean }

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

const cache = new Map<string, TokenType | 'name' | undefined>();
export function terminalType(name: string): TokenType | 'name' | undefined {
  if (name in TERMINALS) return TERMINALS[name];
  let t = cache.get(name);
  if (t === undefined && !cache.has(name)) {
    t = /^'[A-Za-z]/.test(name) ? 'keyword' : /^'/.test(name) ? 'operator' : undefined;
    cache.set(name, t);
  }
  return t;
}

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
const FOLDS: Record<string, 'region' | 'comment'> = {
  EnclosedExpr: 'region', ParenthesizedExpr: 'region', ArgumentList: 'region', PositionalArgumentList: 'region',
  MapConstructor: 'region', SquareArrayConstructor: 'region', Predicate: 'region',
  BracedSwitchCases: 'region', BracedTypeswitchCases: 'region', DirElemConstructor: 'region',
  CDataSection: 'region', StringConstructor: 'region', StringTemplate: 'region', DirCommentConstructor: 'comment',
};

/** The extent of something foldable, as offsets. */
export interface Fold { begin: number; end: number; kind: 'region' | 'comment' }

export type DeclarationKind = 'function' | 'variable' | 'namespace' | 'module' | 'option' | 'type';

/** A declaration of the prolog, for the outline: the whole declaration, and the name within it. */
export interface Declaration {
  kind: DeclarationKind; name: string; detail?: string;
  begin: number; end: number; nameBegin: number; nameEnd: number;
}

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

/** A run of tokens `first..last` (indices into `tokens`); `name` while it still awaits a role. */
interface Entry { first: number; last: number; name: boolean }

/** Collects terminals, and uses nonterminal events to turn names into variables, functions, types, ... */
export class Classifier implements XQuery.BottomUpEventHandler {
  readonly tokens: Raw[] = [];
  readonly declarations: Declaration[] = [];
  readonly folds: Fold[] = [];
  private input = '';
  private body: { begin: number; end: number } | undefined;   // the function body completed last
  private stack: Entry[] = [];
  private dollar = false;
  /** End of the last terminal the parser has shifted, i.e. how far the input was successfully parsed. */
  consumed = 0;

  reset(input?: string): void {
    this.stack.length = 0;
    if (input !== undefined) this.input = input;
  }   // also called when the parser is restarted: keep the tokens

  terminal(name: string, begin: number, end: number): void {
    // a name token may be claimed by its parent directly, e.g. a URIQualifiedName in a function name
    this.stack.push({ first: this.tokens.length, last: this.tokens.length, name: !this.dollar && terminalType(name) === 'name' });
    this.consumed = end;
    this.add(name, begin, end);
  }

  nonterminal(name: string, begin: number, end: number, count: number): void {
    const stack = this.stack, base = stack.length - count;
    const role = ROLES[name], isName = NAMES.has(name), declaration = DECLARATIONS[name];
    if (name === 'FunctionBody') this.body = { begin, end };
    const fold = FOLDS[name];
    if (fold) this.folds.push({ begin, end, kind: fold });
    if (count === 1 && !role && !isName && !declaration) return;   // chain rule: the child stands for the parent
    if (count === 0) { stack.push({ first: this.tokens.length, last: this.tokens.length - 1, name: false }); return; }
    const entry: Entry = { first: stack[base].first, last: stack[stack.length - 1].last, name: isName };
    if (role) for (let i = base; i < stack.length; i++) if (stack[i].name) this.give(stack[i], role);
    if (isName) for (let i = entry.first; i <= entry.last; i++) if (this.tokens[i].type === 'keyword') this.tokens[i].type = 'name';
    if (declaration) this.declare(declaration.kind, declaration.role, begin, end, entry);
    stack.length = base;
    stack.push(entry);
  }

  /** The parser has stopped at this token, which is not part of any event. */
  skipped(name: string, begin: number, end: number): void {
    this.add(name, begin, end);
  }

  private add(name: string, begin: number, end: number): void {
    let type = terminalType(name);
    // a name right after `$` is a variable, whatever its (possibly keyword) spelling
    if (this.dollar && type) type = 'variable';
    this.dollar = name === "'$'";
    this.tokens.push({ begin, end, type, qualified: name === 'NonKeywordQName' || name === 'URIQualifiedName' || name === 'Wildcard' });
  }

  private declare(kind: DeclarationKind, role: TokenType, begin: number, end: number, e: Entry): void {
    const text = this.input, tokens = this.tokens;
    const isDollar = (t: Raw) => t.end - t.begin === 1 && text[t.begin] === '$';
    const find = (type: TokenType, from = e.first) => {
      for (let i = from; i <= e.last; i++) if (tokens[i].type === type && !isDollar(tokens[i])) return i;
      return -1;
    };
    const unquote = (t: Raw) => text.slice(t.begin + 1, t.end - 1);
    let n = find(role), name: string, detail: string | undefined;
    if (n >= 0) {
      const uri = find('string', n + 1);
      name = text.slice(tokens[n].begin, tokens[n].end);
      if (kind === 'variable') name = '$' + name;
      if (uri >= 0 && (kind === 'namespace' || kind === 'module')) detail = unquote(tokens[uri]);
      if (kind === 'function') detail = this.signature(tokens[n].end, end, e);
    } else if (kind === 'module' && (n = find('string')) >= 0) name = unquote(tokens[n]);   // import without prefix
    else return;
    const first = kind === 'variable' && n > 0 && isDollar(tokens[n - 1]) ? n - 1 : n;
    this.declarations.push({ kind, name, detail, begin, end, nameBegin: tokens[first].begin, nameEnd: tokens[n].end });
  }

  /** The text between the name of a function and its body (or `external`): its parameters and result type. */
  private signature(from: number, end: number, e: Entry): string {
    const last = this.tokens[e.last];
    let to = this.body?.end === end ? this.body.begin : end;   // an enclosing function's body is not ours
    if (to === end && this.input.slice(last.begin, last.end) === 'external') to = last.begin;
    let detail = '', prev = from;
    for (let i = e.first; i <= e.last; i++) {   // the tokens only: whitespace and comments lie between them
      const t = this.tokens[i], text = this.input.slice(t.begin, t.end);
      if (t.begin < from || t.begin >= to) continue;
      if (t.begin > prev && detail && !'(['.includes(detail.at(-1)!) && !',)]'.includes(text[0])) detail += ' ';   // a gap is one space
      detail += text;
      prev = t.end;
    }
    return detail.replace(/\s+/g, ' ');
  }

  private give(e: Entry, role: TokenType): void {
    for (let i = e.first; i <= e.last; i++) this.tokens[i].type = role;
    e.name = false;
  }
}
