import { XQuery } from './parser/XQuery.ts';

/**
 * Messages for syntax errors, as BaseX issues them: a port of `syntaxError` and `lexical` of `RExQueryParser` (basex-core).
 * The generated parser only says where the text is wrong, and which tokens it would have accepted (more than are possible,
 * as states are merged). The cascade below turns this into the message that a person expects, where it probes the parser
 * with the text up to the error, followed by a token that might have been missing.
 *
 * The cases in `test/shared/syntax-errors.json` are the contract between this code and BaseX: keep both in step.
 */

/** A syntax error: BaseX's name, message and position, and the extent that an editor marks. */
export interface SyntaxIssue {
  /** The name of the message in BaseX (`QueryError`). */
  kind: string;
  /** The error code of XQuery: syntax errors are XPST0003, but for the invalid character reference. */
  code: string;
  message: string;
  /** The offset that BaseX reports (its column is one more); it is not always the start of what is wrong. */
  position: number;
  /** The extent to mark. */
  begin: number;
  end: number;
}

/** The messages of BaseX (`QueryError`), by name; each `%` is replaced by an argument. */
const TEMPLATES: Record<string, string> = {
  KEYSPEC_X: 'Expecting specifier after lookup operator%.',
  UNEXPRETURN: "Unexpected 'return'.",
  EXPECTAFTER_X_X: "Expecting % after '%'.",
  EXPREMPTY: 'Unknown function or expression.',
  MODEXPR: 'No expression allowed in a library module.',
  QUERYSEMI: "Unexpected ';', expressions are separated by ','.",
  QUERYEND_X: "Unexpected '%'.",
  WRONGCHAR_X_X: "Expecting '%'%.",
  FLWORRETURN: "Incomplete FLWOR expression, expecting 'return'.",
  NOQUOTE_X: 'Expecting quote%.',
  COMCLOSE: 'Unclosed XQuery comment (: ...',
  INCOMPLETE: 'Incomplete expression.',
  SYNTAX_X: 'Syntax error%.',
  NUMBER_X: "Incomplete number: '%'.",
  INVENTITY_X: "Invalid entity: '%'.",
  INVCHARREF_X: 'Invalid XML character: %.',
};

/** The error codes that are not XPST0003 (`QueryError`), by name. */
const CODES: Record<string, string> = { INVCHARREF_X: 'XQST0090' };

/** Maximum number of expected tokens that are listed. */
const MAX_EXPECTED = 3;
/** Maximum offset up to which the parser is probed (every probe parses the text before the error). */
const MAX_PROBE = 20_000;

/** Operators that are followed by an operand. */
const OPERATORS = new Set(['+', '-', '*', '|', '||', '!', '!=', '=', '<=', '>=', '<<', '>>', '=>', '->', '/', '//', ':=', 'and', 'or', 'to',
  'eq', 'ne', 'lt', 'le', 'gt', 'ge', 'is', 'union', 'intersect', 'except', 'div', 'idiv', 'mod']);

/** Keywords that are parsed as names, by what must follow them. */
const KEYWORD_HINTS = new Map<string, string>();
for (const [follow, ...keywords] of [
  ["'$'", 'for', 'let', 'some', 'every', 'copy'], ["'node'", 'delete', 'insert', 'rename'],
  ["'node' or 'value of'", 'replace'], ["'('", 'switch', 'typeswitch', 'if'],
  ["name and '{'", 'element', 'attribute', 'processing-instruction', 'namespace'],
  ["'{'", 'text', 'comment', 'document', 'map', 'array'], ["'(' or '{'", 'function', 'fn'],
]) for (const k of keywords) KEYWORD_HINTS.set(k, follow);

// built from strings: TypeScript rejects ranges that follow a class escape in a pattern literal
const NC_START = new RegExp('^[A-Za-z_\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}]$', 'u');
const NC_CHAR = new RegExp('^[A-Za-z0-9_.\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C\u200D\u203F\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}\\-]$', 'u');

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
const isNCStart = (c: string | undefined) => c !== undefined && NC_START.test(c);
const isNCChar = (c: string | undefined) => c !== undefined && NC_CHAR.test(c);
/** A character of XML 1.1. */
export const validChar = (n: number) => (n >= 1 && n <= 0xD7FF) || (n >= 0xE000 && n <= 0xFFFD) || (n >= 0x10000 && n <= 0x10FFFF);

