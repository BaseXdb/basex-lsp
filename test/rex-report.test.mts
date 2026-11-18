import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { XQuery } from '../packages/core/src/parser/XQuery.ts';
import { explain } from '../packages/core/src/errors.ts';

/**
 * Compares the syntax errors of this project with those of the REx parser of BaseX, over the queries of a report that BaseX
 * writes when it compares the REx parser with the handwritten one (`basex/tmp/report-new.md`). It runs if the environment variable
 * `REX_REPORT` names that file: `REX_REPORT=<path> npm test`. The queries in the report may be shortened, so a few differences are
 * not real; `KNOWN` lists those, and the test fails on any other.
 */
const path = process.env.REX_REPORT;

/** The queries (by the name of the report) that differ for a reason that is not the wording: the report shortens the query, or the error is no syntax error here. */
const KNOWN = new Set(['ValidateExpr.xml: validateexpr-46', 'ExtensionExpr.xml: K2-ExtensionExpression-15', 'MethodCall.xml: method-920']);

test('syntax errors are worded as the REx parser of BaseX words them', { skip: path ? false : 'REX_REPORT names no report of BaseX' }, () => {
  const report = readFileSync(path!, 'utf8');
  const message = (line: string) => line.slice(line.lastIndexOf('] ') + 2);
  const differences: string[] = [];
  let compared = 0;
  for (const m of report.matchAll(/^### `([^`]+)`\n\n```\nquery:  ([\s\S]*?)\nmanual: [^\n]*\nrex:    ([^\n]*)\n```/gm)) {
    const [, name, query, rex] = m;
    if (!rex.includes('[XPST0003]')) continue;
    const parser = new XQuery.Parser(query, { reset() {}, terminal() {}, nonterminal() {}, ambiguity() {} });
    let ours: string | undefined;
    try {
      parser.parse_Module();
    } catch (e) {
      if (!(e instanceof XQuery.ParseException)) throw e;
      ours = explain(parser, e, query, 1)?.message;
    }
    compared++;
    if (ours !== message(rex) && !KNOWN.has(name)) differences.push(`${name}: ${query.slice(0, 80)}\n  rex:  ${message(rex)}\n  ours: ${ours}`);
  }
  console.log(`${compared} queries compared, ${differences.length} differ`);
  assert.deepEqual(differences, []);
});
