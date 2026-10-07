/**
 * XML whose text is Markdown, as the pages of the BaseX wiki are written (xml-markdown): the text nodes of the XML are parsed as
 * Markdown, and the fenced blocks in them by the language of their info string, XQuery by `xqueryEmbedded()`. The text of some
 * elements (code, results of queries, ...) is left as it is.
 */
import { LanguageDescription, LanguageSupport } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { xml, xmlLanguage } from '@codemirror/lang-xml';
import { parseMixed, type Input, type SyntaxNodeRef } from '@lezer/common';
import { xqueryEmbedded } from '@basex/codemirror-lang-xquery';

const EXCLUDED = new Set(['pre', 'code', 'call', 'result', 'xmlsyntax', 'query']);

const markdownSupport = markdown({
  codeLanguages: [
    LanguageDescription.of({ name: 'XQuery', alias: ['xquery', 'xq', 'xqm'], support: xqueryEmbedded() }),
    LanguageDescription.of({ name: 'XML', alias: ['xml', 'xhtml', 'svg'], support: xml() }),
  ],
});

const tagName = (node: { node: { getChild(name: string): any } }, input: Input): string => {
  const tag = node.node.getChild('OpenTag')?.getChild('TagName');
  return tag ? input.read(tag.from, tag.to) : '';
};

/** Whether the node is the text of an element whose text is Markdown: all but the elements that are left out. */
const markdownText = (node: SyntaxNodeRef, input: Input): boolean => {
  if (node.name !== 'Text') return false;
  for (let parent = node.node.parent; parent; parent = parent.parent) {
    if (parent.name === 'Element' && EXCLUDED.has(tagName({ node: parent }, input))) return false;
  }
  return true;
};

const language = xmlLanguage.configure({
  wrap: parseMixed((node, input) => markdownText(node, input) ? { parser: markdownSupport.language.parser } : null),
});

export const xmlMarkdown = (): LanguageSupport => new LanguageSupport(language, markdownSupport.support);
