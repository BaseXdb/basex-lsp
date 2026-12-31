/**
 * What the pages of both editors have: the colours of the system, the outline, the problems pane and the chooser of themes,
 * and what a page tells a page that frames it. It knows neither editor, and each page has themes of its own.
 */

export const THEMES_HINT = 'Themes: hover to look, click to keep.';

export interface Theme { name: string; light: boolean }

/** The themes of a page: the light and the dark one that it takes by itself, and where it remembers the choice. */
export interface Themes<T extends Theme> { all: T[]; light: string; dark: string; key: string }

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const remembered = (key: string) => { try { return localStorage.getItem(key) ?? undefined; } catch { return undefined; } };
const remember = (key: string, name: string) => { try { localStorage.setItem(key, name); } catch { /* the choice is only not kept */ } };

// the page follows the setting of the system, also when it changes; its theme of the editor is chosen by it once, where none is remembered
const system = matchMedia('(prefers-color-scheme: dark)');

export function followSystem() {
  const follow = () => document.documentElement.classList.toggle('vars-dark', system.matches);
  follow();
  system.addEventListener('change', follow);
}

/** The theme of a light or a dark page: the remembered one if it is of that kind, else the one that the page takes by itself. */
function themeFor<T extends Theme>({ all, light, dark, key }: Themes<T>, isDark: boolean): T {
  const kept = all.find(t => t.name === remembered(key));
  return kept && kept.light !== isDark ? kept : all.find(t => t.name === (isDark ? dark : light))!;
}

export const initialTheme = <T extends Theme>(themes: Themes<T>): T =>
  themes.all.find(t => t.name === remembered(themes.key)) ?? themeFor(themes, system.matches);

/**
 * What a page is showing: whether its theme is dark, whether the problems are folded away, and for XQuery the text, the
 * sample and the selection, as offsets in a text whose line breaks are one character.
 */
export interface PageState {
  dark: boolean;
  closed: boolean;
  content?: { text: string; sample: number; anchor: number; head: number };
}

/**
 * Lets a page that frames this one ask for what it shows, and set it. It does nothing where the page is not framed.
 * `get` has no content where the text is not XQuery.
 */
export function frameable(chooser: ReturnType<typeof themeChooser>, get: () => PageState['content'], set: (content: NonNullable<PageState['content']>) => void) {
  addEventListener('message', event => {
    if (window.parent === window || event.source !== window.parent) return;
    const closed = () => byId('problems').classList.contains('closed');
    if (event.data?.type === 'playground-get') {
      window.parent.postMessage({ type: 'playground-state', state: { dark: chooser.dark(), closed: closed(), content: get() } satisfies PageState }, '*');
    } else if (event.data?.type === 'playground-set') {
      const state = event.data.state as PageState;
      chooser.setDark(state.dark);
      if (state.closed !== closed()) byId('problems-title').click();
      if (state.content) set(state.content);
    }
  });
}

/** Fills the outline; a click goes to a declaration. */
export function showOutline<D extends { kind: string; name: string; detail?: string }>(declarations: D[], go: (declaration: D) => void) {
  byId('outline').replaceChildren(...declarations.map(d => {
    const item = document.createElement('li');
    item.className = `kind-${d.kind}`;
    item.innerHTML = `<b></b> <span></span>`;
    item.querySelector('b')!.textContent = d.name;
    item.querySelector('span')!.textContent = d.detail || d.kind;
    item.onclick = () => go(d);
    return item;
  }));
}

/** A diagnostic of the editor, as the list shows it. */
export interface ShownProblem { severity: 'error' | 'warning' | 'info' | 'hint'; line: number; column: number; message: string; source: string; go: () => void }

const SYMBOLS = { error: '\u25CF', warning: '\u25B2', info: '\u25C6', hint: '\u25CB' };   // by shape as well as by colour

