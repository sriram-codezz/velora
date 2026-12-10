import type * as Monaco from 'monaco-editor';

interface SnippetItem {
  label: string;
  insertText: string;
  detail: string;
  kind?: 'Snippet' | 'Keyword' | 'Function' | 'Type';
}

const COMMON_SNIPPETS: Record<string, SnippetItem[]> = {
  c: [
    { label: '#include <stdio.h>', insertText: '#include <stdio.h>', detail: 'Standard I/O header', kind: 'Keyword' },
    { label: '#include <stdlib.h>', insertText: '#include <stdlib.h>', detail: 'Standard library header', kind: 'Keyword' },
    { label: '#include <string.h>', insertText: '#include <string.h>', detail: 'String utilities header', kind: 'Keyword' },
    { label: '#include <math.h>', insertText: '#include <math.h>', detail: 'Math library header', kind: 'Keyword' },
    { label: 'main', insertText: 'int main(void) {\n\t${1:// code}\n\treturn 0;\n}', detail: 'C main entry point', kind: 'Snippet' },
    { label: 'printf', insertText: 'printf("${1:%s}\\n", ${2:value});', detail: 'Formatted output', kind: 'Function' },
    { label: 'scanf', insertText: 'scanf("${1:%d}", &${2:var});', detail: 'Formatted input', kind: 'Function' },
    { label: 'for', insertText: 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t${3}\n}', detail: 'For loop', kind: 'Snippet' },
    { label: 'while', insertText: 'while (${1:condition}) {\n\t${2}\n}', detail: 'While loop', kind: 'Snippet' },
    { label: 'struct', insertText: 'typedef struct {\n\t${1:int id;}\n} ${2:Node};', detail: 'Typedef struct', kind: 'Snippet' },
    { label: 'malloc', insertText: '(${1:int} *)malloc(${2:n} * sizeof(${1:int}))', detail: 'Dynamic allocation', kind: 'Function' },
  ],
  cpp: [
    { label: '#include <bits/stdc++.h>', insertText: '#include <bits/stdc++.h>\nusing namespace std;', detail: 'Competitive C++ header', kind: 'Snippet' },
    { label: '#include <iostream>', insertText: '#include <iostream>', detail: 'Stream I/O header', kind: 'Keyword' },
    { label: '#include <vector>', insertText: '#include <vector>', detail: 'Dynamic array container', kind: 'Keyword' },
    { label: '#include <algorithm>', insertText: '#include <algorithm>', detail: 'STL algorithms', kind: 'Keyword' },
    { label: 'main', insertText: 'int main() {\n\tios::sync_with_stdio(false);\n\tcin.tie(nullptr);\n\t${1}\n\treturn 0;\n}', detail: 'Fast C++ main', kind: 'Snippet' },
    { label: 'cout', insertText: 'cout << ${1:value} << "\\n";', detail: 'Print to stdout', kind: 'Function' },
    { label: 'cin', insertText: 'cin >> ${1:var};', detail: 'Read from stdin', kind: 'Function' },
    { label: 'vector', insertText: 'vector<${1:int}> ${2:arr}(${3:n});', detail: 'STL vector', kind: 'Type' },
    { label: 'forr', insertText: 'for (const auto& ${1:item} : ${2:container}) {\n\t${3}\n}', detail: 'Range-based for loop', kind: 'Snippet' },
    { label: 'fori', insertText: 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ++${1:i}) {\n\t${3}\n}', detail: 'Indexed for loop', kind: 'Snippet' },
    { label: 'sort', insertText: 'sort(${1:arr}.begin(), ${1:arr}.end());', detail: 'Sort container ascending', kind: 'Function' },
  ],
  python: [
    { label: 'def', insertText: 'def ${1:func_name}(${2:args}) -> ${3:None}:\n\t${4:pass}', detail: 'Function definition', kind: 'Snippet' },
    { label: 'class', insertText: 'class ${1:ClassName}:\n\tdef __init__(self, ${2:value}) -> None:\n\t\tself.${2:value} = ${2:value}', detail: 'Class definition', kind: 'Snippet' },
    { label: 'ifmain', insertText: 'if __name__ == "__main__":\n\t${1:main()}', detail: 'Main guard', kind: 'Snippet' },
    { label: 'for', insertText: 'for ${1:item} in ${2:iterable}:\n\t${3:pass}', detail: 'For-in loop', kind: 'Snippet' },
    { label: 'forrange', insertText: 'for ${1:i} in range(${2:n}):\n\t${3:pass}', detail: 'Range loop', kind: 'Snippet' },
    { label: 'listcomp', insertText: '[${1:expr} for ${2:x} in ${3:items} if ${4:cond}]', detail: 'List comprehension', kind: 'Snippet' },
    { label: 'withopen', insertText: 'with open("${1:file.txt}", "${2:r}", encoding="utf-8") as ${3:f}:\n\t${4:data = f.read()}', detail: 'Context file open', kind: 'Snippet' },
    { label: 'try', insertText: 'try:\n\t${1:pass}\nexcept ${2:Exception} as e:\n\tprint(f"Error: {e}")', detail: 'Try/Except block', kind: 'Snippet' },
    { label: 'print', insertText: 'print(f"${1:value}")', detail: 'Formatted f-string print', kind: 'Function' },
    { label: 'enumerate', insertText: 'enumerate(${1:iterable})', detail: 'Index-value iterator', kind: 'Function' },
  ],
  javascript: [
    { label: 'clg', insertText: 'console.log(${1:value});', detail: 'Console log', kind: 'Function' },
    { label: 'fn', insertText: 'function ${1:name}(${2:params}) {\n\t${3}\n}', detail: 'Function declaration', kind: 'Snippet' },
    { label: 'afn', insertText: 'const ${1:name} = (${2:params}) => {\n\t${3}\n};', detail: 'Arrow function', kind: 'Snippet' },
    { label: 'asyncfn', insertText: 'async function ${1:fetchData}(${2:url}) {\n\tconst res = await fetch(${2:url});\n\treturn res.json();\n}', detail: 'Async fetch function', kind: 'Snippet' },
    { label: 'forof', insertText: 'for (const ${1:item} of ${2:items}) {\n\t${3}\n}', detail: 'For-of loop', kind: 'Snippet' },
    { label: 'trycatch', insertText: 'try {\n\t${1}\n} catch (err) {\n\tconsole.error(err);\n}', detail: 'Try/Catch block', kind: 'Snippet' },
    { label: 'qs', insertText: "document.querySelector('${1:.selector}')", detail: 'DOM querySelector', kind: 'Function' },
    { label: 'ael', insertText: "${1:el}.addEventListener('${2:click}', (${3:e}) => {\n\t${4}\n});", detail: 'Add event listener', kind: 'Function' },
  ],
  typescript: [
    { label: 'interface', insertText: 'interface ${1:Name} {\n\t${2:id}: ${3:string};\n}', detail: 'TypeScript interface', kind: 'Snippet' },
    { label: 'type', insertText: 'type ${1:Name} = {\n\t${2:key}: ${3:unknown};\n};', detail: 'Type alias', kind: 'Snippet' },
    { label: 'fn', insertText: 'function ${1:name}(${2:arg}: ${3:string}): ${4:void} {\n\t${5}\n}', detail: 'Typed function', kind: 'Snippet' },
    { label: 'clg', insertText: 'console.log(${1:value});', detail: 'Console log', kind: 'Function' },
  ],
  html: [
    { label: 'html5', insertText: '<!DOCTYPE html>\n<html lang="en">\n<head>\n\t<meta charset="UTF-8" />\n\t<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n\t<title>${1:Document}</title>\n</head>\n<body>\n\t${2}\n</body>\n</html>', detail: 'HTML5 boilerplate', kind: 'Snippet' },
    { label: 'div', insertText: '<div class="${1:container}">\n\t${2}\n</div>', detail: 'Div element with class', kind: 'Snippet' },
    { label: 'btn', insertText: '<button type="${1:button}" class="${2:btn}">${3:Click me}</button>', detail: 'Button element', kind: 'Snippet' },
    { label: 'linkcss', insertText: '<link rel="stylesheet" href="${1:style.css}" />', detail: 'Stylesheet link', kind: 'Snippet' },
    { label: 'script', insertText: '<script src="${1:app.js}" defer></script>', detail: 'Script tag', kind: 'Snippet' },
    { label: 'flex', insertText: '<div style="display: flex; gap: 12px; align-items: center;">\n\t${1}\n</div>', detail: 'Flex row container', kind: 'Snippet' },
  ],
  css: [
    { label: 'flex-center', insertText: 'display: flex;\nalign-items: center;\njustify-content: center;', detail: 'Center with Flexbox', kind: 'Snippet' },
    { label: 'grid-auto', insertText: 'display: grid;\ngrid-template-columns: repeat(auto-fit, minmax(${1:240px}, 1fr));\ngap: ${2:16px};', detail: 'Responsive CSS Grid', kind: 'Snippet' },
    { label: 'glass', insertText: 'background: rgba(255, 255, 255, 0.72);\nbackdrop-filter: blur(14px);\nborder: 1px solid rgba(255, 255, 255, 0.3);', detail: 'Frosted glass surface', kind: 'Snippet' },
    { label: 'media', insertText: '@media (max-width: ${1:768px}) {\n\t${2}\n}', detail: 'Responsive media query', kind: 'Snippet' },
  ],
  java: [
    { label: 'main', insertText: 'public static void main(String[] args) {\n\t${1}\n}', detail: 'Java main method', kind: 'Snippet' },
    { label: 'sout', insertText: 'System.out.println(${1:message});', detail: 'Print line', kind: 'Function' },
    { label: 'scanner', insertText: 'Scanner sc = new Scanner(System.in);', detail: 'Stdin Scanner', kind: 'Snippet' },
    { label: 'fori', insertText: 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t${3}\n}', detail: 'For loop', kind: 'Snippet' },
  ],
  sql: [
    { label: 'select', insertText: 'SELECT ${1:*}\nFROM ${2:table_name}\nWHERE ${3:condition}\nORDER BY ${4:id} DESC;', detail: 'SELECT query', kind: 'Snippet' },
    { label: 'create', insertText: 'CREATE TABLE ${1:table_name} (\n\tid INTEGER PRIMARY KEY,\n\t${2:name} TEXT NOT NULL\n);', detail: 'CREATE TABLE statement', kind: 'Snippet' },
    { label: 'insert', insertText: 'INSERT INTO ${1:table_name} (${2:col1, col2})\nVALUES (${3:val1, val2});', detail: 'INSERT statement', kind: 'Snippet' },
    { label: 'join', insertText: 'SELECT ${1:a.*, b.*}\nFROM ${2:table_a} a\nINNER JOIN ${3:table_b} b ON a.${4:id} = b.${5:a_id};', detail: 'INNER JOIN query', kind: 'Snippet' },
  ],
  go: [
    { label: 'main', insertText: 'package main\n\nimport "fmt"\n\nfunc main() {\n\t${1:fmt.Println("Hello")}\n}', detail: 'Go main package', kind: 'Snippet' },
    { label: 'func', insertText: 'func ${1:name}(${2:args}) ${3:error} {\n\t${4}\n}', detail: 'Go function', kind: 'Snippet' },
    { label: 'iferr', insertText: 'if err != nil {\n\treturn ${1:err}\n}', detail: 'Idiomatic error check', kind: 'Snippet' },
  ],
  rust: [
    { label: 'main', insertText: 'fn main() {\n\t${1:println!("Hello, Rust!");}\n}', detail: 'Rust main function', kind: 'Snippet' },
    { label: 'fn', insertText: 'fn ${1:name}(${2:arg}: ${3:i32}) -> ${4:i32} {\n\t${5}\n}', detail: 'Rust function', kind: 'Snippet' },
    { label: 'struct', insertText: '#[derive(Debug, Clone)]\nstruct ${1:Name} {\n\t${2:field}: ${3:String},\n}', detail: 'Rust struct', kind: 'Snippet' },
    { label: 'match', insertText: 'match ${1:expr} {\n\t${2:pattern} => ${3:value},\n\t_ => ${4:()},\n}', detail: 'Pattern match', kind: 'Snippet' },
  ],
  shell: [
    { label: 'for', insertText: 'for ${1:item} in ${2:"$@"}; do\n\techo "${${1:item}}"\ndone', detail: 'Bash for loop', kind: 'Snippet' },
    { label: 'if', insertText: 'if [[ ${1:-f "$file"} ]]; then\n\t${2}\nfi', detail: 'Bash conditional', kind: 'Snippet' },
  ],
  php: [
    { label: 'php', insertText: '<?php\n${1}\n', detail: 'PHP opening tag', kind: 'Snippet' },
    { label: 'foreach', insertText: 'foreach ($${1:items} as $${2:item}) {\n\t${3}\n}', detail: 'Foreach loop', kind: 'Snippet' },
  ],
  ruby: [
    { label: 'def', insertText: 'def ${1:method_name}(${2:arg})\n\t${3}\nend', detail: 'Method definition', kind: 'Snippet' },
    { label: 'each', insertText: '${1:items}.each do |${2:item}|\n\t${3}\nend', detail: 'Each block', kind: 'Snippet' },
  ],
};

