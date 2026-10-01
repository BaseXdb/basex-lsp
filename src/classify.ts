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

/** A run of tokens `first..last` (indices into `tokens`); `name` while it still awaits a role. */
interface Entry { first: number; last: number; name: boolean }

/** Collects terminals, and uses nonterminal events to turn names into variables, functions, types, ... */
export class Classifier implements XQuery.BottomUpEventHandler {
  readonly tokens: Raw[] = [];
  private stack: Entry[] = [];
  private dollar = false;
  /** End of the last terminal the parser has shifted, i.e. how far the input was successfully parsed. */
  consumed = 0;

  reset(): void { this.stack.length = 0; }   // also called when the parser is restarted: keep the tokens

  terminal(name: string, begin: number, end: number): void {
    this.stack.push({ first: this.tokens.length, last: this.tokens.length, name: false });
    this.consumed = end;
    this.add(name, begin, end);
  }

  nonterminal(name: string, _begin: number, _end: number, count: number): void {
    const stack = this.stack, base = stack.length - count;
    const role = ROLES[name], isName = NAMES.has(name);
    if (count === 1 && !role && !isName) return;   // chain rule: the child stands for the parent
    if (count === 0) { stack.push({ first: this.tokens.length, last: this.tokens.length - 1, name: false }); return; }
    const entry: Entry = { first: stack[base].first, last: stack[stack.length - 1].last, name: isName };
    if (role) for (let i = base; i < stack.length; i++) if (stack[i].name) this.give(stack[i], role);
    if (isName) for (let i = entry.first; i <= entry.last; i++) if (this.tokens[i].type === 'keyword') this.tokens[i].type = 'name';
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

  private give(e: Entry, role: TokenType): void {
    for (let i = e.first; i <= e.last; i++) this.tokens[i].type = role;
    e.name = false;
  }
}
