// The modules of the imports, which the host of the editor gives. Hover, signature help and the error marks read what
// was loaded ahead of them; "go to definition" loads again, as it has to lead to the module as it is now.
import { Facet, StateEffect, StateField, Text, type EditorState } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { analyze, declarationAtName, importedOccurrence, sites, uriToPath, type Analysis, type DefinitionTarget, type Imported, type Import, type Occurrence } from '@basex/core';
import { analysisLimit, analysisOf } from './analysis.ts';
import type { XQueryModule, XQueryModuleRequest, XQueryModules } from './index.ts';

/** A module that the host has given, with its analysis. Positions are those of an editor that shows it. */
export interface Loaded { module: XQueryModule; analysis: Analysis; doc: Text }

/** The modules of each import, by `keyOf`: one entry per site of the import, `undefined` where there is no module. */
export type LoadedModules = ReadonlyMap<string, (Loaded | undefined)[]>;

export const moduleHost = Facet.define<XQueryModules, XQueryModules | undefined>({ combine: values => values[0] });

/** An import as the host is asked about it: what decides which files it designates. */
const keyOf = (imported: Import, analysis: Analysis) =>
  JSON.stringify([imported.namespace.text, imported.hints.map(h => h.text), analysis.baseUri ?? null]);

const cache = new Map<string, Loaded>();   // by identity, so that an unchanged module is analyzed once
const CACHED = 100;

function loadedModule(module: XQueryModule, limit: number, held: Loaded | undefined): Loaded | undefined {
  // one that is too long is told without splitting it into lines, as it is at every load
  if (module.text.length > limit && module.text.replaceAll('\r\n', '\n').length > limit) return undefined;
  // most loads give what was given before: that is found without building the document again, first in what the editor
  // holds, which may be more than the cache does
  const same = (l: Loaded | undefined) => l && l.module.name === module.name && l.module.text === module.text && l.doc.length <= limit ? l : undefined;
  const unchanged = same(held) ?? same(cache.get(module.id)), known = cache.get(module.id) ?? held;
  if (unchanged) {
    unchanged.module = module;   // the host gets back what it gave last
    return unchanged;
  }
  const lines = module.text.split(/\r\n?|\n/), doc = Text.of(lines), text = doc.toString();   // line endings as in an editor
  if (text.length > limit) return undefined;
  if (known && known.module.name === module.name && known.doc.eq(doc)) {   // only the line endings differ
    known.module = module;
    return known;
  }
  const loaded = { module, analysis: analyze(text), doc };
  cache.delete(module.id);
  cache.set(module.id, loaded);
  if (cache.size > CACHED) cache.delete(cache.keys().next().value!);
  return loaded;
}

/** What the host is asked about an import. */
const requestOf = (imported: Import, analysis: Analysis): XQueryModuleRequest => ({
  namespace: imported.namespace.text, hints: imported.hints.map(h => h.text), baseUri: analysis.baseUri,
  repositoryPath: uriToPath(imported.namespace.text),
});

/** Asks the host for the modules of some imports of a document. A failed request counts as "no module". */
export async function loadImports(host: XQueryModules, imports: Import[], analysis: Analysis, limit: number, held: LoadedModules = new Map()): Promise<LoadedModules> {
  const byId = new Map([...held.values()].flat().flatMap(l => l ? [[l.module.id, l] as const] : []));
  return new Map(await Promise.all(imports.map(async imported => {
    let found: (Loaded | undefined)[];
    try {
      const modules = await host.load(requestOf(imported, analysis));
      found = sites(imported).map((_, i) => modules[i] ? loadedModule(modules[i], limit, byId.get(modules[i].id)) : undefined);
    } catch {
      found = sites(imported).map(() => undefined);
    }
    return [keyOf(imported, analysis), found] as const;
  })));
}

/** The modules of an import, out of what was loaded. */
export const modulesIn = (loaded: LoadedModules, analysis: Analysis) => (imported: Import) => loaded.get(keyOf(imported, analysis)) ?? [];

/** The editors that are closed, or have lost the support of modules: nothing is opened for them any more. */
const destroyed = new WeakSet<EditorView>();

export const setModules = StateEffect.define<LoadedModules>();
const refresh = StateEffect.define<null>();

export const modulesField = StateField.define<LoadedModules>({
  create: () => new Map(),
  update: (value, tr) => tr.effects.reduce((v, e) => e.is(setModules) ? e.value : v, value),
});

