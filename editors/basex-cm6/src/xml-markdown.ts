/**
 * XML whose text is Markdown, as the pages of the BaseX wiki are written (xml-markdown): the text of an element is parsed as
 * Markdown, and the fenced blocks in it by the language of their info string, XQuery by `xqueryEmbedded()`. The text of some
 * elements (code, results of queries, ...) is left as it is.
 *
 * The text of an element is the text nodes and the character references together (`&gt;` in `$a =&gt; f()`): the XML parser makes
 * a node of what is between two references, and Markdown on each of those would cut a fenced block at every reference. So the
 * Markdown gets them as one text, and XQuery gets the references, which it takes for what they stand for.
 */
import { Language, LanguageDescription, LanguageSupport } from '@codemirror/language';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { xml, xmlLanguage } from '@codemirror/lang-xml';
import { Parser, parseMixed, type Input, type SyntaxNode, type SyntaxNodeRef, type TreeFragment } from '@lezer/common';
import { xqueryEmbedded } from '@basex/codemirror-lang-xquery';

const EXCLUDED = new Set(['pre', 'code', 'call', 'result', 'xmlsyntax', 'query']);
const TEXT = new Set(['Text', 'EntityReference', 'CharacterReference']);

/** The languages of fenced blocks, by the aliases that the info string may have. */
export const markdownSupport = markdown({
  codeLanguages: [
    LanguageDescription.of({ name: 'XQuery', alias: ['xquery', 'xq', 'xqm', 'xquery-fiddle'], support: xqueryEmbedded({ xmlEntities: true }) }),   // in an XML page, `=&gt;` is `=>`
    LanguageDescription.of({ name: 'XML', alias: ['xml', 'xhtml', 'svg'], support: xml() }),
    LanguageDescription.of({ name: 'HTML', alias: ['html'], support: html() }),
    LanguageDescription.of({ name: 'JSON', alias: ['json'], support: json() }),
    LanguageDescription.of({ name: 'JavaScript', alias: ['javascript', 'js'], support: javascript() }),
    LanguageDescription.of({ name: 'TypeScript', alias: ['typescript', 'ts'], support: javascript({ typescript: true }) }),
  ],
});

const tagName = (element: SyntaxNode, input: Input): string => {
  const tag = element.getChild('OpenTag')?.getChild('TagName');
  return tag ? input.read(tag.from, tag.to) : '';
};

/** Whether the node is in an element whose text is left as it is, or is one. */
const excluded = (node: SyntaxNodeRef, input: Input): boolean => {
  for (let parent: SyntaxNode | null = node.node; parent; parent = parent.parent) {
    if (parent.name === 'Element' && EXCLUDED.has(tagName(parent, input))) return true;
  }
  return false;
};

/** Mixes Markdown into the text of the elements, in the tree of the XML parse; the nested parsers read the text as it is. */
const mixed = parseMixed((node, input) => {
  if (node.name !== 'Element' || excluded(node, input)) return null;
  const { from, to } = node;   // the reference moves on with the walk through the tree: what the element is is kept
  // the text of this element, not that of the elements in it, which are parsed on their own
  return { parser: markdownSupport.language.parser, overlay: part => TEXT.has(part.name) && part.node.parent?.from === from && part.node.parent?.to === to };
});

// what may follow `<` in a tag, a comment, a processing instruction, a CDATA section or a declaration: a name start character of XML, or one of `/!?`
const NAME_START = 'A-Za-z_:\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}';
const STRAY = new RegExp(`<(?![${NAME_START}/!?])`, 'gu');

/**
 * The text as the XML parser gets it: a `<` that starts no tag, comment, processing instruction or CDATA section (`count(.) < 10`, as
 * the text of an XQuery block may have it) is `_`, a character of the same length. Otherwise the parser takes it for a tag that goes on to the next `>`,
 * and the text after it is no text of the element any more: the fenced blocks there are lost. Only the XML parser gets this: Markdown and
 * XQuery read the text as it is.
 */
export function withoutStray(input: Input): Input {
  // the characters after the text decide for a `<` at its end (two, for a character outside of the basic plane)
  const clean = (text: string, end: number) => (text + input.read(end, Math.min(end + 2, input.length))).replace(STRAY, '_').slice(0, text.length);
  return { length: input.length, lineChunks: input.lineChunks, chunk: from => { const text = input.chunk(from); return clean(text, from + text.length); }, read: (from, to) => clean(input.read(from, to), to) };
}

class LenientXml extends Parser {
  createParse(input: Input, fragments: readonly TreeFragment[], ranges: readonly { from: number; to: number }[]) {
    return mixed(xmlLanguage.parser.startParse(withoutStray(input), fragments, ranges), input, fragments, ranges);   // the nested parses get the original text
  }
}

const language = new Language(xmlLanguage.data, new LenientXml(), [], 'xml-markdown');

export const xmlMarkdown = (): LanguageSupport => new LanguageSupport(language, markdownSupport.support);
