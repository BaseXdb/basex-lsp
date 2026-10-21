import { Language, defineLanguageFacet, languageDataProp } from '@codemirror/language';
import { NodeType, Parser, Tree, type Input, type PartialParse } from '@lezer/common';
import { analyzeText, DEFAULT_LIMIT } from './analysis.ts';

/** What other extensions ask a language for: the comment syntax, and the pairs that are closed when the opener is typed. */
export const languageData = defineLanguageFacet({
  commentTokens: { block: { open: '(:', close: ':)' } },
  closeBrackets: { brackets: ['(', '[', '{', "'", '"', '`'] },
});

const top = NodeType.define({ id: 0, name: 'XQuery', top: true, props: [[languageDataProp, languageData]] });   // how the language data is found
// What is no code. Bracket matching looks at the type of the node that a bracket is in, and takes only those of the type of the bracket
// that it starts at: so a bracket in a string, a comment or character data is not matched with one in code, nor the other way round.
const [string, comment, delimiter, characters] = ['String', 'Comment', 'CommentDelimiter', 'Characters'].map((name, i) => NodeType.define({ id: i + 1, name }));

/**
 * The extents of the nodes below the top one, in order: the strings (of all kinds), the character data of direct constructors, and the
 * comments, which are the delimiters `(:` and `:)` and the text between them: so that an unmatched bracket in a comment
 * is not matched with a delimiter, which is a bracket as well.
 */
function nodesOf(text: string): { type: NodeType; from: number; to: number }[] {
  const { spans, text: content } = analyzeText(text), found: { type: NodeType; from: number; to: number }[] = [];
  const add = (type: NodeType, from: number, to: number) => { if (to > from) found.push({ type, from, to }); };
  for (const [from, to] of content) add(characters, from, to);
  for (const s of spans) {
    if (s.type === 'string') add(string, s.begin, s.end);
    else if (s.type === 'comment') {   // adjacent comments are one span; XQuery comments nest, and an XML comment is one node
      let from = s.begin, depth = 0;
      for (let i = s.begin; i < s.end;) {
        if (depth === 0 && text.startsWith('<!--', i)) {
          const close = text.indexOf('-->', i + 4), stop = close < 0 || close + 3 > s.end ? s.end : close + 3;
          add(comment, i, stop);
          from = i = stop;
        } else if (text.startsWith('(:', i) || (depth > 0 && text.startsWith(':)', i))) {
          add(comment, from, i);
          depth += text.startsWith('(:', i) ? 1 : -1;
          add(delimiter, i, from = i += 2);
        } else i++;
      }
      add(comment, from, s.end);
    }
  }
  found.sort((a, b) => a.from - b.from);
  const kept: typeof found = [];   // nodes must not overlap
  for (const n of found) if (!kept.length || n.from >= kept[kept.length - 1].to) kept.push(n);
  return kept;
}

/**
 * The "parser" of the language: a tree with the top node, and below it a node for each string, comment and piece of character data. The
 * syntax is analyzed by the REx parser of BaseX (see `analysisField`) and not by a Lezer grammar, and the features of this package ask that analysis,
 * not the tree: it is there for what CodeMirror asks of a tree, such as bracket matching. A document that is longer than the limit
 * of the analysis has no nodes.
 */
class FlatParser extends Parser {
  constructor(private readonly limit: number) { super(); }

  createParse(input: Input): PartialParse {
    const length = input.length;
    const advance = () => {   // not above the limit: the analysis of a document that is too long is not made
      const nodes = length > this.limit ? [] : nodesOf(input.read(0, length));
      return new Tree(top, nodes.map(n => new Tree(n.type, [], [], n.to - n.from)), nodes.map(n => n.from), length);
    };
    return { parsedPos: length, stoppedAt: null, stopAt() {}, advance };
  }
}

export const createLanguage = (limit = DEFAULT_LIMIT): Language => new Language(languageData, new FlatParser(limit), [], 'xquery');
