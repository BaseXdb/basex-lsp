/**
 * The content of a tooltip, or of the information beside a proposal: a signature, in which one parameter may be marked as the
 * active one, and a link to the documentation, or for a function of the document the line of its definition, which is a link
 * when it can be followed (`select`). Line breaks in the signature stay, and it is styled inline, so that the package
 * needs no stylesheet.
 */
export function signatureDom(signature: string, documentation?: string, active?: [number, number], definition?: { line: number; module?: string; select?: () => void }): HTMLElement {
  const dom = document.createElement('div');
  dom.className = 'cm-xquery-signature';
  dom.style.padding = '2px 6px';
  const pre = document.createElement('pre');
  pre.style.cssText = 'margin: 0; padding: 0; border: 0; border-radius: 0; background: none; color: inherit; font-size: inherit; white-space: pre-wrap; font-family: monospace';   // a page may style `pre` as a box
  if (active) {
    const mark = document.createElement('strong');
    mark.textContent = signature.slice(active[0], active[1]);
    pre.append(signature.slice(0, active[0]), mark, signature.slice(active[1]));
  } else pre.textContent = signature;
  dom.append(pre);
  if (documentation) {
    const link = document.createElement('a');
    link.href = documentation;
    link.textContent = 'Documentation';
    link.target = '_blank';
    link.rel = 'noopener';
    link.style.cssText = 'display: block; margin-top: 4px';
    dom.append(link);
  }
  if (definition) {
    const note = document.createElement('div');
    note.style.marginTop = '4px';
    if (definition.select) {
      const link = document.createElement('a');
      link.href = '#';
      link.textContent = 'Definition';
      link.style.cursor = 'pointer';
      link.addEventListener('mousedown', event => event.preventDefault());   // the editor keeps its focus and selection until the click
      link.addEventListener('click', event => { event.preventDefault(); definition.select!(); });
      note.append(link, definition.module ? ` (${definition.module}, line ${definition.line})` : ` (line ${definition.line})`);
    } else note.textContent = definition.module ? `Definition: ${definition.module}, line ${definition.line}` : `Definition: line ${definition.line}`;
    dom.append(note);
  }
  return dom;
}
