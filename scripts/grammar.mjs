// Usage: node scripts/grammar.mjs [update|generate]
//   update    fetch the grammar from the REx repository, then generate
//   generate  generate packages/core/src/parser/XQuery.ts from grammar/*.ebnf (needs `rex` on PATH, or set REX)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const url = 'https://raw.githubusercontent.com/GuntherRademacher/rex-parser-generator/refs/heads/main/docs/sample-grammars/XQuery-Full-Text-Update-BaseX-40.ebnf';
const grammar = 'grammar/XQuery-Full-Text-Update-BaseX-40.ebnf';

const [mode = 'generate'] = process.argv.slice(2);
if (mode === 'update') {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  writeFileSync(grammar, await res.text());
} else if (mode !== 'generate') throw new Error(`unknown mode: ${mode}`);

execFileSync(process.env.REX ?? 'rex', ['-glalr', '1', '-ambiguity', 'shift', '-tree', '-typescript', '-name', 'XQuery', `../../../../${grammar}`],
  { cwd: 'packages/core/src/parser', stdio: 'inherit' });