/** Names of characters that do not show, as in `Strings.describe` of BaseX (the Unicode names; others are given by their code point). */
const CHARACTER_NAMES: Record<number, string> = {
  0x0: 'NULL', 0x20: 'SPACE', 0xA0: 'NO-BREAK SPACE', 0x1680: 'OGHAM SPACE MARK', 0x2000: 'EN QUAD', 0x2001: 'EM QUAD', 0x2002: 'EN SPACE', 0x2003: 'EM SPACE',
  0x2004: 'THREE-PER-EM SPACE', 0x2005: 'FOUR-PER-EM SPACE', 0x2006: 'SIX-PER-EM SPACE', 0x2007: 'FIGURE SPACE', 0x2008: 'PUNCTUATION SPACE', 0x2009: 'THIN SPACE',
  0x200A: 'HAIR SPACE', 0x200B: 'ZERO WIDTH SPACE', 0x2028: 'LINE SEPARATOR', 0x2029: 'PARAGRAPH SEPARATOR', 0x202F: 'NARROW NO-BREAK SPACE',
  0x205F: 'MEDIUM MATHEMATICAL SPACE', 0x3000: 'IDEOGRAPHIC SPACE', 0xFEFF: 'ZERO WIDTH NO-BREAK SPACE',
};

/** A character as BaseX shows it in a message: itself, or its name if it is a space or not valid in XML 1.0. */
function describe(c: string): string {
  const cp = c.codePointAt(0)!;
  const valid10 = cp === 9 || cp === 10 || cp === 13 || (cp >= 0x20 && cp <= 0xD7FF) || (cp >= 0xE000 && cp <= 0xFFFD) || (cp >= 0x10000 && cp <= 0x10FFFF);
  if (valid10 && !/^\p{Z}/u.test(c)) return c;
  return CHARACTER_NAMES[cp] ?? 'U+' + cp.toString(16).toUpperCase().padStart(4, '0');
}

/** The message of a kind, with the arguments filled in. */
export function messageOf(kind: string, ...args: string[]): string {
  let i = 0;
  return TEMPLATES[kind].replace(/%/g, () => args[i++] ?? '');
}

/** The extent of an error: the end of the text where the parser does not tell (it does not for an unterminated comment). */
export const extentOf = (e: XQuery.ParseException, text: string): [number, number] => [e.getBegin() ?? text.length, e.getEnd() ?? text.length];

/** Whether the generated parser accepts a text; with `prefix`, also a text that is too short (the error is at its end). */
function accepts(text: string, prefix: boolean): boolean {
  try {
    new XQuery.Parser(text, { reset() {}, terminal() {}, nonterminal() {}, ambiguity() {} }).parse_Module();
    return true;
  } catch (e) {
    if (!(e instanceof XQuery.ParseException)) throw e;
    return prefix && extentOf(e, text)[0] >= text.length;
  }
}

/** Whether the generated parser accepts a text as a library module. */
function isLibraryModule(text: string): boolean {
  let library = false;
  const handler = { reset() {}, terminal() {}, nonterminal(id: number) { if (XQuery.Parser.getNonterminalName(id) === 'LibraryModule') library = true; }, ambiguity() {} };
  try {
    new XQuery.Parser(text, handler).parse_Module();
  } catch (e) {
    if (!(e instanceof XQuery.ParseException)) throw e;
    return false;
  }
  return library;
}

/**
 * Explains the syntax error of the parser.
 * @param consumed how much the parser has consumed before the error (0: the text holds nothing but whitespace and comments)
 * @returns the error; `undefined` for an empty query, which is not worth an error
 */
