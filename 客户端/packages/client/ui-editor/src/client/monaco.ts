import * as monaco from 'monaco-editor/esm/vs/editor/edcore.main.js'
import * as python from 'monaco-editor/esm/vs/basic-languages/python/python.js'
import * as typescript from 'monaco-editor/esm/vs/basic-languages/typescript/typescript.js'
import * as javascript from 'monaco-editor/esm/vs/basic-languages/javascript/javascript.js'
import * as css from 'monaco-editor/esm/vs/basic-languages/css/css.js'
import * as html from 'monaco-editor/esm/vs/basic-languages/html/html.js'
import * as markdown from 'monaco-editor/esm/vs/basic-languages/markdown/markdown.js'
import * as shell from 'monaco-editor/esm/vs/basic-languages/shell/shell.js'
import * as yaml from 'monaco-editor/esm/vs/basic-languages/yaml/yaml.js'
import * as xml from 'monaco-editor/esm/vs/basic-languages/xml/xml.js'
import * as go from 'monaco-editor/esm/vs/basic-languages/go/go.js'
import * as rust from 'monaco-editor/esm/vs/basic-languages/rust/rust.js'
import * as java from 'monaco-editor/esm/vs/basic-languages/java/java.js'
import * as sql from 'monaco-editor/esm/vs/basic-languages/sql/sql.js'

interface Grammar {
  readonly conf: monaco.languages.LanguageConfiguration
  readonly language: monaco.languages.IMonarchLanguage
}

const json: Grammar = {
  conf: {
    brackets: [['{', '}'], ['[', ']']],
    autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '"', close: '"', notIn: ['string'] }],
  },
  language: {
    tokenizer: {
      root: [
        [/"(?:[^"\\]|\\.)*"(?=\s*:)/, 'string.key'],
        [/"(?:[^"\\]|\\.)*"/, 'string'],
        [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
        [/\b(?:true|false|null)\b/, 'keyword'],
        [/\/\/.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/[{}[\]]/, '@brackets'],
      ],
      comment: [[/[^*/]+/, 'comment'], [/\*\//, 'comment', '@pop'], [/[*/]/, 'comment']],
    },
  },
}

const GRAMMARS: ReadonlyArray<readonly [monaco.languages.ILanguageExtensionPoint, Grammar]> = [
  [{ id: 'python', extensions: ['.py', '.pyw'], firstLine: '^#!.*\\bpython[0-9.]*\\b' }, python],
  [{ id: 'typescript', extensions: ['.ts', '.tsx', '.mts', '.cts'] }, typescript],
  [{ id: 'javascript', extensions: ['.js', '.jsx', '.mjs', '.cjs'], filenames: ['jakefile'], firstLine: '^#!.*\\bnode\\b' }, javascript],
  [{ id: 'json', extensions: ['.json', '.jsonc'] }, json],
  [{ id: 'css', extensions: ['.css'] }, css],
  [{ id: 'html', extensions: ['.html', '.htm'] }, html],
  [{ id: 'markdown', extensions: ['.md', '.markdown'] }, markdown],
  [{
    id: 'shell', extensions: ['.sh', '.bash', '.zsh', '.ksh'],
    filenames: [
      '.bashrc', '.bash_aliases', '.bash_profile', '.bash_login', '.bash_logout', '.profile',
      '.zshrc', '.zshenv', '.zprofile', '.zlogin', '.zlogout', '.envrc', 'APKBUILD', 'PKGBUILD',
    ],
    firstLine: '^#!.*\\b(?:bash|dash|ash|sh|zsh|ksh)\\b',
  }, shell],
  [{ id: 'yaml', extensions: ['.yml', '.yaml'] }, yaml],
  [{ id: 'xml', extensions: ['.xml', '.svg'] }, xml],
  [{ id: 'go', extensions: ['.go'] }, go],
  [{ id: 'rust', extensions: ['.rs'] }, rust],
  [{ id: 'java', extensions: ['.java'] }, java],
  [{ id: 'sql', extensions: ['.sql'] }, sql],
]

for (const [association, grammar] of GRAMMARS) {
  monaco.languages.register(association)
  monaco.languages.setLanguageConfiguration(association.id, grammar.conf)
  monaco.languages.setMonarchTokensProvider(association.id, grammar.language)
}

const scope = globalThis as { MonacoEnvironment?: unknown }
scope.MonacoEnvironment ??= { getWorker: () => { throw new Error('ui-editor: Monaco runs without workers') } }

/** Monaco's editor API with the workspace grammars registered. */
const api: typeof import('monaco-editor') = monaco
export { api as monaco }
