// Usage: node scripts/grammar.mjs [update|generate]
//   update    fetch the grammar from the REx repository, then generate
//   generate  generate src/parser/XQuery.ts from grammar/*.ebnf (needs `rex` on PATH, or set REX)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const url = 'https://raw.githubusercontent.com/GuntherRademacher/rex-parser-generator/refs/heads/main/docs/sample-grammars/XQuery-Full-Text-Update-BaseX-40.ebnf';
const grammar = 'grammar/XQuery-Full-Text-Update-BaseX-40.ebnf';
const parser = 'src/parser/XQuery.ts';

const [mode = 'generate'] = process.argv.slice(2);
if (mode === 'update') {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  writeFileSync(grammar, await res.text());
} else if (mode !== 'generate') throw new Error(`unknown mode: ${mode}`);

execFileSync(process.env.REX ?? 'rex', ['-glalr', '1', '-tree', '-typescript', '-name', 'XQuery', `../../${grammar}`],
  { cwd: 'src/parser', stdio: 'inherit' });

// Temporary patch, until the generator provides it: restarting the parser at an input position
// (after a ParseException) must be public.
const patches = [
  ['    parse_Module()\n', '    public reset(l: number, b: number, e: number) {this.thread.reset(l, b, e);}\n\n    parse_Module()\n'],
];
let src = readFileSync(parser, 'utf8');
for (const [from, to] of patches) {
  if (!src.includes(from)) throw new Error(`patch target not found: ${from.trim()}`);
  src = src.replace(from, to);
}
writeFileSync(parser, src.trimEnd() + '\n\nexport { XQuery };\n');
