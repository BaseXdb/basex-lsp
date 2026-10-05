import { Language, defineLanguageFacet, languageDataProp } from '@codemirror/language';
import { NodeType, Parser, Tree, type Input, type PartialParse } from '@lezer/common';

/** What other extensions ask a language for: the comment syntax, and the pairs that are closed when the opener is typed. */
export const languageData = defineLanguageFacet({
  commentTokens: { block: { open: '(:', close: ':)' } },
  closeBrackets: { brackets: ['(', '[', '{', "'", '"', '`'] },
});

const top = NodeType.define({ id: 0, name: 'XQuery', top: true, props: [[languageDataProp, languageData]] });   // how the language data is found

/**
 * The "parser" of the language: a tree with nothing but its top node. The syntax is analyzed by the REx parser of BaseX
 * (see `analysisField`) and not by a Lezer grammar, and the features of this package ask that analysis, not the tree.
 */
class FlatParser extends Parser {
  createParse(input: Input): PartialParse {
    return { parsedPos: input.length, stoppedAt: null, stopAt() {}, advance: () => new Tree(top, [], [], input.length) };
  }
}

export const createLanguage = (): Language => new Language(languageData, new FlatParser(), [], 'xquery');
