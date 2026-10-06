import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readdir, readFile, writeFile, copyFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eclipseGrammar } from './eclipse-grammar.mjs';
import { JARS } from './eclipse-libs.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const eclipse = path.join(root, 'editors', 'eclipse');
const assets = path.join(root, 'assets');
// The root package.json has x.y.z-SNAPSHOT or x.y.z, the manifest x.y.z.qualifier. As Tycho does, a snapshot gets the UTC build time
// as its qualifier (or $BUILD_QUALIFIER, for reproducible builds), and a release has none.
const version = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
const [, base, snapshot] = /^(\d+\.\d+\.\d+)(-SNAPSHOT)?$/.exec(version) ?? [];
if (!base) throw new Error(`Unsupported version ${version}: use x.y.z or x.y.z-SNAPSHOT`);
const manifest = await readFile(path.join(eclipse, 'META-INF', 'MANIFEST.MF'), 'utf8');
if (!manifest.split(/\r?\n/).includes(`Bundle-Version: ${base}.qualifier`)) throw new Error(`Bundle-Version in the manifest must be ${base}.qualifier`);
const qualifier = process.env.BUILD_QUALIFIER ?? new Date().toISOString().replace(/\D/g, '').slice(0, 12);
const bundleVersion = snapshot ? `${base}.${qualifier}` : base;

// The plugin is compiled against jars of LSP4E and the Eclipse platform: those of an Eclipse installation (ECLIPSE_HOME), or else the ones
// that `npm run eclipse:libs` downloads, which need no installation.
const downloaded = path.join(root, 'out', 'eclipse-libs');
const eclipseHome = process.env.ECLIPSE_HOME ?? (existsSync(path.join(downloaded, 'plugins')) ? downloaded : undefined);
const fromDownload = !process.env.ECLIPSE_HOME;   // then exactly the jars that were downloaded and checked; in an installation, the newest of each
if (!eclipseHome) throw new Error('Set ECLIPSE_HOME to your Eclipse installation directory, or run npm run eclipse:libs to download what is needed');
const plugins = path.join(eclipseHome, 'plugins');
const installed = await readdir(plugins);
function pluginJar(id) {
  if (fromDownload) {
    if (!installed.includes(JARS[id])) throw new Error(`${JARS[id]} is missing in ${plugins}: run npm run eclipse:libs`);
    return path.join(plugins, JARS[id]);
  }
  const matches = installed.filter(name => name.startsWith(`${id}_`) && name.endsWith('.jar'));
  matches.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!matches.length) throw new Error(`Required Eclipse plugin is missing: ${id}`);
  return path.join(plugins, matches.at(-1));
}

const javaBin = name => process.env.JAVA_HOME
  ? path.join(process.env.JAVA_HOME, 'bin', name + (process.platform === 'win32' ? '.exe' : ''))
  : name;
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
}

const server = path.join(root, 'packages', 'server', 'out', 'server.cjs');
await stat(server);
// The compiler has to read the class files of LSP4E, which are for Java 21 (the plugin's own classes are made for Java 17).
if (fromDownload) {
  const version = spawnSync(javaBin('javac'), ['-version'], { encoding: 'utf8' });
  const major = Number(/javac (\d+)/.exec(`${version.stdout}${version.stderr}`)?.[1]);
  if (!(major >= 21)) throw new Error(`The compiler is ${major ? `JDK ${major}` : 'not found'}: JDK 21 or later is needed to read the class files of the downloaded LSP4E (set JAVA_HOME)`);
}
const work = await mkdtemp(path.join(tmpdir(), 'basex-lsp-eclipse-'));
try {
  const classes = path.join(work, 'classes');
  const serverDir = path.join(work, 'server');
  await mkdir(classes);
  await mkdir(serverDir);
  await copyFile(server, path.join(serverDir, 'server.js'));
  const grammarDir = path.join(work, 'grammar', 'syntaxes');   // the grammar of VS Code, under the scope name of the plugin
  await mkdir(grammarDir, { recursive: true });
  await writeFile(path.join(grammarDir, 'xquery.tmLanguage.json'), eclipseGrammar(await readFile(path.join(root, 'editors', 'vscode', 'syntaxes', 'xquery.tmLanguage.json'), 'utf8')));
  const classpath = [pluginJar('org.eclipse.lsp4e'), pluginJar('org.eclipse.core.runtime'),
    pluginJar('org.eclipse.equinox.common')].join(path.delimiter);
  run(javaBin('javac'), ['--release', '17', '-classpath', classpath, '-d', classes,
    path.join(eclipse, 'src', 'org', 'basex', 'lsp', 'eclipse', 'BaseXLanguageServer.java')]);

  const dist = path.join(root, 'dist');
  await mkdir(dist, { recursive: true });
  const output = path.join(dist, `org.basex.lsp.eclipse_${bundleVersion}.jar`);
  const manifestFile = path.join(work, 'MANIFEST.MF');
  await writeFile(manifestFile, manifest.replace(`Bundle-Version: ${base}.qualifier`, () => `Bundle-Version: ${bundleVersion}`));
  run(javaBin('jar'), ['--create', '--file', output, '--manifest', manifestFile,
    '-C', classes, '.', '-C', eclipse, 'plugin.xml', '-C', path.join(work, 'grammar'), 'syntaxes',
    '-C', assets, 'language-configuration.json', '-C', root, 'LICENSE', '-C', root, 'LICENSES', '-C', work, 'server']);
  const entries = new Set(execFileSync(javaBin('jar'), ['--list', '--file', output],
    { encoding: 'utf8' }).trim().split(/\r?\n/));
  for (const entry of ['META-INF/MANIFEST.MF', 'plugin.xml',
    'org/basex/lsp/eclipse/BaseXLanguageServer.class', 'server/server.js',
    'syntaxes/xquery.tmLanguage.json', 'language-configuration.json', 'LICENSE', 'LICENSES']) {
    if (!entries.has(entry)) throw new Error(`Eclipse jar is missing ${entry}`);
  }
  console.log(output);
} finally {
  await rm(work, { recursive: true, force: true });
}