/** Sets up the list of the problems, which can be folded away to give the editor the room; returns what fills it, in the order given. */
export function problemList(): (found: ShownProblem[]) => void {
  const list = byId('problems-list'), count = byId('problems-count'), title = byId('problems-title');
  const toggle = () => title.setAttribute('aria-expanded', String(!byId('problems').classList.toggle('closed')));
  title.onclick = toggle;
  title.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { toggle(); event.preventDefault(); } };
  let shown: string | undefined;
  let current: ShownProblem[] = [];
  return found => {
    current = found;
    // the lines and columns are part of what is shown, and move with an edit before them even if the messages do not
    const key = JSON.stringify(found.map(f => [f.line, f.column, f.severity, f.message, f.source]));
    if (key === shown) return;
    shown = key;
    const counts = (['error', 'warning', 'info', 'hint'] as const).map(s => [s, found.filter(f => f.severity === s).length] as const).filter(([, n]) => n > 0);
    count.textContent = counts.length ? counts.map(([s, n]) => `${n} ${s}${n > 1 && s !== 'info' ? 's' : ''}`).join(', ') : 'none';
    if (!found.length) { list.innerHTML = '<li class="none">No problems.</li>'; return; }
    list.replaceChildren(...found.map((problem, index) => {
      const item = document.createElement('li');
      item.className = problem.severity;
      item.tabIndex = 0;
      item.innerHTML = '<span class="severity"></span><span class="position"></span><span class="message"></span><span class="source"></span>';
      item.querySelector('.severity')!.textContent = SYMBOLS[problem.severity];
      item.querySelector('.position')!.textContent = `${problem.line}:${problem.column}`;
      item.querySelector('.message')!.textContent = problem.message;
      item.querySelector('.message')!.setAttribute('title', problem.message);
      item.querySelector('.source')!.textContent = problem.source;
      // the offsets may have moved since the item was made, with what is shown unchanged: what is current is asked
      const go = () => current[index].go();
      item.onclick = go;
      item.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { go(); event.preventDefault(); } };
      return item;
    }));
  };
}

/**
 * The chooser of themes: a light and a dark column; hovering shows a theme in the editor, a click keeps it, the arrow keys
 * move. Where the column is not shown, a list in the header does the same. `show` puts a theme into the editor.
 */
export function themeChooser<T extends Theme>(themes: Themes<T>, initial: T, show: (theme: T) => void) {
  const pane = byId('themes'), active = byId('theme-active'), preview = byId('theme-preview'), list = byId<HTMLSelectElement>('theme-select');
  const entries = new Map<T, HTMLElement>();
  let selected = initial;
  let shown = initial;
  /** Shows a theme, unless it is the one that is shown: applying a theme again would still colour the text anew. */
  const display = (t: T) => { if (t !== shown) show(shown = t); };

  /** The name of the theme that is only looked at, in the header, where the full name is also the tooltip as it may be cut off. */
  function showPreview(name: string) {
    preview.textContent = name;
    preview.parentElement!.title = name ? `preview: ${name}` : '';
  }
  const lookAt = (t: T) => { display(t); showPreview(t === selected ? '' : t.name); };
  const revert = () => { display(selected); showPreview(''); };   // what was only looked at is not kept

  function mark() {
    for (const [t, element] of entries) {
      element.classList.toggle('selected', t === selected);
      element.setAttribute('aria-selected', String(t === selected));
      element.tabIndex = t === selected ? 0 : -1;
    }
    active.textContent = selected.name;
    active.parentElement!.title = `active: ${selected.name}`;
    showPreview('');
    list.value = selected.name;
  }

  function choose(t: T) { selected = t; display(t); mark(); remember(themes.key, t.name); }

  for (const light of [true, false]) {
    const column = document.createElement('div');
    column.className = 'column';
    column.innerHTML = `<h3>${light ? 'Light' : 'Dark'}</h3>`;
    const group = themes.all.filter(t => t.light === light);
    group.forEach((t, index) => {
      const element = document.createElement('div');
      element.className = 'theme';
      element.role = 'option';
      element.textContent = t.name;
      element.onmouseenter = () => lookAt(t);
      element.onclick = () => choose(t);
      element.onkeydown = event => {
        const other = themes.all.filter(o => o.light !== light);
        const target = event.key === 'ArrowDown' ? group[index + 1] : event.key === 'ArrowUp' ? group[index - 1]
          : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? other[Math.min(index, other.length - 1)] : undefined;
        if (event.key === 'Enter' || event.key === ' ') choose(t);
        else if (target) { entries.get(target)!.focus(); lookAt(target); }
        else return;
        event.preventDefault();
      };
      column.append(element);
      entries.set(t, element);
    });
    pane.append(column);
    const options = document.createElement('optgroup');
    options.label = light ? 'Light' : 'Dark';
    for (const t of group) options.append(new Option(t.name));
    list.append(options);
  }
  list.onchange = () => choose(themes.all.find(t => t.name === list.value)!);
  pane.onmouseleave = revert;
  pane.addEventListener('focusout', (event: FocusEvent) => { if (!pane.contains(event.relatedTarget as Node | null)) revert(); });
  mark();

  return {
    dark: () => !selected.light,
    /** Takes a theme of the kind, unless the selected one is of it; as it is not chosen here, it is not remembered. */
    setDark(dark: boolean) {
      if (selected.light !== dark) return;
      selected = themeFor(themes, dark);
      display(selected);
      mark();
    },
  };
}
