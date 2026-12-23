import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { xquery, type XQueryModule, type XQueryModuleRequest, type XQueryModules } from '../src/index.ts';
import { analysisOf } from '../src/analysis.ts';
import { definitionIn, hoverIn, signatureHelpOf } from '../src/hover.ts';
import { diagnosticsOf } from '../src/lint.ts';
import { followImport, loadImports, modulesField, moduleSupport, refreshModules, setModules } from '../src/modules.ts';
import { clickDefinition, goToDefinition } from '../src/navigation.ts';

const LIB = 'module namespace l = "lib";\r\n\r\ndeclare variable $l:v := 1;\r\ndeclare function l:f($a) { $a };';
const lib: XQueryModule = { id: '/files/lib.xqm', name: 'lib.xqm', text: LIB };
const MAIN = 'import module namespace m = "lib" at "lib.xqm";\n';
/** An offset in the module, as an editor that shows it counts. */
const inLib = (part: string) => LIB.replaceAll('\r\n', '\n').indexOf(part);

/** A host with the given modules by location hint, which records what is asked and opened. */
function host(modules: Record<string, XQueryModule> = { 'lib.xqm': lib }) {
  const asked: XQueryModuleRequest[] = [], opened: unknown[][] = [];
  const api: XQueryModules = {
    async load(request) { asked.push(request); return (request.hints.length ? request.hints : [request.repositoryPath]).map(h => modules[h] ?? null); },
    open: (module, begin, end) => opened.push([module.id, begin, end]),
  };
  return { api, asked, opened };
}

/** A state with the cursor at the `|` of a text, and a view that is enough for going to a definition. */
function setUp(marked: string, api: XQueryModules) {
  const anchor = marked.includes('|') ? marked.indexOf('|') : marked.length;
  const state = EditorState.create({ doc: marked.replace('|', ''), selection: { anchor }, extensions: [xquery({ modules: api })] });
  const view = { state, dispatch() {}, focus() {} } as unknown as EditorView;
  return { state, view };
}

