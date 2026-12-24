import { XQuery } from './parser/XQuery.ts';
import { Classifier } from './classify.ts';
import { explain, extentOf } from './errors.ts';
import { isPrivate, namesOf, resolve } from './navigate.ts';
import { hasFnFunction } from './functions.ts';
import { findProblems } from './problems.ts';
import { findWarnings } from './warnings.ts';
import type { Analysis, Fold, FoldingRange, ParseError, Token, TokenType } from './model.ts';

/** An error is reported only after this many lines were parsed since the last restart; others are follow-ons. */
const RESYNC_LINES = 2;

function describe(parser: XQuery.Parser, e: XQuery.ParseException, text: string, consumed: number): ParseError | undefined {
  const issue = explain(parser, e, text, consumed);
  return issue && { begin: issue.begin, end: issue.end, message: issue.message, ...(issue.code === 'XPST0003' ? {} : { code: issue.code }) };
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
 * Whether the quote at an offset ends the value of an attribute of a direct element, with an enclosed expression that is not closed (`<e a="{"/>`):
 * if the expression were closed before it, the parser would expect the end of the start tag. The expected tokens of the lexical error alone do not tell.
 */
function closesAttribute(text: string, begin: number): boolean {
  const probe = new XQuery.Parser(`${text.slice(0, begin)}}${text[begin]}`, { reset() {}, terminal() {}, nonterminal() {}, ambiguity() {} });
  try {
    probe.parse_Module();
  } catch (e) {
    if (!(e instanceof XQuery.ParseException)) throw e;
    return probe.getExpectedTokenSet(e).includes("'/>'");
  }
  return false;
}

/**
 * What a lexical error cut off, if it is a construct that has no end: an unterminated comment (the empty string: it is no token), string, CDATA section,
 * processing instruction or pragma. Its content runs to the end of the text, and is not code: parsing it again would colour it as such.
 */
function cutOff(parser: XQuery.Parser, e: XQuery.ParseException, text: string, begin: number): string | undefined {
  const expected = parser.getExpectedTokenSet(e);
  if (expected.includes('CommentContents')) return '';
  for (const name of ['CDataSectionContents', 'DirPIContents', 'PragmaContents']) if (expected.includes(name)) return name;
  const quote = text[begin];
  if (quote !== '"' && quote !== "'") return undefined;
  for (let i = begin + 1; i < text.length; i++) {
    if (text[i] === quote) { if (text[i + 1] === quote) i++; else return undefined; }   // a doubled quote is part of the string
  }
  // parses everything before the quote again: only asked if no other quote follows, as it would be asked for every faulty string otherwise
  return closesAttribute(text, begin) ? undefined : 'StringLiteral';
}

/**
 * Runs the parser; after a syntax error, restarts it at the error position, or behind the offending token.
 * Only the first error, and errors after enough successfully parsed lines, are reported.
 */
function parse(text: string, lineStarts: number[]): { classifier: Classifier; errors: ParseError[]; open?: number } {
  const classifier = new Classifier();
  const parser = new XQuery.Parser(text, classifier);
  const errors: ParseError[] = [];
  let open: number | undefined;   // where a construct that is not closed starts, if the parser cut one off
  for (let from = 0; ;) {
    try {
      parser.parse_Module();
      break;
    } catch (e) {
      if (!(e instanceof XQuery.ParseException)) throw e;
      const [begin, end] = extentOf(e, text), token = parser.getOffendingToken(e);
      classifier.abandon(Math.max(end, begin));   // the open elements end here: what the parser restarts on is not in them
      if (errors.length === 0 || lineOf(lineStarts, Math.max(classifier.consumed, from)) - lineOf(lineStarts, from) >= RESYNC_LINES) {
        const error = describe(parser, e, text, classifier.consumed);
        const last = errors[errors.length - 1];
        if (error && !(last && last.begin === error.begin && last.end === error.end)) errors.push(error);
      }
      if (token == null) {   // a lexical error: the rest of the text may be the content of a construct that is not closed
        const cut = cutOff(parser, e, text, begin);
        if (cut !== undefined) {
          if (cut) classifier.skipped(cut, begin, text.length);
          open = cut === 'StringLiteral' || cut === '' ? begin : Math.max(0, begin - 1);   // the content of a CDATA section, a PI or a pragma starts behind its opener
          break;
        }
      }
      if (begin > from) from = begin;   // the rest may be a fresh start, e.g. a missing separator
      else if (token == null) from = begin + 1;
      else { classifier.skipped(token, begin, end); from = Math.max(end, begin + 1); }
      if (from >= text.length) break;
      parser.reset(0, from, from);
    }
  }
  return { classifier, errors, open };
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
 * The coloured spans of the text, in its order: the tokens of the classifier that have a type (a qualified name is one span),
 * and the comments that the parser skips (`comment` is told of each); adjacent pieces of a type are one span.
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
    add(t.begin, t.end, t.type);   // a qualified name (prefix:local, Q{uri}local) looks alike as a whole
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
  const { classifier, errors, open } = parse(text, lineStarts);
  const { declarations, occurrences, folds: nodes } = classifier;
  const spans = colouredSpans(text, classifier, (begin, end) => nodes.push({ begin, end, kind: 'comment' }));
  const out = lineTokens(text, lineStarts, spans);
  occurrences.sort((a, b) => a.begin - b.begin);
  const names = namesOf(declarations, classifier.defaults, classifier.bindings);
  classifier.finishRecords(names);
  classifier.finishTypes(names);
  for (const d of declarations) {
    const at = { begin: d.nameBegin, end: d.nameEnd };
    if (classifier.modifiers.get(d.nameBegin)?.annotations.some(annotation => isPrivate(annotation, names, at))) d.private = true;
  }
  resolve(occurrences, names, hasFnFunction);
  return { tokens: out, spans, open: open === undefined ? undefined : Math.min(open, spans.find(s => s.type === 'comment' && s.end === text.length && s.begin <= open)?.begin ?? open), errors, declarations, folds: foldingRanges(text, lineStarts, nodes), text: classifier.content, problems: errors.length ? [] : findProblems({ declarations, occurrences, names, imports: classifier.imports }, classifier), warnings: errors.length ? [] : findWarnings(text, { declarations, occurrences, names }, classifier), tags: classifier.tags, nodeNames: { elements: [...classifier.elementNames].sort(), attributes: [...classifier.attributeNames].sort() }, occurrences, imports: classifier.imports, baseUri: classifier.baseUri, names };
}

/** The tokens of an XQuery text, one per line and colour: what `analyze` has as `tokens`, from the parse alone. */
export function tokenize(text: string): Token[] {
  const lineStarts = lineStartsOf(text);
  return lineTokens(text, lineStarts, colouredSpans(text, parse(text, lineStarts).classifier));
}
