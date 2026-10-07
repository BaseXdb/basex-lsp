import { XQuery } from './parser/XQuery.ts';
import { Classifier } from './classify.ts';
import { namesOf, resolve } from './navigate.ts';
import { hasFnFunction } from './functions.ts';
import { findProblems } from './problems.ts';
import { findWarnings } from './warnings.ts';
import type { Analysis, Fold, FoldingRange, ParseError, Token, TokenType } from './model.ts';

/** An error is reported only after this many lines were parsed since the last restart; others are follow-ons. */
const RESYNC_LINES = 2;

const EXPECTED_NAMES: Record<string, string> = {
  StringLiteral: 'string', IntegerLiteral: 'number', DecimalLiteral: 'number', DoubleLiteral: 'number',
  NonKeywordQName: 'name', UnreservedNCName: 'name', URIQualifiedName: 'name', EOF: 'end of query',
};
const NOISE = new Set(['S', "'(:'", "':)'", 'CommentContents']);

function describe(parser: XQuery.Parser, e: XQuery.ParseException, text: string, consumed: number): ParseError | undefined {
  const begin = e.getBegin(), end = e.getEnd();
  if (e.isAmbiguousInput()) return { begin, end, message: 'Ambiguous in the grammar: this may be valid XQuery that the parser cannot read unambiguously', ambiguous: true };

  const tokens = parser.getExpectedTokenSet(e);
  const expected = [...new Set(tokens.filter(t => !NOISE.has(t)).map(t => EXPECTED_NAMES[t] ?? t))];
  const hint = expected.length > 0 && expected.length <= 5 ? `; expected ${expected.join(' or ')}` : '';
  if (tokens.includes("':)'")) {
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

/** The offsets at which the lines of the text begin; a line break is a line feed, a carriage return and a line feed, or a lone carriage return. */
export function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) starts.push(i + 1);
  }
  return starts;
}

/** The line containing an offset, found in the shared line-start index. */
function lineOf(starts: number[], offset: number): number {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= offset) lo = mid; else hi = mid - 1; }
  return lo;
}

/**
 * Runs the parser; after a syntax error, restarts it at the error position, or behind the offending token.
 * Only the first error, and errors after enough successfully parsed lines, are reported.
 */
function parse(text: string, lineStarts: number[]): { classifier: Classifier; errors: ParseError[] } {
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
      if (errors.length === 0 || lineOf(lineStarts, Math.max(classifier.consumed, from)) - lineOf(lineStarts, from) >= RESYNC_LINES) {
        const error = describe(parser, e, text, classifier.consumed);
        const last = errors[errors.length - 1];
        if (error && !(last && last.begin === error.begin && last.end === error.end)) errors.push(error);
      }
      if (begin > from) from = begin;   // the rest may be a fresh start, e.g. a missing separator
      else if (token == null) from = begin + 1;
      else { classifier.skipped(token, begin, e.getEnd()); from = Math.max(e.getEnd(), begin + 1); }
      if (from >= text.length) break;
      parser.reset(0, from, from);
    }
  }
  return { classifier, errors };
}

const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r';

/** The position that precedes the whitespace and the comments that end at `pos`; comments nest. */
function skipBack(text: string, pos: number): number {
  for (;;) {
    while (pos > 0 && isSpace(text[pos - 1])) pos--;
    if (pos < 2 || !text.startsWith(':)', pos - 2)) return pos;
    let depth = 1, i = pos - 3;   // behind the closer: back to its opener
    for (; i >= 0 && depth > 0; i--) {
      if (text.startsWith('(:', i)) { depth--; if (depth === 0) break; i--; }
      else if (text.startsWith(':)', i)) { depth++; i--; }
    }
    if (depth > 0) return pos;   // not a comment
    pos = i;
  }
}

/** The position that follows the whitespace and the comments that start at `pos`; comments nest. */
function skipForward(text: string, pos: number): number {
  for (;;) {
    while (pos < text.length && isSpace(text[pos])) pos++;
    if (!text.startsWith('(:', pos)) return pos;
    let depth = 1, i = pos + 2;
    while (i < text.length && depth > 0) {
      if (text.startsWith('(:', i)) { depth++; i += 2; }
      else if (text.startsWith(':)', i)) { depth--; i += 2; }
      else i++;
    }
    if (depth > 0) return pos;   // not closed
    pos = i;
  }
}

