import type { Completion } from './completion.ts';

/** Escapes the characters that have a meaning in an LSP snippet: `$`, `}` and the backslash. */
const escape = (text: string) => text.replace(/[\\$}]/g, '\\$&');

/** The snippet that inserts a function call with a placeholder for each required parameter, or undefined for what is no function. */
export function snippetOf(item: Completion): string | undefined {
  if (!item.parameters) return undefined;
  const placeholders = item.parameters.map((p, i) => '${' + (i + 1) + ':' + escape('$' + p) + '}');
  return `${escape(item.insert)}(${placeholders.join(', ')}${placeholders.length ? ')$0' : '$0)'}`;
}
