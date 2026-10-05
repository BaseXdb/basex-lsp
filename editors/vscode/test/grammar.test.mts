import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import tm from 'vscode-textmate';
import onig from 'vscode-oniguruma';

/** The grammar only marks strings and comments (for bracket matching); here it is run with the real TextMate engine. */
const require = createRequire(import.meta.url);
await onig.loadWASM(readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')).buffer as ArrayBuffer);
const registry = new tm.Registry({
  onigLib: Promise.resolve({ createOnigScanner: p => new onig.OnigScanner(p), createOnigString: s => new onig.OnigString(s) }),
  loadGrammar: async scope => scope === 'source.xquery'
    ? tm.parseRawGrammar(readFileSync(new URL('../syntaxes/xquery.tmLanguage.json', import.meta.url), 'utf8'), 'xquery.tmLanguage.json') : null,
});
const grammar = (await registry.loadGrammarWithConfiguration('source.xquery', 1, {}))!;

/** The text of each line, tagged "c" (comment), "s" (string) or "o" (other): `o[let x := ]s["a"]`. */
function classify(text: string): string[] {
  const kinds = ['o', 'c', 's', 'r'];
  let state = tm.INITIAL;
  return text.split('\n').map(line => {
    const result = grammar.tokenizeLine2(line, state);
    state = result.ruleStack;
    const out: string[] = [];
    for (let i = 0; i < result.tokens.length; i += 2) {
      const end = i + 2 < result.tokens.length ? result.tokens[i + 2] : line.length;
      out.push(`${kinds[(result.tokens[i + 1] >>> 8) & 3]}[${line.slice(result.tokens[i], end)}]`);
    }
    return out.join('');
  });
}

test('strings and comments are recognised, including nested comments and doubled quotes', () => {
  assert.deepEqual(classify('(: a (: ) :) ] :) f("x ""(""", \'[\')'),
    ['c[(: a (: ) :) ] :)]o[ f(]s["x ""("""]o[, ]s[\'[\']o[)]']);
});

test('URI literals, string constructors and templates; code inside interpolations is code', () => {
  assert.deepEqual(classify('Q{http://x/`}f(`a {1 + (2)} {{`)'),
    ['s[Q{http://x/`}]o[f(]s[`a ]o[{1 + (2)}]s[ {{`]o[)]']);
  assert.deepEqual(classify('``[T `{ (: `]`` :) "}" }` m]``'),
    ['s[``[T ]o[`{ ]c[(: `]`` :)]o[ ]s["}"]o[ }`]s[ m]``]']);
});

test('XML comments, CDATA and pragmas', () => {
  assert.deepEqual(classify('<!-- ] --><![CDATA[ ( ]]>(# ( #)'),
    ['c[<!-- ] -->]s[<![CDATA[ ( ]]>]c[(# ( #)]']);
});
