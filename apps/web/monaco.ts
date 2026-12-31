/**
 * The playground for the Monaco package of BaseX XQuery support, for XQuery only, as the package has no
 * support for XQuery nested in other languages.
 */
import * as monaco from 'monaco-editor';
import { registerXQuery } from '@basex/monaco-xquery';
import { samples } from './samples.ts';
import { defineThemes, nameOf, themes } from './monaco-themes.ts';
import { followSystem, frameable, initialTheme, problemList, showOutline, themeChooser, THEMES_HINT } from './ui.ts';

(self as { MonacoEnvironment?: unknown }).MonacoEnvironment = { getWorker: () => new Worker('editor.worker.js') };
followSystem();
const xquery = registerXQuery(monaco);

defineThemes();
const offered = { all: themes, light: 'Visual Studio', dark: 'Visual Studio Dark', key: 'basex-playground-monaco-theme' };
const selected = initialTheme(offered);
const editor = monaco.editor.create(document.getElementById('editor')!, {
  value: samples[0].text, language: 'xquery', theme: nameOf(selected), automaticLayout: true,
  'semanticHighlighting.enabled': true, bracketPairColorization: { enabled: false },   // the colours are those of the theme
  minimap: { enabled: false }, fontSize: 13, fontFamily: 'ui-monospace, "Cascadia Code", Menlo, Consolas, monospace',
  fixedOverflowWidgets: true,
});
const model = editor.getModel()!;

const status = document.getElementById('status')!;
const showProblems = problemList();
const severities = { [monaco.MarkerSeverity.Error]: 'error', [monaco.MarkerSeverity.Warning]: 'warning', [monaco.MarkerSeverity.Info]: 'info', [monaco.MarkerSeverity.Hint]: 'hint' } as const;

// the outline follows the text, the problems follow the markers, which Monaco tells of later; the status line counts both
let declarationCount = 0, markerCount = 0;
const showStatus = () => { status.textContent = `${declarationCount} declarations, ${markerCount} marks`; };
function showDeclarations() {
  const declarations = xquery.outline(model);
  declarationCount = declarations.length;
  showOutline(declarations, d => {
    const range = monaco.Range.fromPositions(model.getPositionAt(d.nameBegin), model.getPositionAt(d.nameEnd));
    editor.setSelection(range);
    editor.revealRangeInCenterIfOutsideViewport(range);
    editor.focus();
  });
  showStatus();
}
function showMarkers() {
  const markers = monaco.editor.getModelMarkers({ resource: model.uri })
    .sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);
  markerCount = markers.length;
  showProblems(markers.map(m => ({
    severity: severities[m.severity], line: m.startLineNumber, column: m.startColumn, message: m.message, source: typeof m.code === 'string' ? m.code : '',
    go: () => { editor.setSelection(m); editor.revealRangeInCenterIfOutsideViewport(m); editor.focus(); },
  })));
  showStatus();
}
monaco.editor.onDidChangeMarkers(uris => { if (uris.some(uri => uri.toString() === model.uri.toString())) showMarkers(); });
model.onDidChangeContent(showDeclarations);
showDeclarations();
showMarkers();

const select = document.getElementById('sample') as HTMLSelectElement;
select.replaceChildren(...samples.map(sample => new Option(sample.name)));
// as an edit, which can be undone
select.onchange = () => editor.executeEdits('sample', [{ range: model.getFullModelRange(), text: samples[select.selectedIndex].text }]);

document.getElementById('hint')!.textContent = `F12 or Ctrl-click: go to definition. Ctrl-Space: completion. F2: rename. Hover on a call, or type its arguments: signature. Problems: click to select. ${THEMES_HINT}`;
const chooserOfThemes = themeChooser(offered, selected, t => { monaco.editor.setTheme(nameOf(t)); xquery.recolor(); });

frameable(chooserOfThemes, () => {
  const { selectionStartLineNumber, selectionStartColumn, positionLineNumber, positionColumn } = editor.getSelection()!;
  const lf = monaco.editor.EndOfLinePreference.LF;
  const offset = (line: number, column: number) => model.getValueLengthInRange(new monaco.Range(1, 1, line, column), lf);
  return { text: model.getValue(lf), sample: select.selectedIndex, anchor: offset(selectionStartLineNumber, selectionStartColumn), head: offset(positionLineNumber, positionColumn) };
}, content => {
  select.selectedIndex = content.sample;
  model.setValue(content.text);
  editor.setSelection(monaco.Selection.fromPositions(model.getPositionAt(content.anchor), model.getPositionAt(content.head)));
  editor.revealPositionInCenterIfOutsideViewport(editor.getPosition()!);
  editor.focus();
});