const LANGUAGE_KEYWORDS: Record<string, string[]> = {
  c: ['auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extern', 'float', 'for', 'goto', 'if', 'inline', 'int', 'long', 'register', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union', 'unsigned', 'void', 'volatile', 'while', 'printf', 'scanf', 'malloc', 'calloc', 'free', 'strlen', 'strcmp', 'strcpy', 'memcpy'],
  cpp: ['alignas', 'auto', 'bool', 'break', 'case', 'catch', 'char', 'class', 'const', 'constexpr', 'continue', 'default', 'delete', 'do', 'double', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float', 'for', 'friend', 'if', 'inline', 'int', 'long', 'namespace', 'new', 'noexcept', 'nullptr', 'operator', 'override', 'private', 'protected', 'public', 'return', 'short', 'signed', 'sizeof', 'static', 'struct', 'switch', 'template', 'this', 'throw', 'true', 'try', 'typedef', 'typename', 'using', 'virtual', 'void', 'while', 'std', 'vector', 'string', 'map', 'unordered_map', 'set', 'pair', 'cout', 'cin', 'endl', 'sort', 'push_back', 'emplace_back'],
  python: ['False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield', 'print', 'len', 'range', 'enumerate', 'zip', 'map', 'filter', 'sorted', 'list', 'dict', 'set', 'tuple', 'str', 'int', 'float', 'bool', 'isinstance', 'input'],
  java: ['abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'final', 'finally', 'float', 'for', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short', 'static', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws', 'transient', 'try', 'void', 'volatile', 'while', 'String', 'System', 'Scanner', 'ArrayList', 'HashMap', 'List', 'Map'],
  sql: ['SELECT', 'FROM', 'WHERE', 'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'CREATE TABLE', 'ALTER TABLE', 'DROP TABLE', 'JOIN', 'INNER JOIN', 'LEFT JOIN', 'GROUP BY', 'HAVING', 'ORDER BY', 'LIMIT', 'DISTINCT', 'AS', 'AND', 'OR', 'NOT', 'NULL', 'PRIMARY KEY', 'FOREIGN KEY', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX'],
  go: ['break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough', 'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range', 'return', 'select', 'struct', 'switch', 'type', 'var', 'fmt', 'println', 'printf', 'len', 'append', 'make'],
  rust: ['as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while', 'println!', 'vec!', 'Option', 'Result', 'Some', 'None', 'Ok', 'Err', 'String', 'Vec'],
};

interface InlineRule {
  languages: string[];
  match: RegExp;
  predict: (match: RegExpMatchArray, indent: string) => string;
}

const INLINE_PREDICTION_RULES: InlineRule[] = [
  {
    languages: ['c', 'cpp'],
    match: /^#inc(?:lude)?\s*$/,
    predict: () => 'lude <stdio.h>',
  },
  {
    languages: ['c'],
    match: /^int\s+main\s*\(?$/,
    predict: () => 'int main(void) {\n    \n    return 0;\n}'.slice('int main'.length),
  },
  {
    languages: ['cpp'],
    match: /^int\s+main\s*\(?$/,
    predict: () => '() {\n    \n    return 0;\n}',
  },
  {
    languages: ['c', 'cpp', 'java', 'javascript', 'typescript'],
    match: /^(\s*)for\s*\(\s*$/,
    predict: (_m, indent) => `int i = 0; i < n; i++) {\n${indent}    \n${indent}}`,
  },
  {
    languages: ['python'],
    match: /^(\s*)def\s+([a-zA-Z_]\w*)\s*$/,
    predict: (_m, indent) => `(self):\n${indent}    pass`,
  },
  {
    languages: ['python'],
    match: /^(\s*)if\s+__name__\s*$/,
    predict: (_m, indent) => `== "__main__":\n${indent}    main()`,
  },
  {
    languages: ['python'],
    match: /^(\s*)for\s+([a-zA-Z_]\w*)\s+in\s*$/,
    predict: (_m, indent) => `range(n):\n${indent}    `,
  },
  {
    languages: ['python'],
    match: /^(\s*)try:\s*$/,
    predict: (_m, indent) => `\n${indent}    \n${indent}except Exception as err:\n${indent}    print(err)`,
  },
  {
    languages: ['javascript', 'typescript'],
    match: /^(\s*)console\.l$/,
    predict: () => 'og();',
  },
  {
    languages: ['javascript', 'typescript'],
    match: /^(\s*)async\s+function\s+([a-zA-Z_]\w*)\s*$/,
    predict: (_m, indent) => `() {\n${indent}    \n${indent}}`,
  },
  {
    languages: ['javascript', 'typescript'],
    match: /^(\s*)try\s*\{\s*$/,
    predict: (_m, indent) => `\n${indent}    \n${indent}} catch (error) {\n${indent}    console.error(error);\n${indent}}`,
  },
  {
    languages: ['java'],
    match: /^(\s*)System\.out\.p$/,
    predict: () => 'rintln();',
  },
  {
    languages: ['html'],
    match: /^<!DOC(?:TYPE)?$/i,
    predict: () => 'TYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <title>App</title>\n</head>\n<body>\n  \n</body>\n</html>'.slice('TYPE'.length),
  },
  {
    languages: ['sql'],
    match: /^SELECT\s+\*\s+FROM\s+([a-zA-Z_]\w*)\s*$/i,
    predict: () => '\nWHERE 1 = 1\nORDER BY id DESC;',
  },
  {
    languages: ['rust'],
    match: /^(\s*)fn\s+main\s*$/,
    predict: (_m, indent) => `() {\n${indent}    println!("Hello, Rust!");\n${indent}}`,
  },
  {
    languages: ['go'],
    match: /^(\s*)if\s+err\s*!=\s*nil\s*$/,
    predict: (_m, indent) => `{\n${indent}    return err\n${indent}}`,
  },
];

const symbolCache = new Map<string, { version: number; symbols: string[] }>();

function getCachedDocumentSymbols(model: Monaco.editor.ITextModel): string[] {
  const key = model.uri.toString();
  const version = model.getVersionId();
  const cached = symbolCache.get(key);
  if (cached && cached.version === version) {
    return cached.symbols;
  }
  const seen = new Set<string>();
  const text = model.getValue();
  const rx = /\b([A-Za-z_][A-Za-z0-9_]{2,})\b/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null) {
    seen.add(m[1]);
    if (seen.size > 300) break;
  }
  const symbols = Array.from(seen);
  symbolCache.set(key, { version, symbols });
  if (symbolCache.size > 30) {
    const firstKey = symbolCache.keys().next().value;
    if (firstKey) symbolCache.delete(firstKey);
  }
  return symbols;
}

let providersRegistered = false;

export function registerSmartPrediction(
  monaco: typeof Monaco,
  isPredictionEnabled: () => boolean
) {
  if (providersRegistered) return;
  providersRegistered = true;

  const targetLangs = [
    'c', 'cpp', 'python', 'javascript', 'typescript', 'html', 'css',
    'java', 'sql', 'go', 'rust', 'shell', 'php', 'ruby', 'csharp',
    'kotlin', 'swift', 'dart', 'lua', 'r', 'perl', 'scala', 'yaml', 'xml',
  ];

  for (const lang of targetLangs) {
    monaco.languages.registerCompletionItemProvider(lang, {
      triggerCharacters: ['.', ':', '<', '#', ' ', '/'],
      provideCompletionItems(model, position) {
        const word = model.getWordUntilPosition(position);
        const range: Monaco.IRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };

        const suggestions: Monaco.languages.CompletionItem[] = [];
        const snippets = COMMON_SNIPPETS[lang] ?? [];
        for (const s of snippets) {
          suggestions.push({
            label: s.label,
            kind:
              s.kind === 'Function'
                ? monaco.languages.CompletionItemKind.Function
                : s.kind === 'Keyword'
                ? monaco.languages.CompletionItemKind.Keyword
                : s.kind === 'Type'
                ? monaco.languages.CompletionItemKind.Struct
                : monaco.languages.CompletionItemKind.Snippet,
            insertText: s.insertText,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: `Smart Prediction • ${s.detail}`,
            range,
            sortText: `0_${s.label}`,
          });
        }

        const keywords = LANGUAGE_KEYWORDS[lang] ?? [];
        for (const kw of keywords) {
          suggestions.push({
            label: kw,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw,
            detail: `${lang.toUpperCase()} keyword`,
            range,
            sortText: `1_${kw}`,
          });
        }

        const docSymbols = getCachedDocumentSymbols(model);
        for (const sym of docSymbols) {
          if (sym !== word.word) {
            suggestions.push({
              label: sym,
              kind: monaco.languages.CompletionItemKind.Variable,
              insertText: sym,
              detail: 'In-file symbol',
              range,
              sortText: `2_${sym}`,
            });
          }
        }

        return { suggestions };
      },
    });
  }

  monaco.languages.registerInlineCompletionsProvider('*', {
    provideInlineCompletions(model, position) {
      if (!isPredictionEnabled()) return { items: [] };

      const lang = model.getLanguageId();
      const lineContent = model.getLineContent(position.lineNumber);
      const beforeCursor = lineContent.slice(0, position.column - 1);
      const afterCursor = lineContent.slice(position.column - 1);

      if (afterCursor.trim().length > 0) {
        return { items: [] };
      }

      const indentMatch = beforeCursor.match(/^(\s*)/);
      const indent = indentMatch ? indentMatch[1] : '';

      // 1. Structural & idiom ghost prediction
      for (const rule of INLINE_PREDICTION_RULES) {
        if (!rule.languages.includes(lang)) continue;
        const m = beforeCursor.match(rule.match);
        if (m) {
          const insertText = rule.predict(m, indent);
          return {
            items: [
              {
                insertText,
                range: new monaco.Range(
                  position.lineNumber,
                  position.column,
                  position.lineNumber,
                  position.column
                ),
              },
            ],
          };
        }
      }

      // 2. Auto-close HTML tag inline prediction
      if (lang === 'html' || lang === 'xml') {
        const tagMatch = beforeCursor.match(/<([a-zA-Z][a-zA-Z0-9-]*)>$/);
        const voidTags = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'wbr']);
        if (tagMatch && !voidTags.has(tagMatch[1].toLowerCase())) {
          return {
            items: [
              {
                insertText: `</${tagMatch[1]}>`,
                range: new monaco.Range(
                  position.lineNumber,
                  position.column,
                  position.lineNumber,
                  position.column
                ),
              },
            ],
          };
        }
      }

      // 3. Prefix symbol prediction from current buffer
      const prefixMatch = beforeCursor.match(/([A-Za-z_][A-Za-z0-9_]{2,})$/);
      if (prefixMatch) {
        const prefix = prefixMatch[1];
        const symbols = getCachedDocumentSymbols(model);
        const candidate = symbols.find(
          (s) => s.startsWith(prefix) && s.length > prefix.length + 1
        );
        if (candidate) {
          return {
            items: [
              {
                insertText: candidate.slice(prefix.length),
                range: new monaco.Range(
                  position.lineNumber,
                  position.column,
                  position.lineNumber,
                  position.column
                ),
              },
            ],
          };
        }
      }

      return { items: [] };
    },
    freeInlineCompletions() {},
  });
}

export function validateSyntaxQuick(
  code: string,
  languageId: string
): Array<{ line: number; col: number; message: string; severity: 'error' | 'warning' }> {
  const issues: Array<{ line: number; col: number; message: string; severity: 'error' | 'warning' }> = [];

  if (languageId === 'json') {
    try {
      JSON.parse(code);
    } catch (e) {
      issues.push({
        line: 1,
        col: 1,
        message: e instanceof Error ? e.message : 'Invalid JSON',
        severity: 'error',
      });
    }
    return issues;
  }

  if (['html', 'markdown', 'svg', 'yaml'].includes(languageId)) {
    return issues;
  }

  const stack: Array<{ ch: string; line: number; col: number }> = [];
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
  const closing: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  const lines = code.split('\n');
  for (let l = 0; l < lines.length; l++) {
    const line = lines[l];
    inLineComment = false;
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      const next = line[c + 1];
      const prev = c > 0 ? line[c - 1] : '';

      if (inLineComment) break;
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          c++;
        }
        continue;
      }

      if (!inSingle && !inDouble && !inBacktick) {
        if ((ch === '/' && next === '/') || (languageId === 'python' && ch === '#')) {
          inLineComment = true;
          continue;
        }
        if (ch === '/' && next === '*') {
          inBlockComment = true;
          c++;
          continue;
        }
      }

      if (ch === "'" && !inDouble && !inBacktick && prev !== '\\') {
        inSingle = !inSingle;
        continue;
      }
      if (ch === '"' && !inSingle && !inBacktick && prev !== '\\') {
        inDouble = !inDouble;
        continue;
      }
      if (ch === '`' && !inSingle && !inDouble && prev !== '\\') {
        inBacktick = !inBacktick;
        continue;
      }

      if (inSingle || inDouble || inBacktick) continue;

      if (pairs[ch]) {
        stack.push({ ch, line: l + 1, col: c + 1 });
      } else if (closing[ch]) {
        const top = stack.pop();
        if (!top || top.ch !== closing[ch]) {
          issues.push({
            line: l + 1,
            col: c + 1,
            message: `Unmatched '${ch}'`,
            severity: 'error',
          });
        }
      }
    }
  }

  for (const unclosed of stack) {
    issues.push({
      line: unclosed.line,
      col: unclosed.col,
      message: `Unclosed '${unclosed.ch}'`,
      severity: 'error',
    });
  }

  return issues;
}
