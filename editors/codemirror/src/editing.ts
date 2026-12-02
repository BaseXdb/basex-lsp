// The closers of multi-character delimiters, and the indentation, are adapted from codemirror-lang-xquery (BSD-3-Clause).
import { indentService, indentUnit } from '@codemirror/language';
import { Prec, type EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { analysisOf, tooLarge } from './analysis.ts';

/** A delimiter that is closed by typing its opener. */
export interface Pair { open: string; close: string }

/** The delimiters of XQuery that are longer than one character: comments, pragmas, processing instructions, string constructors. */
export const PAIRS: Pair[] = [
  { open: '``[', close: ']``' },
  { open: '(:', close: ':)' },
  { open: '(#', close: '#)' },
  { open: '<?', close: '?>' },
  { open: '<!--', close: '-->' },
  { open: '<![CDATA[', close: ']]>' },
];

/**
 * What typing `text` after `before` (the text before the cursor) does, if it completes the opener of a pair: the pair, and how
 * many characters after the cursor (`after`) are taken over because they already are the rest of its closer, e.g. from
 * a bracket that the editor closed on its own. The longest opener wins.
 */
export function closerFor(pairs: Pair[], before: string, text: string, after: string): { pair: Pair; consume: number } | null {
  const combined = before + text;
  for (const pair of [...pairs].sort((a, b) => b.open.length - a.open.length)) {
    if (!combined.endsWith(pair.open)) continue;
    const rest = pair.close.startsWith(text) ? pair.close.slice(text.length) : '';
    return { pair, consume: rest && after.startsWith(rest) ? rest.length : 0 };
  }
  return null;
}

/** Whether a position is inside a string (or the like: attribute values, CDATA), where text is text and no closer is wanted. */
export function insideString(state: EditorState, pos: number): boolean {
  const { spans, open } = analysisOf(state), length = state.doc.length;
  // a string that the parser cut off is the last span, and what is typed at the end belongs to it
  return spans.some(s => s.type === 'string' && s.begin < pos && (pos < s.end || (open !== undefined && s.end === length && pos === length)));
}

/** Typing the opener of a pair inserts the closer, with the cursor between. Only typed text counts: no pasting, no line breaks, no strings. */
export function closers(pairs: Pair[] = PAIRS, maxScan = 32): Extension {
  const reach = Math.max(maxScan, ...pairs.map(p => p.open.length));
  return Prec.high(EditorView.inputHandler.of((view, from, to, text) => {
    if (from !== to || !text || /[\r\n]/.test(text)) return false;
    const { doc } = view.state;
    if (tooLarge(view.state) || insideString(view.state, from)) return false;   // where nothing is analyzed, it is not known whether this is a string
    const found = closerFor(pairs, doc.sliceString(Math.max(0, from - reach), from), text, doc.sliceString(to, to + reach));
    if (!found) return false;
    const start = from + text.length - found.pair.open.length;
    view.dispatch({
      changes: { from: start, to: to + found.consume, insert: found.pair.open + found.pair.close },
      selection: { anchor: start + found.pair.open.length },
    });
    return true;
  }));
}

/** A new line starts with the indentation of the line before it, and an indentation step is two spaces. */
export const indentation: Extension = [
  indentUnit.of('  '),
  indentService.of((context, pos) => /^\s*/.exec(context.lineAt(pos, -1).text)![0].length),
];
