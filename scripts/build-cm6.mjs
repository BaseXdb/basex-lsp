// Builds the editor of the DBA (editors/basex-cm6) into one script, dist/basex-cm6-<version>.js: node scripts/build-cm6.mjs [file]
// It includes CodeMirror 6 and the language support of this repository (no import is left), as the DBA takes it as a plain vendored <script>.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

/** The commit that the script is built from, as BaseX has to know which one it took: the one of the CI, or of the working tree (`+` if it has changes). */
function commit() {
  if (process.env.CI_COMMIT_SHORT_SHA) return process.env.CI_COMMIT_SHORT_SHA;
  try { return git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain') ? '+local changes' : ''); } catch { return 'unknown'; }
}

/** The timestamp of the build (UTC, to the second): that of the commit, so that the same commit gives the same script, or the current time if the working tree has changes (the build of a developer, who wants to tell builds apart). */
function buildTime() {
  const now = new Date().toISOString().slice(0, 19) + 'Z';
  try { return git('status', '--porcelain') ? now : new Date(git('show', '-s', '--format=%cI', 'HEAD')).toISOString().slice(0, 19) + 'Z'; } catch { return now; }
}

const read = file => readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n').trimEnd();
/** The text as lines of a comment. */
const block = text => text.split('\n').map(line => (' * ' + line).trimEnd()).join('\n');
/** The Apache License text, the section of the file `LICENSES` that starts with its name (which the sections of other licenses follow, between lines of dashes). */
const apache = read('LICENSES').split(/^-{20,}$/m).map(section => section.trim()).find(section => section.startsWith('Apache License'));

/** The notice that stays in the minified script (the \`!\` marks it as a legal comment), and what it was built from. */
const banner = (built, date, language) => `/*!
 * BaseX editor (CodeMirror 6), for the DBA and the BaseX wiki.
 * Built from basex-lsp, commit ${built}, ${date}; language support @basex/codemirror-lang-xquery ${language}.
 *
 * Bundled third-party libraries, all under the MIT License:
 *   CodeMirror 6, Lezer, @codemirror/lang-html, lang-javascript, lang-json, lang-markdown, lang-xml, @codemirror/theme-one-dark
 *     Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
 *     https://codemirror.net | https://lezer.codemirror.net
 *   CodeMirror themes (@fsegurai/codemirror-theme-bundle, the "Material Light" theme)
 *     Copyright (c) Fabián Segura — https://github.com/fsegurai/codemirror-themes
 *
 * Also bundles @basex/codemirror-lang-xquery (the language support of BaseX), Copyright (c) BaseX Team, under the BSD 3-Clause License.
 * Its parser contains code fragments from REx (Gunther Rademacher), under the Apache License, Version 2.0.
 * The texts of these two licenses follow those of the MIT License.
 *
 * MIT License:
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * BSD 3-Clause License:
${block(read('LICENSE'))}
 *
 * Apache License, Version 2.0:
${block(apache)}
 */`;

/** Builds the script into `outfile`, and returns what it was built from. */
export async function buildCm6(outfile) {
  outfile ??= path.join(root, 'dist', `basex-cm6-${JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version}.js`);
  const built = commit(), date = buildTime(), language = JSON.parse(readFileSync(path.join(root, 'editors', 'codemirror', 'package.json'), 'utf8')).version;
  await build({
    entryPoints: [path.join(root, 'editors', 'basex-cm6', 'src', 'entry.ts')], outfile,
    tsconfig: path.join(root, 'editors', 'basex-cm6', 'tsconfig.json'),   // where the language support is found: its source
    bundle: true, format: 'iife', platform: 'browser', target: 'es2020', minify: true, legalComments: 'none',
    banner: { js: banner(built, date, language) },
  });
  return { outfile, built, language };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { outfile, built, language } = await buildCm6(process.argv[2] && path.resolve(process.argv[2]));
  console.log(`${outfile} (basex-lsp ${built}, @basex/codemirror-lang-xquery ${language})`);
}
