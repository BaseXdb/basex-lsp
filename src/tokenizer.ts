import { XQuery } from './parser/XQuery.ts';
import { Classifier, type Declaration, type Fold, type Raw, type TokenType } from './classify.ts';

export { tokenTypes, type Declaration, type TokenType } from './classify.ts';

export interface Token { line: number; start: number; length: number; type: TokenType }

/** A syntax error, as offsets into the text. */
export interface ParseError { begin: number; end: number; message: string }

/** Lines `startLine..endLine` can be folded; the first line stays visible. */
export interface FoldingRange { startLine: number; endLine: number; kind?: 'comment' }

export interface Analysis { tokens: Token[]; errors: ParseError[]; declarations: Declaration[]; folds: FoldingRange[] }

/** An error is reported only after this many lines were parsed since the last restart; others are follow-ons. */
const RESYNC_LINES = 2;

const EXPECTED_NAMES: Record<string, string> = {
  StringLiteral: 'string', IntegerLiteral: 'number', DecimalLiteral: 'number', DoubleLiteral: 'number',
  NonKeywordQName: 'name', UnreservedNCName: 'name', URIQualifiedName: 'name', EOF: 'end of query',
};
const NOISE = new Set(['S', "'(:'", "':)'", 'CommentContents']);

function describe(parser: XQuery.Parser, e: XQuery.ParseException, text: string, consumed: number): ParseError | undefined {
  const begin = e.getBegin(), end = e.getEnd();
  if (e.isAmbiguousInput()) return { begin, end, message: 'Ambiguous input' };

  const expected = [...new Set(parser.getExpectedTokenSet(e).filter(t => !NOISE.has(t)).map(t => EXPECTED_NAMES[t] ?? t))];
  const hint = expected.length > 0 && expected.length <= 5 ? `; expected ${expected.join(' or ')}` : '';
  if (parser.getExpectedTokenSet(e).includes("':)'")) {
    const open = text.lastIndexOf('(:', begin);
    return { begin: open < 0 ? begin : open, end: text.length, message: 'Unterminated comment' };
  }
  const token = parser.getOffendingToken(e);   // null for lexical errors, which only know the position
  if (token === 'EOF' || begin >= text.length) {   // at the end: point at the last character before it
    if (consumed === 0) return undefined;   // nothing but whitespace and comments: an empty query is not worth an error
    let last = text.slice(0, begin).search(/\S\s*$/);
    if (last > 0 && /[\uDC00-\uDFFF]/.test(text[last]) && /[\uD800-\uDBFF]/.test(text[last - 1])) last--;   // surrogate pair
    const size = last < 0 ? 0 : String.fromCodePoint(text.codePointAt(last)!).length;
    return { begin: Math.max(last, 0), end: Math.max(last, 0) + size, message: 'Unexpected end of query' + hint };
  }
  let found = token != null ? text.slice(begin, end) : /^\S*/.exec(text.slice(begin, begin + 40))![0];
  if (found === '') found = String.fromCodePoint(text.codePointAt(begin)!);   // a character the parser rejects, e.g. a no-break space
  const shown = /^[\s\p{C}]/u.test(found) ? `U+${found.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}` : found;
  return { begin, end: begin + found.length, message: `Unexpected '${shown}'${hint}` };
}

