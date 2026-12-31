import type * as M from 'monaco-editor';

/**
 * Colours come from the semantic tokens. This grammar only tells Monaco where strings and comments are, for bracket matching and
 * auto-closing. As in the TextMate grammar of VS Code, which this follows, its token types are `meta.*`, so that themes do not
 * colour them; Monaco still takes a type with `string` or `comment` in it for one.
 */
export const grammar: M.languages.IMonarchLanguage = {
  tokenizer: {
    root: [{ include: '@code' }],
    code: [
      [/\(:/, 'meta.comment', '@comment'],
      [/``\[/, 'meta.string', '@stringConstructor'],
      [/Q\{[^{}]*\}/, 'meta.string'],
      [/"/, 'meta.string', '@doubleQuoted'],
      [/'/, 'meta.string', '@singleQuoted'],
      [/`/, 'meta.string', '@template'],
      [/<!--/, 'meta.comment', '@xmlComment'],
      [/<!\[CDATA\[/, 'meta.string', '@cdata'],
      [/\(#/, 'meta.comment', '@pragma'],
      [/\{/, '', '@braces'],
    ],
    braces: [[/\}/, '', '@pop'], { include: '@code' }],
    comment: [
      [/\(:/, 'meta.comment', '@push'],
      [/:\)/, 'meta.comment', '@pop'],
      [/./, 'meta.comment'],
    ],
    stringConstructor: [
      [/\]``/, 'meta.string', '@pop'],
      [/`\{/, '', '@constructorInterpolation'],
      [/./, 'meta.string'],
    ],
    constructorInterpolation: [[/\}`/, '', '@pop'], { include: '@code' }],
    template: [
      [/\{\{|\}\}/, 'meta.string'],
      [/\{/, '', '@braces'],   // an interpolation
      [/`/, 'meta.string', '@pop'],
      [/./, 'meta.string'],
    ],
    doubleQuoted: [[/"/, 'meta.string', '@pop'], [/./, 'meta.string']],
    singleQuoted: [[/'/, 'meta.string', '@pop'], [/./, 'meta.string']],
    xmlComment: [[/-->/, 'meta.comment', '@pop'], [/./, 'meta.comment']],
    cdata: [[/\]\]>/, 'meta.string', '@pop'], [/./, 'meta.string']],
    pragma: [[/#\)/, 'meta.comment', '@pop'], [/./, 'meta.comment']],
  },
};
