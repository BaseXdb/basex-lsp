/**
 * The content of a tooltip, or of the information beside a proposal: a signature, in which one parameter may be marked as the
 * active one, and a link to the documentation. Line breaks in the signature stay, and it is styled inline, so that the package
 * needs no stylesheet.
 */
export function signatureDom(signature: string, documentation?: string, active?: [number, number]): HTMLElement {
  const dom = document.createElement('div');
  dom.className = 'cm-xquery-signature';
  dom.style.padding = '2px 6px';
  const pre = document.createElement('pre');
  pre.style.cssText = 'margin: 0; white-space: pre-wrap; font-family: monospace';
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
  return dom;
}