function lines(text: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * Runs the parser; after a syntax error, restarts it at the error position, or behind the offending token.
 * Only the first error, and errors after enough successfully parsed lines, are reported.
 */
function parse(text: string): { terminals: Raw[]; errors: ParseError[]; declarations: Declaration[]; folds: Fold[] } {
  const classifier = new Classifier();
  const parser = new XQuery.Parser(text, classifier);
  const errors: ParseError[] = [];
  for (let from = 0; ;) {
    try {
      parser.parse_Module();
      break;
    } catch (e) {
      if (!(e instanceof XQuery.ParseException)) throw e;
      const begin = e.getBegin(), token = parser.getOffendingToken(e);
      if (errors.length === 0 || lines(text, from, Math.max(classifier.consumed, from)) >= RESYNC_LINES) {
        const error = describe(parser, e, text, classifier.consumed);
        if (error) errors.push(error);
      }
      if (begin > from) from = begin;   // the rest may be a fresh start, e.g. a missing separator
      else if (token == null) from = begin + 1;
      else { classifier.skipped(token, begin, e.getEnd()); from = Math.max(e.getEnd(), begin + 1); }
      if (from >= text.length) break;
      parser.reset(0, from, from);
    }
  }
  return { terminals: classifier.tokens, errors, declarations: classifier.declarations, folds: classifier.folds };
}

const CLOSERS = ['}', ')', ']', '</', '-->', ']]>'];

/** Folding ranges for the extents; a closing delimiter on a line of its own stays visible, and one range per start line. */
function foldingRanges(text: string, nodes: Fold[]): FoldingRange[] {
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) lineStarts.push(i + 1);
  }
  const lineOf = (offset: number) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const ranges = new Map<number, FoldingRange>();
  for (const { begin, end, kind } of nodes) {
    const startLine = lineOf(begin);
    let endLine = lineOf(Math.max(end - 1, begin));
    if (endLine <= startLine) continue;   // single line: nothing to fold
    if (kind !== 'comment') {
      let i = lineStarts[endLine];
      while (i < end && (text[i] === ' ' || text[i] === '\t')) i++;
      if (CLOSERS.some(c => text.startsWith(c, i))) endLine--;
    }
    if (endLine <= startLine) continue;
    const known = ranges.get(startLine);
    if (!known || endLine < known.endLine) ranges.set(startLine, kind === 'comment' ? { startLine, endLine, kind } : { startLine, endLine });
  }
  return [...ranges.values()].sort((a, b) => a.startLine - b.startLine);
}

/** Tokens and errors of an XQuery text; tokens are terminals with roles, plus comments (which the parser skips). */
export function analyze(text: string): Analysis {
  const { terminals, errors, declarations, folds: nodes } = parse(text);
  const out: Token[] = [];
  let line = 0, lineStart = 0, pos = 0;

  const advance = (to: number) => {   // move line bookkeeping forward to offset `to`
    for (; pos < to; pos++) {
      const c = text.charCodeAt(pos);
      if (c === 10 || (c === 13 && text.charCodeAt(pos + 1) !== 10)) { line++; lineStart = pos + 1; }
    }
  };
  const emit = (begin: number, end: number, type: TokenType) => {   // one token per line
    for (let s = begin; s < end;) {
      advance(s);
      let e = s;
      while (e < end && text.charCodeAt(e) !== 10 && text.charCodeAt(e) !== 13) e++;
      if (e > s) out.push({ line, start: s - lineStart, length: e - s, type });
      s = e + (text.startsWith('\r\n', e) ? 2 : 1);
    }
  };

  let prev = 0, run: { begin: number; end: number; type: TokenType } | undefined;
  const flush = () => { if (run) emit(run.begin, run.end, run.type); run = undefined; };
  const add = (begin: number, end: number, type: TokenType) => {   // merge adjacent pieces of one type
    if (run && run.type === type && run.end === begin) run.end = end;
    else { flush(); run = { begin, end, type }; }
  };
  const comments = (from: number, to: number) => {   // the gap holds only whitespace and (nested) comments
    for (let i = from; i < to;) {
      if (!text.startsWith('(:', i)) { i++; continue; }
      let depth = 0, j = i;
      do {
        if (text.startsWith('(:', j)) { depth++; j += 2; }
        else if (text.startsWith(':)', j)) { depth--; j += 2; }
        else j++;
      } while (depth > 0 && j < to);
      add(i, Math.min(j, to), 'comment');
      nodes.push({ begin: i, end: Math.min(j, to), kind: 'comment' });
      i = j;
    }
  };

  for (const t of terminals) {
    if (t.begin < prev) continue;
    comments(prev, t.begin);
    prev = t.end;
    if (t.type === undefined || t.type === 'name') continue;
    const uri = text.startsWith('Q{', t.begin), colon = t.qualified && text[t.begin] !== '*' ? text.indexOf(uri ? '}' : ':', t.begin) : -1;
    if (colon >= t.begin && colon < t.end) {   // prefix:local, Q{uri}local
      add(t.begin, uri ? colon + 1 : colon, 'namespace');
      add(colon + 1, t.end, t.type);
    } else add(t.begin, t.end, t.type);
  }
  comments(prev, text.length);
  flush();
  return { tokens: out, errors, declarations, folds: foldingRanges(text, nodes) };
}

export const tokenize = (text: string) => analyze(text).tokens;
