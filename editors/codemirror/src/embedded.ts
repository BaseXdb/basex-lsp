import { Language, LanguageSupport, languageDataProp } from '@codemirror/language';
import { NodeSet, NodeType, Parser, Tree, type Input, type PartialParse, type TreeFragment } from '@lezer/common';
import { styleTags } from '@lezer/highlight';
import { tokenSpans, tokenTypes } from '@basex/core';
import { TAGS } from './highlight.ts';
import { languageData } from './language.ts';

/** The nodes of the tree: the top one, and one for each type of token, named as the type, with the Lezer tag of the colour. */
const top = NodeType.define({ id: 0, name: 'XQueryEmbedded', top: true, props: [[languageDataProp, languageData]] });   // for the comments and closers of the language
const nodes = tokenTypes.map((type, i) => NodeType.define({ id: i + 1, name: type }));
const nodeSet = new NodeSet([top, ...nodes]).extend(styleTags(Object.fromEntries(tokenTypes.map(type => [type, TAGS[type]]))));
const idOf = new Map(tokenTypes.map((type, i) => [type, i + 1]));

/** What an XML character reference stands for, if it is one: the five predefined entities, and numbers. */
const ENTITY = /&(?:(lt|gt|amp|quot|apos)|#(\d+)|#x([0-9A-Fa-f]+));/g;
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/**
 * The text with the character references of XML replaced by their characters, and for each character of the result the extent of the
 * source that it comes from: a character that a reference stands for is its whole reference, so that a token that contains it covers
 * the reference in the source. The arrays are absent where there is nothing to replace.
 */
function decodeEntities(text: string): { text: string; begin?: Int32Array; end?: Int32Array } {
  if (!text.includes('&')) return { text };
  let decoded = '', at = 0;
  const begin: number[] = [], end: number[] = [];
  const copy = (to: number) => { for (; at < to; at++) { decoded += text[at]; begin.push(at); end.push(at + 1); } };
  for (const match of text.matchAll(ENTITY)) {
    const index = match.index!;
    const code = match[1] ? NAMED[match[1]] : String.fromCodePoint(Math.min(0x10FFFF, match[2] ? Number(match[2]) : parseInt(match[3], 16)));
    copy(index);
    at = index + match[0].length;
    for (let i = 0; i < code.length; i++) { decoded += code[i]; begin.push(index); end.push(at); }   // a character beyond the plane is two units
  }
  copy(text.length);
  return { text: decoded, begin: Int32Array.from(begin), end: Int32Array.from(end) };
}

/**
 * The parser of XQuery for the places where it is nested in another language, such as a fenced block in Markdown: a shallow tree
 * with a node for each token that has a colour, made from the tokens of the REx parser. The ranges that it is given are those of the
 * nested text, in the positions of the document that holds it. If there are several (a block in a quotation, which has the marks of
 * the quotation between its lines), they are parsed as one text, one line after the other, and every token goes back to its place.
 *
 * The work is done in two steps, as the language support of CodeMirror gives a parse a budget of 20 ms at the start, and takes what
 * there is when it is used up: if the step that parses were also the one that returns the tree, the mixed parser would see a nested
 * parse that is done, and take the document for parsed up to its end, though it is cut at the start of the view. With a step of its
 * own, the parse is seen as not done, with the position that it is at, and the rest is parsed later.
 */
class EmbeddedParser extends Parser {
  constructor(private readonly xmlEntities: boolean) { super(); }

  createParse(input: Input, _fragments: readonly TreeFragment[], ranges: readonly { from: number; to: number }[]): PartialParse {
    const start = ranges[0].from, end = ranges[ranges.length - 1].to;
    let stoppedAt: number | null = null, tokens: [number, number, number][] | null = null, built: { limit: number; tree: Tree } | null = null, done = false;

    /** The tokens in the positions of the document: type, begin, end; and for the ranges up to a limit. */
    const tokenize = (limit: number) => {
      // the text of the ranges, a line break between them, so that a name at the end of one is not joined to a name at the start of the next
      let text = '';
      const pieces = ranges.filter(range => range.from < limit || range === ranges[0]).map((range, i) => {
        if (i > 0) text += '\n';
        const to = Math.max(range.from, Math.min(range.to, limit));
        const piece = { at: text.length, from: range.from, to };
        text += input.read(range.from, to);
        return piece;
      });
      const found: [number, number, number][] = [];
      const decoded = this.xmlEntities ? decodeEntities(text) : { text };
      let first = 0;   // the spans and the ranges are both in the order of the text: the first range that a span can reach only moves on
      for (const parsed of tokenSpans(decoded.text)) {
        // the extent in the text of the ranges, where a character reference was one character
        const span = decoded.begin ? { ...parsed, begin: decoded.begin[parsed.begin], end: decoded.end![parsed.end - 1] } : parsed;
        while (first < pieces.length && pieces[first].at + (pieces[first].to - pieces[first].from) <= span.begin) first++;
        for (let i = first; i < pieces.length && pieces[i].at < span.end; i++) {   // the part of the span that lies in this range, in the positions of the document
          const piece = pieces[i], begin = Math.max(span.begin, piece.at), finish = Math.min(span.end, piece.at + (piece.to - piece.from));
          if (begin < finish) found.push([idOf.get(span.type)!, piece.from + (begin - piece.at), piece.from + (finish - piece.at)]);
        }
      }
      return found;
    };

    /** The tree of the tokens that begin before the limit: what is asked to stop at is not parsed, but later, from what has been parsed. */
    const build = (limit: number) => {
      const buffer: number[] = [];   // four numbers for a node: type, start, end, and its size in the buffer, in the order of the ends
      for (const [type, from, to] of tokens!) if (from < limit) buffer.push(type, from, Math.min(to, limit), 4);
      return { limit, tree: Tree.build({ buffer, nodeSet, topID: 0, start, length: Math.max(0, limit - start) }) };
    };

    return {
      // not further than the parse is: the mixed parser asks, and cuts the document there when it runs out of time, to go on later
      get parsedPos() { return done ? Math.min(end, stoppedAt ?? end) : start; },
      get stoppedAt() { return stoppedAt; },
      stopAt(pos: number) { stoppedAt = pos; },
      advance: () => {
        const limit = Math.min(end, stoppedAt ?? end);
        if (!tokens) {   // the first step does all the work, and is not the end
          tokens = tokenize(limit);
          built = build(limit);
          return null;
        }
        if (!built || limit < built.limit) built = build(limit);   // asked to stop earlier than it was done
        done = true;
        return built.tree;
      },
    };
  }
}

/** The support of the language that `xqueryEmbedded()` of the package returns. */
export const createEmbedded = (xmlEntities: boolean): LanguageSupport => new LanguageSupport(new Language(languageData, new EmbeddedParser(xmlEntities), [], 'xquery'));