const CLOSERS = ['}', ')', ']', '</', '-->', ']]>', '?>', '#)'];

/** Folding ranges for the extents; a closing delimiter on a line of its own stays visible, and one range per start line. */
function foldingRanges(text: string, lineStarts: number[], nodes: Fold[]): FoldingRange[] {
  const ranges = new Map<number, FoldingRange>();
  for (const node of nodes) {
    let { begin, end } = node;
    const kind = node.kind === 'list' ? 'region' : node.kind;
    if (node.kind === 'list') {   // the parentheses around a list belong to the construct: the fold covers them, if they are there
      const before = skipBack(text, begin), after = skipForward(text, end);   // comments may lie between
      if (text[before - 1] === '(' && text[after] === ')') { begin = before - 1; end = after + 1; }
    }
    const startLine = lineOf(lineStarts, begin);
    let endLine = lineOf(lineStarts, Math.max(end - 1, begin));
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

/** A piece of a text with a colour: the extent, and the type of the token (or comment) that it is. */
export interface Span { begin: number; end: number; type: TokenType }

/**
 * The coloured spans of the text, in its order: the tokens of the classifier that have a type, split into the prefix and the local
 * part of a name, and the comments that the parser skips (`comment` is told of each); adjacent pieces of a type are one span.
 */
function colouredSpans(text: string, classifier: Classifier, comment: (begin: number, end: number) => void = () => {}): Span[] {
  const spans: Span[] = [];
  let prev = 0, run: Span | undefined;
  const flush = () => { if (run) spans.push(run); run = undefined; };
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
      comment(i, Math.min(j, to));
      i = j;
    }
  };

  for (const t of classifier.tokens) {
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
  return spans;
}

/** The coloured spans of an XQuery text: what a highlighter needs, without the names, the static errors and the other analysis. */
export function tokenSpans(text: string): Span[] {
  return colouredSpans(text, parse(text, lineStartsOf(text)).classifier);
}

/** The spans as tokens of one line each, as the semantic tokens of LSP have them; the spans are in the order of the text. */
function lineTokens(text: string, lineStarts: number[], spans: Span[]): Token[] {
  const out: Token[] = [];
  let line = 0;
  for (const { begin, end, type } of spans) {
    for (let s = begin; s < end;) {
      while (line + 1 < lineStarts.length && lineStarts[line + 1] <= s) line++;
      const next = line + 1 < lineStarts.length ? lineStarts[line + 1] : text.length;
      let e = Math.min(end, next);
      while (e > s && (text[e - 1] === '\n' || text[e - 1] === '\r')) e--;   // without the line end
      if (e > s) out.push({ line, start: s - lineStarts[line], length: e - s, type });
      s = next;
    }
  }
  return out;
}

/** Tokens and errors of an XQuery text; tokens are terminals with roles, plus comments (which the parser skips). */
export function analyze(text: string): Analysis {
  const lineStarts = lineStartsOf(text);
  const { classifier, errors } = parse(text, lineStarts);
  const { declarations, occurrences, folds: nodes } = classifier;
  const out = lineTokens(text, lineStarts, colouredSpans(text, classifier, (begin, end) => nodes.push({ begin, end, kind: 'comment' })));
  occurrences.sort((a, b) => a.begin - b.begin);
  const names = namesOf(declarations, classifier.defaults, classifier.bindings);
  resolve(occurrences, names, hasFnFunction);
  return { tokens: out, errors, declarations, folds: foldingRanges(text, lineStarts, nodes), text: classifier.content, problems: errors.length ? [] : findProblems({ declarations, occurrences, names, imports: classifier.imports }, classifier), warnings: errors.length ? [] : findWarnings(text, { declarations, occurrences, names }, classifier), tags: classifier.tags, nodeNames: { elements: [...classifier.elementNames].sort(), attributes: [...classifier.attributeNames].sort() }, occurrences, imports: classifier.imports, baseUri: classifier.baseUri, names };
}

/** The tokens of an XQuery text, one per line and colour: what `analyze` has as `tokens`, from the parse alone. */
export function tokenize(text: string): Token[] {
  const lineStarts = lineStartsOf(text);
  return lineTokens(text, lineStarts, colouredSpans(text, parse(text, lineStarts).classifier));
}
