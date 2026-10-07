// The script that the DBA includes: it makes `window.CM6`, the interface of the editor of the DBA (see editor.ts).
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { fromTextArea } from './editor.ts';

(window as unknown as { CM6: unknown }).CM6 = { fromTextArea, EditorView, EditorState, EditorSelection };
