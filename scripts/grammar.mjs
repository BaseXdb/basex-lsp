// Usage: node scripts/grammar.mjs [update|generate]
//   update    fetch the grammar from the REx repository, then generate
//   generate  generate packages/core/src/parser/XQuery.ts from grammar/*.ebnf (needs `rex` on PATH, or set REX)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const repo = 'GuntherRademacher/rex-parser-generator';
const path = 'docs/sample-grammars/XQuery-Full-Text-Update-BaseX-40.ebnf';
const grammar = 'grammar/XQuery-Full-Text-Update-BaseX-40.ebnf';

const [mode = 'generate'] = process.argv.slice(2);
if (mode === 'update') {
  const get = async (url, headers) => {
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    return res.text();
  };
  // the grammar of the last commit that changed it (not that of the branch, which other changes affect), which the header then names
  const commit = JSON.parse(await get(`https://api.github.com/repos/${repo}/commits?sha=main&path=${path}&per_page=1`))[0]?.sha;
  if (!commit) throw new Error(`no commit found for ${path}`);
  const text = await get(`https://raw.githubusercontent.com/${repo}/${commit}/${path}`);
  const eol = text.includes('\r\n') ? '\r\n' : '\n', end = text.indexOf(eol + ' */');
  if (end < 0) throw new Error('the grammar has no header comment');
  writeFileSync(grammar, `${text.slice(0, end)}${eol} * fetched from https://github.com/${repo}, commit ${commit}${text.slice(end)}`);
} else if (mode !== 'generate') throw new Error(`unknown mode: ${mode}`);

execFileSync(process.env.REX ?? 'rex', ['-glalr', '2', '-ambiguity', 'shift', '-tree', '-typescript', '-nobuilder', '-name', 'XQuery', `../../../../${grammar}`],
  { cwd: 'packages/core/src/parser', stdio: 'inherit' });
