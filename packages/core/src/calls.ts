import type { Analysis } from './model.ts';

/** A function call that contains an offset, found in the text and not in the syntax tree, as the call may be incomplete. */
export interface Call {
  name: string;      // the function name as written
  begin: number;     // the offset of the name
  active: number;    // the index of the argument that contains the offset, counting an arrow operand
  arguments: number; // the number of arguments up to the offset, counting an arrow operand
}

/**
 * The extents of strings, comments and the character data of direct constructors, sorted: what is no code. The spans of the
 * analysis are used, which have a construct in its whole, whatever its lines. A construct that has no end extends beyond the end of the text:
 * the parser knows that it cut one off, and what is typed at the end of the text belongs to it.
 */
export function maskedOf(analysis: Analysis): [number, number][] {
  const { open } = analysis;
  const masks = [...analysis.text, ...analysis.spans.filter(s => s.type === 'string' || s.type === 'comment').map((s): [number, number] => [s.begin, s.end])]
    .filter(([begin]) => open === undefined || begin < open);
  if (open !== undefined) masks.push([open, Infinity]);
  return masks.sort((a, b) => a[0] - b[0]);
}

const NAME = /(Q\{[^}]*\}[\p{L}_][\p{L}\p{N}_.-]*(?::[\p{L}_][\p{L}\p{N}_.-]*)?|[\p{L}_][\p{L}\p{N}_.-]*(?::[\p{L}_][\p{L}\p{N}_.-]*)?)\s*$/u;

/** The end of the code that precedes an offset: whitespace, comments and other masked extents are skipped. */
function codeBefore(text: string, masked: [number, number][], end: number): number {
  for (let m = masked.length - 1; end > 0;) {
    while (m >= 0 && masked[m][0] >= end) m--;
    if (m >= 0 && masked[m][1] >= end) end = masked[m][0];
    else if (/\s/.test(text[end - 1])) end--;
    else break;
  }
  return end;
}

/**
 * The calls around an offset, innermost first: the unclosed parentheses that follow a function name. `masked` are the
 * extents of strings and comments, sorted, which are skipped. Declarations, annotations, QName literals and dynamic calls are no calls.
 */
export function callsAt(text: string, masked: [number, number][], offset: number): Call[] {
  if (masked.some(([b, e]) => b < offset && e === Infinity)) return [];   // typing in a construct that is not closed is no call
  const stack: { open: string; at: number; commas: number }[] = [];
  let m = 0;
  for (let i = 0; i < offset; i++) {
    while (m < masked.length && masked[m][1] <= i) m++;
    if (m < masked.length && masked[m][0] <= i) { i = masked[m][1] - 1; continue; }
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') stack.push({ open: c, at: i, commas: 0 });
    else if (c === ')' || c === ']' || c === '}') stack.pop();
    else if (c === ',' && stack.length) stack[stack.length - 1].commas++;
  }
  const calls: Call[] = [];
  for (let s = stack.length - 1; s >= 0; s--) {
    const { open, at, commas } = stack[s];
    if (open !== '(') continue;
    const before = text.slice(0, at), name = NAME.exec(before);
    if (!name) continue;
    const begin = name.index, rest = before.slice(0, begin);
    const code = text.slice(0, codeBefore(text, masked, begin));   // comments may separate the name from what belongs to it
    if (/[$%.]$/.test(rest) || /(?:#|\bfunction)$/.test(code)) continue;   // a variable, an annotation, a QName literal, a declaration
    const arrow = code.endsWith('=>') ? 1 : 0;
    calls.push({ name: name[1], begin, active: commas + arrow, arguments: commas + 1 + arrow });
  }
  return calls;
}
