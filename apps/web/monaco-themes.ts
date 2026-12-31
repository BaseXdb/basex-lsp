/**
 * The themes of the playground for Monaco: the ones that come with Monaco, and some of the collection `monaco-themes`.
 *
 * Neither colours the token types of XQuery by itself. The ones of Monaco are given the colours of Light+ and Dark+ of VS
 * Code. The ones of the collection name their colours by the scopes of TextMate, so each token type takes the colour of
 * the first of its scopes that the theme has.
 *
 * The collection is under the MIT License, but it does not say where its themes are from. Offered here are only themes
 * whose originals are known to be under the MIT License; `scripts/notices.mjs` names them.
 */
import * as monaco from 'monaco-editor';
import { tokenTypes, type TokenType } from '@basex/core';
import dracula from 'monaco-themes/themes/Dracula.json';
import nightOwl from 'monaco-themes/themes/Night Owl.json';
import nord from 'monaco-themes/themes/Nord.json';
import solarizedDark from 'monaco-themes/themes/Solarized-dark.json';
import solarizedLight from 'monaco-themes/themes/Solarized-light.json';
import tomorrow from 'monaco-themes/themes/Tomorrow.json';
import tomorrowNight from 'monaco-themes/themes/Tomorrow-Night.json';

/** A theme as the collection has it. */
interface Collected { rules: { token: string; foreground?: string; background?: string; fontStyle?: string }[]; colors: Record<string, string> }

export interface Theme { name: string; light: boolean; base: monaco.editor.BuiltinTheme; collected?: Collected }

export const themes: Theme[] = [
  { name: 'Visual Studio', light: true, base: 'vs' },
  { name: 'High Contrast Light', light: true, base: 'hc-light' },
  { name: 'Solarized Light', light: true, base: 'vs', collected: solarizedLight },
  { name: 'Tomorrow', light: true, base: 'vs', collected: tomorrow },
  { name: 'Visual Studio Dark', light: false, base: 'vs-dark' },
  { name: 'High Contrast Dark', light: false, base: 'hc-black' },
  { name: 'Dracula', light: false, base: 'vs-dark', collected: dracula },
  { name: 'Night Owl', light: false, base: 'vs-dark', collected: nightOwl },
  { name: 'Nord', light: false, base: 'vs-dark', collected: nord },
  { name: 'Solarized Dark', light: false, base: 'vs-dark', collected: solarizedDark },
  { name: 'Tomorrow Night', light: false, base: 'vs-dark', collected: tomorrowNight },
];

/** The colour of each token type for the themes of Monaco, on light and on dark ground. */
const COLOURS: Record<TokenType, [light: string, dark: string]> = {
  keyword: ['0000ff', '569cd6'], string: ['a31515', 'ce9178'], number: ['098658', 'b5cea8'], operator: ['000000', 'd4d4d4'],
  comment: ['008000', '6a9955'], regexp: ['811f3f', 'd16969'], decorator: ['795e26', 'dcdcaa'], variable: ['001080', '9cdcfe'],
  function: ['795e26', 'dcdcaa'], method: ['795e26', 'dcdcaa'], parameter: ['001080', '9cdcfe'], namespace: ['267f99', '4ec9b0'],
  type: ['267f99', '4ec9b0'], class: ['800000', '569cd6'], property: ['e50000', '9cdcfe'], enumMember: ['0070c1', '4fc1ff'],
  macro: ['800000', '808080'],
};

/** The scopes of TextMate that stand for each token type, the closest one first. */
const SCOPES: Record<TokenType, string[]> = {
  keyword: ['keyword', 'storage'], string: ['string'], number: ['constant.numeric', 'constant'], operator: ['keyword.operator', 'keyword'],
  comment: ['comment'], regexp: ['string.regexp', 'string'], decorator: ['entity.name.function'], variable: ['variable'],
  function: ['support.function', 'entity.name.function'], method: ['support.function', 'entity.name.function'],
  parameter: ['variable.parameter', 'variable'], namespace: ['entity.name.type', 'support.type', 'support.class', 'entity.name.class'],
  type: ['support.type', 'storage.type', 'entity.name.type'], class: ['entity.name.tag'], property: ['entity.other.attribute-name'],
  enumMember: ['constant.language', 'constant'], macro: ['punctuation.definition.tag', 'meta.tag', 'entity.name.tag'],
};

/** The rules of a theme for the token types of XQuery; a type that the theme has no scope of has the colour of the text. */
function xqueryRules({ light, collected }: Theme): monaco.editor.ITokenThemeRule[] {
  return tokenTypes.map(type => {
    if (!collected) return { token: type, foreground: COLOURS[type][light ? 0 : 1] };
    const rule = SCOPES[type].map(scope => collected.rules.find(r => r.token === scope && r.foreground)).find(r => r);
    return { token: type, foreground: rule?.foreground ?? collected.colors['editor.foreground'].slice(1, 7), fontStyle: rule?.fontStyle ?? '' };
  });
}

/** The name under which a theme is defined in Monaco. */
export const nameOf = (theme: Theme) => `xquery-${themes.indexOf(theme)}`;

export function defineThemes() {
  for (const theme of themes) {
    monaco.editor.defineTheme(nameOf(theme), {
      base: theme.base, inherit: true, colors: theme.collected?.colors ?? {}, rules: [...theme.collected?.rules ?? [], ...xqueryRules(theme)],
    });
  }
}
