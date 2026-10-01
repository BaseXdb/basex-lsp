/** Standard LSP semantic token types only, so any client can map them. */
export const tokenTypes = ['keyword', 'string'] as const;
export type TokenType = (typeof tokenTypes)[number];

export interface Token { line: number; start: number; length: number; type: TokenType }

/** Placeholder: runs of ASCII letters (keyword) vs. runs of anything else (string), split at line ends. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  text.split(/\r\n|\r|\n/).forEach((s, line) => {
    for (const m of s.matchAll(/[A-Za-z]+|[^A-Za-z]+/g))
      tokens.push({ line, start: m.index, length: m[0].length, type: /^[A-Za-z]/.test(m[0]) ? 'keyword' : 'string' });
  });
  return tokens;
}
