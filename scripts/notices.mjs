// The notices of what the playgrounds contain of others, for the file that goes with them: their licenses require that
// copies of the code carry them, and the minified scripts do not.
import { readdirSync, readFileSync } from 'node:fs';

const read = file => readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();
const RULE = '-'.repeat(80);

/** What is in the bundles but is not said by a package of its own. */
const OTHERS = `Within monaco-editor:
- Codicons, the icons (in monaco.css), Copyright (c) Microsoft Corporation, under CC BY 4.0
  https://github.com/microsoft/vscode-codicons | https://creativecommons.org/licenses/by/4.0/
- DOMPurify, Copyright (c) Cure53 and other contributors, used here under the Apache License, Version 2.0 (below)
  https://github.com/cure53/DOMPurify

Originals of the themes taken from monaco-themes, each under the MIT License (its text is that of monaco-themes):
- Dracula, Copyright (c) 2016 Dracula Theme
- Night Owl, Copyright (c) 2018 Sarah Drasner
- Nord, Copyright (c) 2016-present Sven Greb
- Solarized, Copyright (c) 2011 Ethan Schoonover
- Tomorrow, Copyright (C) 2011 Chris Kempson`;

/** The package that an input of a bundle belongs to, as its folder; nothing for a file of this repository. */
function folderOf(input) {
  const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
  return match?.[1];
}

/** The text of the file, for the inputs of the bundles as esbuild lists them. */
export function notices(inputs) {
  const folders = [...new Set(inputs.map(folderOf).filter(Boolean))].sort();
  const packages = folders.map(folder => {
    const { name, version, license, homepage } = JSON.parse(read(`${folder}/package.json`));
    const files = readdirSync(folder).filter(f => /^(licen[sc]e|notice|thirdparty)/i.test(f)).sort();
    if (!files.length) throw new Error(`${name} has no license file: say its notice in scripts/notices.mjs`);
    return [`${name} ${version} (${license})${homepage ? `\n${homepage}` : ''}`, ...files.map(f => read(`${folder}/${f}`))].join('\n\n');
  });
  const apache = read('LICENSES').split(/^-{20,}$/m).map(s => s.trim()).find(s => s.startsWith('Apache License'));
  return [
    'The playgrounds of BaseX XQuery language support contain the work of others, under the licenses below.\nTheir own code is under the BSD 3-Clause License; the XQuery parser contains code fragments from REx (Gunther\nRademacher), under the Apache License, Version 2.0.',
    read('LICENSE'), OTHERS, ...packages, apache,
  ].join(`\n\n${RULE}\n\n`) + '\n';
}