/** The state after the modules of its imports have arrived. */
async function loaded(state: EditorState, api: XQueryModules) {
  const analysis = analysisOf(state), modules = await loadImports(api, analysis.imports, analysis, 1_000_000);
  // the field takes the value of the effect that the loader dispatches
  return state.update({ effects: setModules.of(modules) }).state;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('go to definition in an imported module: the module is opened with the name selected, at offsets of the editor', async () => {
  for (const [use, name] of [['m:f|(1)', 'l:f'], ['$m:v|', '$l:v']]) {
    const { api, opened } = host(), { view } = setUp(MAIN + use, api);
    assert.equal(goToDefinition(view), true);
    await settle();
    const begin = inLib(name);
    assert.deepEqual(opened, [[lib.id, begin, begin + name.length]]);
  }
});

test('go to definition on a location hint opens the module; a name of no imported namespace asks for nothing', async () => {
  const { api, asked, opened } = host();
  goToDefinition(setUp('import module namespace m = "lib" at "li|b.xqm"; 1', api).view);
  await settle();
  assert.deepEqual(opened, [[lib.id, 0, 0]]);
  asked.length = 0;
  assert.equal(goToDefinition(setUp(MAIN + 'local:g|()', api).view), false);
  assert.equal(asked.length, 0);
});

test('the request: namespace, hints, the declared base URI, and the file of the namespace in a repository', async () => {
  const { api, asked } = host();
  await loaded(setUp('declare base-uri "sub/";\nimport module "http://example.org/a/b"; 1', api).state, api);
  assert.deepEqual(asked, [{ namespace: 'http://example.org/a/b', hints: [], baseUri: 'sub/', repositoryPath: 'org/example/a/b' }]);
});

test('a click on an imported name leaves the cursor on it, for the way back; a click elsewhere leaves it as it was', async () => {
  const { api, opened } = host(), { state } = setUp(MAIN + 'm:f(1)|', api);
  const view = { state, dispatch(spec: Parameters<EditorState['update']>[0]) { view.state = view.state.update(spec).state; }, focus() {} };
  const use = MAIN.length + 2;
  assert.equal(clickDefinition(view as unknown as EditorView, use), true);
  await settle();
  assert.equal(view.state.selection.main.head, use);
  assert.equal(opened.length, 1);
  assert.equal(clickDefinition(view as unknown as EditorView, MAIN.length + 5), false);
  assert.equal(view.state.selection.main.head, use);
});

test('the definition link selects the declared name, also if other declarations share its line', async () => {
  const text = 'module namespace l = "lib"; declare function l:a() { 1 }; declare function l:b() { 2 };';
  const { api, opened } = host({ 'lib.xqm': { ...lib, text } }), { state } = setUp(MAIN + 'm:b()', api), ready = await loaded(state, api);
  definitionIn({ state: ready } as EditorView, hoverIn(ready, MAIN.length + 2)!.definition)!.select();
  await settle();
  assert.deepEqual(opened, [[lib.id, text.indexOf('l:b'), text.indexOf('l:b') + 3]]);
});

test('an answer is dropped if the text or the selection has changed by then', async () => {
  const { api, opened } = host(), { state, view } = setUp(MAIN + 'm:f|(1)', api);
  goToDefinition(view);
  (view as { state: EditorState }).state = state.update({ changes: { from: 0, insert: ' ' } }).state;
  await settle();
  assert.deepEqual(opened, []);
});

test('without modules, an imported name leads nowhere and is not judged', () => {
  const state = EditorState.create({ doc: MAIN + 'm:g()', extensions: [xquery()] });
  assert.equal(followImport({ state } as EditorView, { kind: 'imported', use: analysisOf(state).occurrences.at(-1)! }), false);
  assert.deepEqual(diagnosticsOf(state).filter(d => d.severity === 'error'), []);
});

test('the errors of imported names, once the modules are there, and none while a module is missing', async () => {
  const errors = (state: EditorState) => diagnosticsOf(state).filter(d => d.severity === 'error').map(d => d.source);
  const { api } = host(), { state } = setUp(MAIN + '(m:g(), m:f(1, 2), $m:w, m:f(1))', api);
  assert.deepEqual(errors(state), []);
  assert.deepEqual(errors(await loaded(state, api)), ['XPST0017', 'XPST0017', 'XPST0008']);
  const missing = host({});
  assert.deepEqual(errors(await loaded(setUp(MAIN + 'm:g()', missing.api).state, missing.api)), []);
  const failing: XQueryModules = { load: async () => { throw new Error('offline'); }, open() {} };
  assert.deepEqual(errors(await loaded(setUp(MAIN + 'm:g()', failing).state, failing)), []);
});

test('hover and signature help of an imported function, with a link that opens its module', async () => {
  const { api, opened } = host(), { state } = setUp(MAIN + 'm:f(1)', api), ready = await loaded(state, api);
  const hover = hoverIn(ready, MAIN.length + 2)!;
  assert.match(hover.signature, /l:f\(\$a\)/);
  const { use, ...where } = hover.definition as { use: unknown };
  assert.deepEqual(where, { module: 'lib.xqm', line: 4, id: lib.id, nameBegin: inLib('l:f'), nameEnd: inLib('l:f') + 3 });
  definitionIn({ state: ready } as EditorView, hover.definition)!.select();
  await settle();
  assert.deepEqual(opened, [[lib.id, inLib('l:f'), inLib('l:f') + 3]]);
  const call = await loaded(setUp(MAIN + 'm:f(|', api).state, api);
  assert.equal(signatureHelpOf(call)?.definition && 'module' in signatureHelpOf(call)!.definition!, true);
  assert.equal(call.field(modulesField).size, 1);
});

test('%private is told by the name of the annotation, however it is written', async () => {
  const module: XQueryModule = { id: '/files/lib.xqm', name: 'lib.xqm', text: [
    'module namespace l = "lib";', 'declare namespace a = "http://www.w3.org/2012/xquery";', 'declare namespace o = "other";',
    'declare %xq:private() function l:p() { 1 };', 'declare %a:private function l:q() { 1 };',
    'declare %Q{http://www.w3.org/2012/xquery}private variable $l:s := 1;', 'declare %o:private function l:r() { 1 };',
  ].join('\n') };
  const { api } = host({ 'lib.xqm': module });
  const state = await loaded(setUp(MAIN + 'm:p(), m:q(), $m:s, m:r()', api).state, api);
  assert.deepEqual(diagnosticsOf(state).map(d => d.message.replace(/^\[\w+\] /, '')),
    ['Function not visible: m:p.', 'Function not visible: m:q.', 'Variable $m:s is private.']);
});

test('private declarations of an imported module are marked, as BaseX does, and go to definition still leads there', async () => {
  const hidden: XQueryModule = { id: '/files/lib.xqm', name: 'lib.xqm', text: [
    'module namespace l = "lib";', 'declare %private ( ) variable $l:s := 1;', 'declare %private() function l:p() { 1 };',
    'declare %private record l:r(a);', 'declare %private type l:t as xs:integer;', 'declare function l:p($a) { $a };',
  ].join('\n') };
  const { api, opened } = host({ 'lib.xqm': hidden });
  const state = await loaded(setUp(MAIN + '$m:s, m:p(), m:p(1), m:r(1), m:t(1), 1 instance of m:t', api).state, api);
  assert.deepEqual(diagnosticsOf(state).map(d => d.message.replace(/^\[\w+\] /, '')), [
    'Variable $m:s is private.', 'm:p: 0 arguments supplied, 1 expected.', 'Function not visible: m:r.', 'Function not visible: m:t.', 'Unknown type: m:t.',
  ]);
  goToDefinition(setUp(MAIN + '$m:s|', api).view);
  await settle();
  assert.equal(opened.length, 1);
});

test('a module of an import is opened however large it is', async () => {
  const large: XQueryModule = { ...lib, text: LIB + ' '.repeat(2_000_000) };
  const { api, opened } = host({ 'lib.xqm': large });
  goToDefinition(setUp('import module namespace m = "lib" at "li|b.xqm"; 1', api).view);
  await settle();
  assert.deepEqual(opened, [[lib.id, 0, 0]]);
});

test('a public function is preferred to a private one of another file of the namespace', async () => {
  const file = (id: string, declaration: string): XQueryModule => ({ id, name: id, text: 'module namespace l = "lib";\n' + declaration });
  const modules = { 'a.xqm': file('a', 'declare %private function l:f($a) { 1 };'), 'b.xqm': file('b', 'declare function l:f($a) { 2 };') };
  const { api, opened } = host(modules);
  goToDefinition(setUp('import module namespace m = "lib" at "a.xqm", "b.xqm";\nm:f|(1)', api).view);
  await settle();
  assert.equal(opened[0][0], 'b');
});

test('constructor functions of imported types are judged by their arity', async () => {
  const types: XQueryModule = { id: '/files/lib.xqm', name: 'lib.xqm', text: [
    'module namespace l = "lib";', 'declare type l:i as xs:integer;', 'declare record l:r(a);',
  ].join('\n') };
  const { api } = host({ 'lib.xqm': types });
  const state = await loaded(setUp(MAIN + 'm:i(), m:i(1), m:i(1, 2), m:r(1), m:r(1, 2)', api).state, api);
  assert.deepEqual(diagnosticsOf(state).map(d => d.message.replace(/^\[\w+\] /, '')),
    ['m:i: 2 arguments supplied, 0 or 1 expected.', 'm:r: 2 arguments supplied, 1 expected.']);
});

test('a type constructor and a function of the same name are judged together', async () => {
  const both: XQueryModule = { id: '/files/lib.xqm', name: 'lib.xqm', text: [
    'module namespace l = "lib";', 'declare type l:t as xs:integer;', 'declare function l:t($a, $b) { $a + $b };',
  ].join('\n') };
  const { api } = host({ 'lib.xqm': both });
  const state = await loaded(setUp(MAIN + 'm:t(), m:t(1), m:t(1, 2), m:t(1, 2, 3)', api).state, api);
  assert.deepEqual(diagnosticsOf(state).map(d => d.message.replace(/^\[\w+\] /, '')),
    ['m:t: 3 arguments supplied, 0-2 expected.']);
});

test('a record whose inherited fields are not known may take any number of arguments, beside a function of its name', async () => {
  const module: XQueryModule = { id: '/files/lib.xqm', name: 'lib.xqm', text: [
    'module namespace l = "lib";', 'import module namespace b = "base" at "base.xqm";',
    'declare record l:r extends b:p();', 'declare function l:r($a, $b) { $a + $b };',
  ].join('\n') };
  const { api } = host({ 'lib.xqm': module });
  const state = await loaded(setUp(MAIN + 'm:r(), m:r(1), m:r(1, 2), m:r(1, 2, 3)', api).state, api);
  assert.deepEqual(diagnosticsOf(state), []);
});

test('a call of a constructor leads to the type, not to a function of the name that it does not fit', async () => {
  for (const type of ['declare type l:t as xs:integer;', 'declare record l:t extends b:p();']) {
    const module: XQueryModule = { id: '/files/lib.xqm', name: 'lib.xqm', text: [
      'module namespace l = "lib";', 'import module namespace b = "base" at "base.xqm";', type, 'declare function l:t($a, $b) { 1 };',
    ].join('\n') };
    const { api, opened } = host({ 'lib.xqm': module });
    const ready = await loaded(setUp(MAIN + 'm:t(1)', api).state, api);
    // the hover shows the constructor, and leads to the type
    const hover = hoverIn(ready, MAIN.length + 2)!;
    assert.equal(hover.signature, type.includes('record') ? 'l:t(…) as l:t' : 'l:t($value as xs:anyAtomicType? := .) as l:t?', type);
    assert.equal(hover.definition && 'nameBegin' in hover.definition && hover.definition.nameBegin, module.text.indexOf('l:t'), type);
    const name = module.text.indexOf('l:t');   // in the declaration of the type
    goToDefinition(setUp(MAIN + 'm:t|(1)', api).view);
    await settle();
    assert.deepEqual(opened.splice(0), [[module.id, name, name + 3]], type);
    goToDefinition(setUp(MAIN + 'm:t|(1, 2)', api).view);
    await settle();
    assert.equal(opened.length, 1, type);
    // while the arguments are being typed, the function that may be meant is shown
    const typing = await loaded(setUp(MAIN + 'm:t(1|', api).state, api);
    assert.equal(signatureHelpOf(typing)?.label, 'l:t($a, $b)', type);
  }
});

test('an imported type without a constructor function cannot be called', async () => {
  const module: XQueryModule = { id: '/files/lib.xqm', name: 'lib.xqm', text: [
    'module namespace l = "lib";', 'declare type l:t as record(a);', 'declare %private type l:p as map(*);',
  ].join('\n') };
  const { api, opened } = host({ 'lib.xqm': module });
  const state = await loaded(setUp(MAIN + 'm:t(1), m:p(1)', api).state, api);
  assert.deepEqual(diagnosticsOf(state).map(d => d.message.replace(/^\[\w+\] /, '')), ['Unknown function: m:t.', 'Unknown function: m:p.']);
  goToDefinition(setUp(MAIN + 'm:t|(1)', api).view);
  await settle();
  assert.deepEqual(opened, []);
});

test('hover and signature help of an imported record show the parameters of its constructor', async () => {
  const module: XQueryModule = { id: '/files/lib.xqm', name: 'lib.xqm', text: 'module namespace l = "lib"; declare record l:r(a, b);' };
  const { api } = host({ 'lib.xqm': module });
  const written = await loaded(setUp(MAIN + 'm:r(1, 2)', api).state, api);   // the cursor behind the call: no signature help
  assert.equal(hoverIn(written, MAIN.length + 2)?.signature, 'l:r($a, $b) as l:r');
  const call = await loaded(setUp(MAIN + 'm:r(1, |2)', api).state, api);
  assert.equal(signatureHelpOf(call)?.label, 'l:r($a, $b) as l:r');
});

test('the definition link loads the module again, and selects the declaration where it is by then', async () => {
  const module = (text: string): XQueryModule => ({ id: '/files/lib.xqm', name: 'lib.xqm', text });
  const modules = { 'lib.xqm': module('module namespace l = "lib"; declare function l:f($a) { 1 };') };
  const { api, asked, opened } = host(modules), ready = await loaded(setUp(MAIN + 'm:f(1)', api).state, api);
  const definition = definitionIn({ state: ready } as EditorView, hoverIn(ready, MAIN.length + 2)!.definition)!;
  const changed = 'module namespace l = "lib"; declare variable $l:v := 1; declare function l:f($a) { 2 };';
  modules['lib.xqm'] = module(changed);
  const before = asked.length;
  definition.select();
  await settle();
  assert.equal(asked.length, before + 1);
  assert.deepEqual(opened, [[module('').id, changed.indexOf('l:f'), changed.indexOf('l:f') + 3]]);
});

test('unchanged modules keep their analyses, also more of them than the cache holds', async () => {
  const range = [...Array(120).keys()], modules: Record<string, XQueryModule> = {};
  for (const i of range) modules[`l${i}.xqm`] = { id: `/many/l${i}.xqm`, name: `l${i}.xqm`, text: `module namespace l${i} = "l${i}";` };
  const { api } = host(modules), state = setUp(range.map(i => `import module namespace l${i} = "l${i}" at "l${i}.xqm";`).join('\n') + '1', api).state;
  const analysis = analysisOf(state);
  const first = await loadImports(api, analysis.imports, analysis, 1_000_000);
  const second = await loadImports(api, analysis.imports, analysis, 1_000_000, first);
  assert.ok([...first].every(([key, found]) => second.get(key)![0] === found[0]));
});

test('a module that is longer than the limit counts as missing', async () => {
  const { api } = host({ 'lib.xqm': { ...lib, text: LIB + '\r\n'.repeat(100) } }), analysis = analysisOf(setUp(MAIN + '1', api).state);
  assert.deepEqual([...(await loadImports(api, analysis.imports, analysis, 100)).values()], [[undefined]]);
  assert.ok([...(await loadImports(api, analysis.imports, analysis, 1000)).values()][0][0]);
});

/** The loader as CodeMirror runs it, on a view that is only what it uses: there is no DOM to make a real one. */
function running(marked: string, api: XQueryModules) {
  let { state } = setUp(marked, api);
  const [, , loader] = moduleSupport(api) as any[];
  let plugin: { update(update: object): void; destroy(): void };
  const view = {
    get state() { return state; },
    hasFocus: true,
    dispatch(spec: Parameters<EditorState['update']>[0]) {
      const transaction = state.update(spec);
      state = transaction.state;
      plugin.update({ view, state, transactions: [transaction], docChanged: transaction.docChanged, focusChanged: false });
    },
    focus() {},
  } as unknown as EditorView;
  plugin = loader.create(view);
  return {
    view,
    focus: () => plugin.update({ view, state, transactions: [], docChanged: false, focusChanged: true }),
    destroy: () => plugin.destroy(),
  };
}

/** Lets the timers that are due after some milliseconds run, and what they started. */
async function pass(t: TestContext, milliseconds: number) {
  t.mock.timers.tick(milliseconds);
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

test('the loader: at the start, on focus and on request, and once an import has been typed', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const modules = { 'lib.xqm': lib, 'other.xqm': { ...lib, id: '/files/other.xqm', name: 'other.xqm' } };
  const { api, asked } = host(modules), { view, focus, destroy } = running(MAIN + 'm:f(1)', api);
  await pass(t, 0);
  assert.equal(asked.length, 1);
  assert.equal(view.state.field(modulesField).size, 1);
  const held = view.state.field(modulesField);
  focus();
  await pass(t, 0);
  assert.equal(asked.length, 2);
  assert.equal(view.state.field(modulesField), held);   // nothing has changed: nothing is dispatched
  refreshModules(view);
  await pass(t, 0);
  assert.equal(asked.length, 3);
  // an import that is being typed is not asked for at each key
  const at = view.state.doc.toString().indexOf('lib.xqm');
  view.dispatch({ changes: { from: at, to: at + 'lib'.length, insert: 'othe' } });
  await pass(t, 200);
  view.dispatch({ changes: { from: at + 'othe'.length, insert: 'r' } });
  await pass(t, 299);
  assert.equal(asked.length, 3);
  await pass(t, 1);
  assert.equal(asked.length, 4);
  assert.deepEqual(asked[3].hints, ['other.xqm']);
  view.dispatch({ changes: { from: view.state.doc.length, insert: ' ' } });   // the imports stay
  await pass(t, 1000);
  assert.equal(asked.length, 4);
  destroy();
});

test('the loader of a closed editor: nothing is dispatched, and no module is opened', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { api, opened } = host(), { view, destroy } = running(MAIN + 'm:f|(1)', api);
  t.mock.timers.tick(0);   // loading
  goToDefinition(view);
  destroy();
  await pass(t, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(view.state.field(modulesField).size, 0);
  assert.deepEqual(opened, []);
});