export function explain(parser: XQuery.Parser, e: XQuery.ParseException, text: string, consumed: number): SyntaxIssue | undefined {
  const length = text.length;
  const [begin, tokenEnd] = extentOf(e, text);
  const token = parser.getOffendingToken(e);   // null for lexical errors, which only know the position
  let pos = begin;

  const at = (p: number) => text.codePointAt(p) ?? 0;
  /** The code point at an offset, as a string (empty at the end). */
  const cpAt = (p: number) => p < length ? String.fromCodePoint(at(p)) : '';
  const current = () => cpAt(pos);
  /** `, found 'x'`: the name, the number or the symbol at the position; nothing at the end. */
  const found = () => {
    if (pos >= length) return '';
    const first = cpAt(pos);
    let end = pos + first.length;
    if (isNCStart(first) || isDigit(first)) {
      for (;;) {
        const c = cpAt(end);
        if (c !== '' && isNCChar(c)) end += c.length;
        else if (c === ':' && isNCStart(cpAt(end + 1))) end++;
        else break;
      }
    }
    const shown = text.slice(pos, end);
    return `, found '${shown.length === first.length ? describe(first) : shown}'`;
  };
  const remaining = () => {
    const stop = Math.min(length, pos + 15), nl = text.indexOf('\n', pos);
    return text.slice(pos, nl >= 0 && nl < stop ? nl : stop) + (stop === length ? '' : '...');
  };
  /** The end of a token that starts at the position: that of the parser at the error, the name or symbol elsewhere. */
  const endAt = (p: number) => {
    if (p === begin && token != null && tokenEnd > p) return tokenEnd;
    const c = text.codePointAt(p);
    if (c === undefined) return p;
    let end = p + String.fromCodePoint(c).length;
    if (isNCStart(String.fromCodePoint(c)) || isDigit(String.fromCodePoint(c))) while (end < length && /[\w.-]/.test(text[end])) end++;
    return end;
  };

  const issue = (kind: string, args: string[], from = pos, to?: number, position = pos): SyntaxIssue | undefined => {
    const message = messageOf(kind, ...args);
    if (from >= length) {   // at the end: point at the last character before it
      if (consumed === 0) return undefined;
      let last = text.slice(0, from).search(/\S\s*$/);
      if (last > 0 && /[\uDC00-\uDFFF]/.test(text[last]) && /[\uD800-\uDBFF]/.test(text[last - 1])) last--;   // surrogate pair
      const size = last < 0 ? 0 : String.fromCodePoint(text.codePointAt(last)!).length;
      return { kind, code: CODES[kind] ?? 'XPST0003', message, position, begin: Math.max(last, 0), end: Math.max(last, 0) + size };
    }
    let end = to ?? endAt(from);
    if (end <= from) end = from + (String.fromCodePoint(text.codePointAt(from) ?? 32).length);
    return { kind, code: CODES[kind] ?? 'XPST0003', message, position, begin: from, end };
  };

  /** Consumes an entity or a character; the error is where it is wrong. */
  const entity = (): SyntaxIssue | undefined | 'ok' => {
    const start = pos;
    const error = (kind: string) => {
      const sub = text.slice(start, Math.min(start + 20, length)), semi = sub.indexOf(';');
      return issue(kind, [semi < 0 ? sub + '...' : sub.slice(0, semi + 1)], Math.min(start, length), Math.max(pos, start + 1));
    };
    if (text[pos] !== '&') { pos += cpAt(pos).length || 1; return 'ok'; }
    pos++;
    if (text[pos] === '#') {
      pos++;
      const base = text[pos] === 'x' ? (pos++, 16) : 10;
      let n = 0, ok = true;
      for (;;) {
        const c = text[pos];
        if (!(isDigit(c) || (base === 16 && c !== undefined && /[a-fA-F]/.test(c)))) return error('INVENTITY_X');
        n = n * base + parseInt(c, 16);
        if (n > 0x10FFFF) { n = 0x10FFFF + 1; ok = false; }
        pos++;
        if (text[pos] === ';') { pos++; break; }
      }
      return !ok || !validChar(n) ? error('INVCHARREF_X') : 'ok';
    }
    const name = ['lt', 'gt', 'amp', 'quot', 'apos'].find(n => text.startsWith(n, pos));
    if (name) pos += name.length; else return error('INVENTITY_X');
    if (text[pos] !== ';') return error('INVENTITY_X');
    pos++;
    return 'ok';
  };

  const numberError = (end: number) => {
    const number = text.slice(pos, end), start = pos;
    pos = end;
    return issue('NUMBER_X', [number], start, end, end);
  };

  /** The lexical errors: invalid entities, incomplete numbers. */
  const lexical = (others: string[]): SyntaxIssue | undefined | 'none' => {
    const c = text[pos];
    if (c === '&' && others.includes('PredefinedEntityRef')) {
      const r = entity();
      return r === 'ok' ? 'none' : r;
    }
    if (c === '"' || c === "'") {   // a string literal: entities are replaced, a doubled quote is an escaped quote
      for (pos++; pos < length;) {
        if (text[pos] !== c) { const r = entity(); if (r !== 'ok') return r; }
        else if (text[pos + 1] === c) pos += 2;
        else return 'none';
      }
    } else if (isDigit(c) && others.includes('IntegerLiteral')) {
      let end = pos;
      while (isDigit(text[end])) end++;
      if (text[end] === '.') for (end++; isDigit(text[end]); end++);
      if (text[end] === 'e' || text[end] === 'E') {
        end++;
        if (text[end] === '+' || text[end] === '-') end++;
        if (end >= length || !isDigit(text[end])) return numberError(end);
        while (isDigit(text[end])) end++;
      }
      if (end < length && isNCStart(String.fromCodePoint(text.codePointAt(end)!))) return numberError(end);
    }
    return 'none';
  };

  const probe = (query: string, prefix: boolean) => pos <= MAX_PROBE && accepts(query, prefix);
  /** The text up to the position, followed by a token. */
  const append = (continuation: string) => text.slice(0, pos) + ' ' + continuation;
  /** The name or the symbols before the position. */
  const lastToken = () => {
    let end = pos;
    while (end > 0 && text.charCodeAt(end - 1) <= 32) end--;
    let start = end;
    const name = start > 0 && isNCChar(text[start - 1]);
    while (start > 0 && text.charCodeAt(start - 1) > 32 && isNCChar(text[start - 1]) === name) start--;
    return text.slice(start, end);
  };

  // Elvis operator: a colon follows a question mark, where a key specifier is expected
  let p = pos;
  while (p > 0 && text.charCodeAt(p - 1) <= 32) p--;
  if (text[pos] === ':' && p > 0 && text[p - 1] === '?') return issue('KEYSPEC_X', [`${found()} (maybe: otherwise)`]);

  // expected tokens: literals and others (whitespace and comments are always allowed)
  const tokens: string[] = [], others: string[] = [];
  for (const t of parser.getExpectedTokenSet(e)) {
    if (t === 'S' || t === "'(:'") continue;
    if (t.length > 2 && t[0] === "'") tokens.push(t.slice(1, -1).replace(/''/g, "'"));
    else others.push(t);
  }
  // a character that no token starts with, and that does not show (a no-break space): say which one it is
  if (pos < length && !others.includes('CommentContents') && /^([^\S \t\r\n]|\p{C})/u.test(current())) return issue('SYNTAX_X', [found()]);

  const lex = lexical(others);
  if (lex !== 'none') return lex;
  pos = begin;

  // the text up to the offending token is a complete module
  if (pos > 0 && probe(text.slice(0, pos), false)) {
    // a keyword was parsed as a name, and an operand follows
    const last = lastToken(), cp = current();
    if (isNCStart(cp) || isDigit(cp) || cp === '"' || cp === "'" || cp === '$' || cp === '{') {
      if (last === 'return') return issue('UNEXPRETURN', []);
      const follow = KEYWORD_HINTS.get(last);
      if (follow !== undefined) return issue('EXPECTAFTER_X_X', [follow, last]);
    }
    if (cp === '(') return issue('EXPREMPTY', []);
    const rest = remaining();
    if (pos <= MAX_PROBE && isLibraryModule(text.slice(0, pos))) return issue('MODEXPR', [], pos, undefined, pos + 1);   // a library module is followed by an expression
    return issue(rest.startsWith(';') ? 'QUERYSEMI' : 'QUERYEND_X', [rest], pos, undefined, pos + 1);
  }

  if (tokens.includes(':=') && (current() === '=' || current() === ':')) return issue('WRONGCHAR_X_X', [':=', found()]);
  // incomplete FLWOR expression
  if (tokens.includes('return') && tokens.length > 1 && probe(append('return 1'), false)) return issue('FLWORRETURN', []);
  const last = lastToken();
  if (OPERATORS.has(last) && probe(append('1'), true)) return issue('EXPECTAFTER_X_X', ['expression', last]);
  // the innermost open parenthesis, bracket or brace (keywords are also valid names)
  let closing: string | undefined, count = 0;
  for (const delimiter of [')', ']', '}']) {
    if (tokens.includes(delimiter) && probe(append(delimiter), true)) { closing = delimiter; count++; }
  }
  if (count === 1) return issue('WRONGCHAR_X_X', [closing!, found()]);
  if (tokens.length === 0 && others.length === 1 && others[0] === 'StringLiteral') return issue('NOQUOTE_X', [found()]);
  if (tokens.length === 1 && tokens[0] === ':)' && others.length === 1 && others[0] === 'CommentContents') {
    const open = text.lastIndexOf('(:', begin);   // the extent is the comment; BaseX points to the end of the text
    return issue('COMCLOSE', [], open < 0 ? begin : open, length, length);
  }
  if (others.length === 0 && tokens.length > 0 && tokens.length <= MAX_EXPECTED) return issue('WRONGCHAR_X_X', [tokens.join("' or '"), found()]);
  // the text ends before the expression is complete
  const f = found();
  return f === '' ? issue('INCOMPLETE', []) : issue('SYNTAX_X', [f]);
}
