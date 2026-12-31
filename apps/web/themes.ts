/** The themes that the playground for CodeMirror offers to try: the colours of its own page, and CodeMirror themes of the bundle by @fsegurai. */
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  abcdef, abyss, androidStudio, andromeda, basicDark, basicLight, catppuccinMocha, cobalt2, forest, githubDark, githubLight, gruvboxDark,
  gruvboxLight, highContrastDark, highContrastLight, materialDark, materialLight, materialOcean, monokai, nord, palenight, solarizedDark,
  solarizedLight, synthwave84, tokyoNightDay, tokyoNightStorm, volcano, vsCodeDark, vsCodeLight,
} from '@fsegurai/codemirror-theme-bundle';

export interface Theme { name: string; light: boolean; extension: Extension }

/** The colours of the page, by the Lezer tags that the language support uses: the page decides how XQuery looks. */
const colours = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--keyword)' },
  { tag: tags.string, color: 'var(--string)' },
  { tag: tags.number, color: 'var(--number)' },
  { tag: tags.operator, color: 'var(--operator)' },
  { tag: tags.comment, color: 'var(--comment)', fontStyle: 'italic' },
  { tag: tags.regexp, color: 'var(--regexp)' },
  { tag: tags.annotation, color: 'var(--decorator)' },
  { tag: tags.variableName, color: 'var(--variable)' },
  { tag: tags.function(tags.variableName), color: 'var(--function)' },
  { tag: tags.function(tags.propertyName), color: 'var(--method)' },
  { tag: tags.local(tags.variableName), color: 'var(--parameter)' },
  { tag: tags.name, color: 'var(--namespace)' },
  { tag: tags.typeName, color: 'var(--type)' },
  { tag: tags.tagName, color: 'var(--class)' },
  { tag: tags.angleBracket, color: 'var(--macro)' },
  { tag: tags.propertyName, color: 'var(--property)' },
  { tag: tags.constant(tags.name), color: 'var(--enumMember)' },
]));

/** The editor in the colours of the page, light or dark: the set of colours that the class gives is that of the editor, and not that of the system. */
const page = (dark: boolean): Extension => [
  colours,
  EditorView.editorAttributes.of({ class: dark ? 'vars-dark' : 'vars-light' }),
  EditorView.theme({
    '&': { backgroundColor: 'var(--bg)', color: 'var(--fg)' },
    '.cm-gutters': { backgroundColor: 'var(--panel)', color: 'var(--muted)', borderRight: '1px solid var(--line)' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--accent) 8%, transparent)' },
    '.cm-cursor': { borderLeftColor: 'var(--fg)' },
    '.cm-xq-occurrence': { backgroundColor: 'var(--mark)' },
  }, { dark }),
];

/** The themes, in the order in which the page lists them in its columns. */
export const themes: Theme[] = [
  { name: 'BaseX light', light: true, extension: page(false) },
  { name: 'CodeMirror', light: true, extension: [] },   // what `basicSetup` and the language support bring: the default style
  { name: 'basicLight', light: true, extension: basicLight },
  { name: 'githubLight', light: true, extension: githubLight },
  { name: 'gruvboxLight', light: true, extension: gruvboxLight },
  { name: 'highContrastLight', light: true, extension: highContrastLight },
  { name: 'materialLight', light: true, extension: materialLight },
  { name: 'solarizedLight', light: true, extension: solarizedLight },
  { name: 'tokyoNightDay', light: true, extension: tokyoNightDay },
  { name: 'vsCodeLight', light: true, extension: vsCodeLight },
  { name: 'BaseX dark', light: false, extension: page(true) },
  { name: 'oneDark', light: false, extension: oneDark },
  { name: 'abcdef', light: false, extension: abcdef },
  { name: 'abyss', light: false, extension: abyss },
  { name: 'androidStudio', light: false, extension: androidStudio },
  { name: 'andromeda', light: false, extension: andromeda },
  { name: 'basicDark', light: false, extension: basicDark },
  { name: 'catppuccinMocha', light: false, extension: catppuccinMocha },
  { name: 'cobalt2', light: false, extension: cobalt2 },
  { name: 'forest', light: false, extension: forest },
  { name: 'githubDark', light: false, extension: githubDark },
  { name: 'gruvboxDark', light: false, extension: gruvboxDark },
  { name: 'highContrastDark', light: false, extension: highContrastDark },
  { name: 'materialDark', light: false, extension: materialDark },
  { name: 'materialOcean', light: false, extension: materialOcean },
  { name: 'monokai', light: false, extension: monokai },
  { name: 'nord', light: false, extension: nord },
  { name: 'palenight', light: false, extension: palenight },
  { name: 'solarizedDark', light: false, extension: solarizedDark },
  { name: 'synthwave84', light: false, extension: synthwave84 },
  { name: 'tokyoNightStorm', light: false, extension: tokyoNightStorm },
  { name: 'volcano', light: false, extension: volcano },
  { name: 'vsCodeDark', light: false, extension: vsCodeDark },
];