const loadedOf = (state: EditorState): LoadedModules => state.field(modulesField, false) ?? new Map();

/** The modules of an import of the document, as far as they are loaded. */
export const modulesOf = (state: EditorState) => modulesIn(loadedOf(state), analysisOf(state));

/** The declaration of a function in an imported module, for hover and signature help. */
export const importedIn = (state: EditorState): Imported => use => {
  const found = importedOccurrence(use, analysisOf(state), modulesOf(state));
  const declaration = found && declarationAtName(found.module.analysis, found.occurrence);
  return found && declaration && { declaration, module: found.module.module.name, line: found.module.doc.lineAt(found.occurrence.begin).number, id: found.module.module.id };
};

/**
 * What the link to a definition in another module does, for hover and signature help: as go to definition, it loads the
 * modules again, as the one that was loaded ahead may have changed.
 */
export function openDefinition(view: EditorView, use: Occurrence | undefined): (() => void) | undefined {
  return use && view.state.facet(moduleHost) ? () => { followImport(view, { kind: 'imported', use }); } : undefined;
}

/**
 * Goes to a definition outside of the document: loads the modules that may have it, and lets the host open the one that
 * does. The answer is dropped if the text or the selection has changed by then. Returns false if nothing can be asked.
 */
export function followImport(view: EditorView, target: Exclude<DefinitionTarget, { kind: 'local' }>): boolean {
  const { state } = view, host = state.facet(moduleHost), analysis = analysisOf(state);
  if (!host) return false;
  const outdated = () => destroyed.has(view) || view.state.doc !== state.doc || !view.state.selection.eq(state.selection);
  if (target.kind === 'module') {
    // the module is only shown: it is not analyzed, and so it may be of any size
    host.load(requestOf(target.imported, analysis)).then(modules => {
      const module = modules[target.index];
      if (module && !outdated()) host.open(module, 0, 0);
    }, () => {});
    return true;
  }
  const imports = analysis.imports.filter(i => i.namespace.text === analysis.names.namespace(target.use));
  if (!imports.length) return false;
  loadImports(host, imports, analysis, state.facet(analysisLimit), loadedOf(state)).then(loaded => {
    if (outdated()) return;
    const found = importedOccurrence(target.use, analysis, modulesIn(loaded, analysis));
    if (found) host.open(found.module.module, found.occurrence.begin, found.occurrence.end);
  });
  return true;
}

/** Has the modules of the imports loaded again, as after a module has been changed. */
export const refreshModules = (view: EditorView) => view.dispatch({ effects: refresh.of(null) });

const sameModules = (a: LoadedModules, b: LoadedModules) =>
  a.size === b.size && [...a].every(([key, modules]) => b.get(key)?.length === modules.length && modules.every((m, i) => m === b.get(key)![i]));

/** Loads the modules of the imports when they change, when the editor gets the focus, and on request. */
const loader = ViewPlugin.fromClass(class {
  private keys: string;
  private request = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private view: EditorView) {
    destroyed.delete(view);
    this.keys = this.keysOf(view.state);
    this.schedule(0);
  }

  private keysOf(state: EditorState) {
    const analysis = analysisOf(state);
    return analysis.imports.map(i => keyOf(i, analysis)).join('\n');
  }

  update(update: ViewUpdate) {
    const keys = update.docChanged ? this.keysOf(update.state) : this.keys;
    if (update.transactions.some(tr => tr.effects.some(e => e.is(refresh))) || (update.focusChanged && update.view.hasFocus)) this.schedule(0);
    else if (keys !== this.keys) this.schedule(300);   // an import is being typed
    this.keys = keys;
  }

  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.request++;   // what is still loading is outdated
    this.timer = setTimeout(() => this.load(), delay);
  }

  private async load() {
    const { state } = this.view, host = state.facet(moduleHost), analysis = analysisOf(state), request = ++this.request;
    if (!host || !analysis.imports.length) return;
    const loaded = await loadImports(host, analysis.imports, analysis, state.facet(analysisLimit), loadedOf(state));
    if (request === this.request && !sameModules(loaded, loadedOf(this.view.state))) this.view.dispatch({ effects: setModules.of(loaded) });
  }

  destroy() {
    destroyed.add(this.view);
    clearTimeout(this.timer);
    this.request++;
  }
});

/** The loading of modules, for the editor of a host that can give them. */
export const moduleSupport = (host: XQueryModules) => [moduleHost.of(host), modulesField, loader];
