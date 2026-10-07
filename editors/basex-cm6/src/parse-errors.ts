/**
 * The syntax errors of languages that are parsed by Lezer (XML, JSON, ...) as diagnostics: every error node of the syntax tree is one.
 * It is no linter for XQuery, which reports its own errors (REx parser, with the codes of BaseX): its tree has no error nodes.
 */
import { syntaxTree } from '@codemirror/language';
import { linter, type Diagnostic } from '@codemirror/lint';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';

/** The name of the nearest named ancestor that is no error: "while parsing X" in the message of a diagnostic. */
function nearestNamedAncestor(node: SyntaxNode | null): string {
  while (node && (node.type.isAnonymous || node.type.isError)) node = node.parent;
  return node?.type.name ?? 'top-level';
}

/** The error nodes of the syntax tree of the document, as diagnostics. */
export function parseErrors(state: EditorState): Diagnostic[] {
  if (/^\s*$/.test(state.doc.toString())) return [];   // no syntax checking on an empty (or whitespace-only) document
  const diagnostics: Diagnostic[] = [], end = state.doc.length;
  syntaxTree(state).iterate({
    enter(node) {
      if (!node.type.isError) return;
      const context = nearestNamedAncestor(node.node.parent);
      const bad = state.doc.sliceString(node.from, node.to).trim();
      const message = node.from === end && node.from === node.to ? `Unexpected end-of-input while parsing ${context}`
        : bad ? `Unexpected “${bad}” while parsing ${context}` : `Syntax error while parsing ${context}`;
      diagnostics.push({ from: node.from, to: node.to, severity: 'error', source: 'parser', message });
    },
  });
  return diagnostics;
}

export const parseErrorLinter = linter(view => parseErrors(view.state));
