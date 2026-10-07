/**
 * XML whose text is Markdown, as the pages of the BaseX wiki are written (xml-markdown): the text of an element is parsed as
 * Markdown, and the fenced blocks in it by the language of their info string, XQuery by `xqueryEmbedded()`. The text of some
 * elements (code, results of queries, ...) is left as it is.
 *
 * The text of an element is the text nodes and the character references together (`&gt;` in `$a =&gt; f()`): the XML parser makes
 * a node of what is between two references, and Markdown on each of those would cut a fenced block at every reference. So the
 * Markdown gets them as one text, and XQuery gets the references, which it takes for what they stand for.
 */
import { LanguageDescription, LanguageSupport } from '@codemirror/language';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { xml, xmlLanguage } from '@codemirror/lang-xml';
import { parseMixed, type Input, type SyntaxNode, type SyntaxNodeRef } from '@lezer/common';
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

const language = xmlLanguage.configure({
  wrap: parseMixed((node, input) => {
    if (node.name !== 'Element' || excluded(node, input)) return null;
    const { from, to } = node;   // the reference moves on with the walk through the tree: what the element is is kept
    // the text of this element, not that of the elements in it, which are parsed on their own
    return { parser: markdownSupport.language.parser, overlay: part => TEXT.has(part.name) && part.node.parent?.from === from && part.node.parent?.to === to };
  }),
});

export const xmlMarkdown = (): LanguageSupport => new LanguageSupport(language, markdownSupport.support);
