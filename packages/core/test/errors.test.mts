import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { XQuery } from '../src/parser/XQuery.ts';
import { explain } from '../src/errors.ts';

interface Case { query: string; kind: string; column?: number; text?: string }
const { cases } = JSON.parse(readFileSync(new URL('../../../test/shared/syntax-errors.json', import.meta.url), 'utf8')) as { cases: Case[] };

/** The first syntax error of a query, explained. */
function issue(query: string) {
  const parser = new XQuery.Parser(query, { reset() {}, terminal() {}, nonterminal() {}, ambiguity() {} });
  try {
    parser.parse_Module();
  } catch (e) {
    if (!(e instanceof XQuery.ParseException)) throw e;
    return explain(parser, e, query, 1);
  }
  return undefined;
}

for (const c of cases) {
  test(`syntax error as in BaseX: ${c.query}`, () => {
    const found = issue(c.query);
    assert.ok(found, 'no syntax error');
    assert.equal(found.kind, c.kind, found.message);
    if (c.column !== undefined) assert.equal(found.position + 1, c.column, found.message);
    if (c.text !== undefined) assert.ok(found.message.includes(c.text), found.message);
  });
}
