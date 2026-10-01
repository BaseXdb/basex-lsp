import { XQuery } from './parser/XQuery.ts';
import { Classifier, type Raw, type TokenType } from './classify.ts';

export { tokenTypes, type TokenType } from './classify.ts';

export interface Token { line: number; start: number; length: number; type: TokenType }

/** Runs the parser; after a syntax error, restarts it at the error position, or behind the offending token. */
function terminals(text: string): Raw[] {
  const classifier = new Classifier();
  const parser = new XQuery.Parser(text, classifier);
  for (let from = 0; ;) {
    try {
      parser.parse_Module();
      break;
    } catch (e) {
      if (!(e instanceof XQuery.ParseException)) throw e;
      const begin = e.getBegin(), token = parser.getOffendingToken(e);
      if (begin > from) from = begin;   // the rest may be a fresh start, e.g. a missing separator
      else if (token == null) from = begin + 1;
      else { classifier.skipped(token, begin, e.getEnd()); from = Math.max(e.getEnd(), begin + 1); }
      if (from >= text.length) break;
      parser.reset(0, from, from);
    }
  }
  return classifier.tokens;
}

/** The semantic tokens of an XQuery text: terminals with roles, and comments (which the parser skips). */
export function tokenize(text: string): Token[] {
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
      i = j;
    }
  };

  for (const t of terminals(text)) {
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
  return out;
}
