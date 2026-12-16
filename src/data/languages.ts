export type LanguageCategory = 'Web & Browser' | 'Systems' | 'Scripting' | 'JVM & Mobile' | 'Data & Markup';

export interface LanguageConfig {
  id: string;
  name: string;
  shortLabel: string;
  monacoId: string;
  cmLanguageId: string;
  extension: string;
  aliases: string[];
  category: LanguageCategory;
  color: string;
  previewInBrowser?: boolean;
  defaultFilename: string;
  defaultStdin: string;
  starterCode: string;
}

export const LANGUAGES: LanguageConfig[] = [
  {
    id: 'c',
    name: 'C',
    shortLabel: 'C',
    monacoId: 'c',
    cmLanguageId: 'c',
    extension: 'c',
    aliases: ['c', 'h'],
    category: 'Systems',
    color: '#2563eb',
    defaultFilename: 'main.c',
    defaultStdin: '5\n10 20 30 40 50',
    starterCode: `#include <stdio.h>

int main(void) {
    int n;
    printf("Enter how many numbers: ");
    if (scanf("%d", &n) != 1) {
        return 0;
    }

    long long sum = 0;
    printf("Enter %d numbers: ", n);
    for (int i = 0; i < n; i++) {
        int val;
        scanf("%d", &val);
        sum += val;
    }

    printf("Count: %d\\nSum: %lld\\nAverage: %.2f\\n", n, sum, (double)sum / n);
    return 0;
}
`,
  },
  {
    id: 'cpp',
    name: 'C++',
    shortLabel: 'C++',
    monacoId: 'cpp',
    cmLanguageId: 'cpp',
    extension: 'cpp',
    aliases: ['cpp', 'cc', 'cxx', 'hpp'],
    category: 'Systems',
    color: '#4f46e5',
    defaultFilename: 'main.cpp',
    defaultStdin: 'Velora\n4',
    starterCode: `#include <iostream>
#include <vector>
#include <string>
using namespace std;

int main() {
    string name;
    int count = 0;
    if (!getline(cin, name) || name.empty()) name = "Developer";
    cin >> count;

    cout << "Welcome to " << name << "!\\n";
    vector<int> fib = {0, 1};
    for (int i = 2; i < count + 2; ++i) {
        fib.push_back(fib[i - 1] + fib[i - 2]);
    }
    cout << "Fibonacci sequence: ";
    for (int x : fib) cout << x << " ";
    cout << "\\n";
    return 0;
}
`,
  },
  {
    id: 'python',
    name: 'Python',
    shortLabel: 'PY',
    monacoId: 'python',
    cmLanguageId: 'python',
    extension: 'py',
    aliases: ['py', 'python3'],
    category: 'Scripting',
    color: '#0ea5e9',
    defaultFilename: 'main.py',
    defaultStdin: 'Ada Lovelace\n3',
    starterCode: `def greet(name: str, times: int) -> None:
    for i in range(1, times + 1):
        print(f"[{i}] Hello, {name}! Ready to code.")

if __name__ == "__main__":
    name = input("Enter your name: ").strip() or "World"
    times = int(input("Repeat count: ").strip() or "3")
    greet(name, times)
`,
  },
  {
    id: 'javascript',
    name: 'JavaScript',
    shortLabel: 'JS',
    monacoId: 'javascript',
    cmLanguageId: 'javascript',
    extension: 'js',
    aliases: ['js', 'mjs', 'cjs'],
    category: 'Web & Browser',
    color: '#eab308',
    defaultFilename: 'app.js',
    defaultStdin: '12 8 25 19',
    starterCode: `const nums = [4, 8, 15, 16, 23, 42];

const sum = nums.reduce((acc, n) => acc + n, 0);
const max = Math.max(...nums);

console.log('Input numbers:', nums.join(', '));
console.log('Sum:', sum, '| Max:', max);
`,
  },
  {
    id: 'typescript',
    name: 'TypeScript',
    shortLabel: 'TS',
    monacoId: 'typescript',
    cmLanguageId: 'typescript',
    extension: 'ts',
    aliases: ['ts', 'tsx'],
    category: 'Web & Browser',
    color: '#3b82f6',
    defaultFilename: 'index.ts',
    defaultStdin: '',
    starterCode: `interface Task {
  id: number;
  title: string;
  done: boolean;
}

const tasks: Task[] = [
  { id: 1, title: 'Design crisp workspace', done: true },
  { id: 2, title: 'Enable smart syntax prediction', done: true },
  { id: 3, title: 'Preview HTML in built-in browser', done: false },
];

const summary = tasks.map((t) => \`\${t.done ? '[x]' : '[ ]'} #\${t.id} \${t.title}\`);
console.log(summary.join('\\n'));
`,
  },
  {
    id: 'html',
    name: 'HTML5',
    shortLabel: 'HTML',
    monacoId: 'html',
    cmLanguageId: 'html',
    extension: 'html',
    aliases: ['html', 'htm'],
    category: 'Web & Browser',
    color: '#f97316',
    previewInBrowser: true,
    defaultFilename: 'index.html',
    defaultStdin: '',
    starterCode: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Live Preview — Velora</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <main class="card">
    <span class="pill">Built-in Browser</span>
    <h1>Butter-Smooth Live Web Preview</h1>
    <p>Edit HTML, CSS, or JS and watch updates render instantly inside your workspace.</p>
    <button id="counterBtn">Clicked 0 times</button>
  </main>

  <script>
    let count = 0;
    const btn = document.getElementById('counterBtn');
    btn.addEventListener('click', () => {
      count += 1;
      btn.textContent = \`Clicked \${count} time\${count === 1 ? '' : 's'}\`;
      console.log('Button clicked:', count);
    });
  </script>
</body>
</html>
`,
  },
  {
    id: 'css',
    name: 'CSS3',
    shortLabel: 'CSS',
    monacoId: 'css',
    cmLanguageId: 'css',
    extension: 'css',
    aliases: ['css'],
    category: 'Web & Browser',
    color: '#06b6d4',
    previewInBrowser: true,
    defaultFilename: 'style.css',
    defaultStdin: '',
    starterCode: `* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

body {
  min-height: 100vh;
  display: grid;
  place-items: center;
  font-family: 'Inter', system-ui, sans-serif;
  background: radial-gradient(circle at top right, #ede9fe, #f8fafc 60%);
  color: #0f172a;
  padding: 24px;
}

.card {
  max-width: 460px;
  background: rgba(255, 255, 255, 0.9);
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 20px;
  padding: 32px;
  box-shadow: 0 20px 40px -15px rgba(15, 23, 42, 0.12);
}

.pill {
  display: inline-block;
  font-size: 12px;
  font-weight: 600;
  padding: 5px 12px;
  border-radius: 999px;
  background: #111318;
  color: #ffffff;
  margin-bottom: 14px;
}

h1 {
  font-size: 1.5rem;
  line-height: 1.25;
  margin-bottom: 10px;
}

p {
  color: #475569;
  line-height: 1.6;
  margin-bottom: 20px;
}

button {
  border: none;
  background: #7c3aed;
  color: #ffffff;
  font-weight: 600;
  padding: 10px 18px;
  border-radius: 12px;
  cursor: pointer;
  transition: transform 0.15s ease, background 0.15s ease;
}

button:hover {
  background: #6d28d9;
  transform: translateY(-1px);
}
`,
  },
  {
    id: 'java',
    name: 'Java',
    shortLabel: 'JAVA',
    monacoId: 'java',
    cmLanguageId: 'java',
    extension: 'java',
    aliases: ['java'],
    category: 'JVM & Mobile',
    color: '#ef4444',
    defaultFilename: 'Main.java',
    defaultStdin: 'Java 21',
    starterCode: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        String topic = sc.hasNextLine() ? sc.nextLine() : "World";
        System.out.println("Hello from " + topic + "!");
        for (int i = 1; i <= 5; i++) {
            System.out.println("Step " + i + ": square = " + (i * i));
        }
    }
}
`,
  },
  {
    id: 'sql',
    name: 'SQL (SQLite)',
    shortLabel: 'SQL',
    monacoId: 'sql',
    cmLanguageId: 'sql',
    extension: 'sql',
    aliases: ['sql'],
    category: 'Data & Markup',
    color: '#8b5cf6',
    defaultFilename: 'query.sql',
    defaultStdin: '',
    starterCode: `CREATE TABLE projects (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  language TEXT NOT NULL,
  stars INTEGER DEFAULT 0
);

INSERT INTO projects (name, language, stars) VALUES
  ('Velora', 'TypeScript', 1280),
  ('FastCompiler', 'C++', 840),
  ('PyNotebook', 'Python', 960);

SELECT name, language, stars
FROM projects
WHERE stars >= 850
ORDER BY stars DESC;
`,
  },
  {
    id: 'bash',
    name: 'Bash / Shell',
    shortLabel: 'SH',
    monacoId: 'shell',
    cmLanguageId: 'shell',
    extension: 'sh',
    aliases: ['sh', 'bash', 'zsh'],
    category: 'Scripting',
    color: '#10b981',
    defaultFilename: 'script.sh',
    defaultStdin: 'Velora',
    starterCode: `#!/usr/bin/env bash
read -r name || true
name="\${name:-Developer}"
echo "Hello, $name!"
echo "Date: $(date -u '+%Y-%m-%d %H:%M UTC')"
for i in 1 2 3; do
  echo "Task #$i completed"
done
`,
  },
  {
    id: 'go',
    name: 'Go',
    shortLabel: 'GO',
    monacoId: 'go',
    cmLanguageId: 'go',
    extension: 'go',
    aliases: ['go'],
    category: 'Systems',
    color: '#06b6d4',
    defaultFilename: 'main.go',
    defaultStdin: '',
    starterCode: `package main

import "fmt"

func main() {
    items := []string{"Fast", "Clean", "Concurrent"}
    for idx, item := range items {
        fmt.Printf("%d. Go is %s\\n", idx+1, item)
    }
}
`,
  },
  {
    id: 'rust',
    name: 'Rust',
    shortLabel: 'RS',
    monacoId: 'rust',
    cmLanguageId: 'rust',
    extension: 'rs',
    aliases: ['rs'],
    category: 'Systems',
    color: '#ea580c',
    defaultFilename: 'main.rs',
    defaultStdin: '',
    starterCode: `fn main() {
    let langs = ["Rust", "C", "C++", "Python"];
    for (i, lang) in langs.iter().enumerate() {
        println!("#{}: {}", i + 1, lang);
    }
}
`,
  },
  {
    id: 'php',
    name: 'PHP',
    shortLabel: 'PHP',
    monacoId: 'php',
    cmLanguageId: 'php',
    extension: 'php',
    aliases: ['php'],
    category: 'Scripting',
    color: '#6366f1',
    defaultFilename: 'index.php',
    defaultStdin: '',
    starterCode: `<?php
$stack = ["PHP", "HTML", "SQL"];
foreach ($stack as $idx => $item) {
    echo ($idx + 1) . ". " . $item . PHP_EOL;
}
`,
  },
  {
    id: 'ruby',
    name: 'Ruby',
    shortLabel: 'RB',
    monacoId: 'ruby',
    cmLanguageId: 'ruby',
    extension: 'rb',
    aliases: ['rb'],
    category: 'Scripting',
    color: '#e11d48',
    defaultFilename: 'main.rb',
    defaultStdin: '',
    starterCode: `languages = %w[Ruby Python TypeScript]
languages.each_with_index do |lang, idx|
  puts "#{idx + 1}. #{lang}"
end
`,
  },
  {
    id: 'csharp',
    name: 'C#',
    shortLabel: 'C#',
    monacoId: 'csharp',
    cmLanguageId: 'csharp',
    extension: 'cs',
    aliases: ['cs'],
    category: 'JVM & Mobile',
    color: '#7c3aed',
    defaultFilename: 'Program.cs',
    defaultStdin: '',
    starterCode: `using System;

class Program {
    static void Main() {
        Console.WriteLine("Hello from C#!");
    }
}
`,
  },
  {
    id: 'kotlin',
    name: 'Kotlin',
    shortLabel: 'KT',
    monacoId: 'kotlin',
    cmLanguageId: 'kotlin',
    extension: 'kt',
    aliases: ['kt', 'kts'],
    category: 'JVM & Mobile',
    color: '#a855f7',
    defaultFilename: 'Main.kt',
    defaultStdin: '',
    starterCode: `fun main() {
    val items = listOf("Kotlin", "Coroutines", "Multiplatform")
    items.forEachIndexed { idx, item -> println("\${idx + 1}. $item") }
}
`,
  },
  {
    id: 'swift',
    name: 'Swift',
    shortLabel: 'SWIFT',
    monacoId: 'swift',
    cmLanguageId: 'swift',
    extension: 'swift',
    aliases: ['swift'],
    category: 'JVM & Mobile',
    color: '#f97316',
    defaultFilename: 'main.swift',
    defaultStdin: '',
    starterCode: `let frameworks = ["SwiftUI", "Combine", "Vapor"]
for (index, name) in frameworks.enumerated() {
    print("\\(index + 1). \\(name)")
}
`,
  },
  {
    id: 'dart',
    name: 'Dart',
    shortLabel: 'DART',
    monacoId: 'dart',
    cmLanguageId: 'dart',
    extension: 'dart',
    aliases: ['dart'],
    category: 'JVM & Mobile',
    color: '#0284c7',
    defaultFilename: 'main.dart',
    defaultStdin: '',
    starterCode: `void main() {
  final items = ['Flutter', 'Dart', 'Web'];
  for (var i = 0; i < items.length; i++) {
    print('\${i + 1}: \${items[i]}');
  }
}
`,
  },
  {
    id: 'lua',
    name: 'Lua',
    shortLabel: 'LUA',
    monacoId: 'lua',
    cmLanguageId: 'lua',
    extension: 'lua',
    aliases: ['lua'],
    category: 'Scripting',
    color: '#2563eb',
    defaultFilename: 'main.lua',
    defaultStdin: '',
    starterCode: `local items = {"Lua", "Neovim", "Love2D"}
for i, v in ipairs(items) do
  print(i .. ": " .. v)
end
`,
  },
  {
    id: 'r',
    name: 'R',
    shortLabel: 'R',
    monacoId: 'r',
    cmLanguageId: 'r',
    extension: 'r',
    aliases: ['r'],
    category: 'Data & Markup',
    color: '#1d4ed8',
    defaultFilename: 'analysis.R',
    defaultStdin: '',
    starterCode: `values <- c(12, 18, 25, 31, 44)
cat("Mean:", mean(values), "\\n")
cat("Summary:\\n")
print(summary(values))
`,
  },
  {
    id: 'perl',
    name: 'Perl',
    shortLabel: 'PL',
    monacoId: 'perl',
    cmLanguageId: 'perl',
    extension: 'pl',
    aliases: ['pl'],
    category: 'Scripting',
    color: '#0f766e',
    defaultFilename: 'main.pl',
    defaultStdin: '',
    starterCode: `use strict;
use warnings;
print "Hello from Perl!\\n";
`,
  },
  {
    id: 'haskell',
    name: 'Haskell',
    shortLabel: 'HS',
    monacoId: 'plaintext',
    cmLanguageId: 'haskell',
    extension: 'hs',
    aliases: ['hs'],
    category: 'Systems',
    color: '#6d28d9',
    defaultFilename: 'Main.hs',
    defaultStdin: '',
    starterCode: `main :: IO ()
main = putStrLn "Hello from Haskell!"
`,
  },
  {
    id: 'scala',
    name: 'Scala',
    shortLabel: 'SCALA',
    monacoId: 'scala',
    cmLanguageId: 'scala',
    extension: 'scala',
    aliases: ['scala'],
    category: 'JVM & Mobile',
    color: '#dc2626',
    defaultFilename: 'Main.scala',
    defaultStdin: '',
    starterCode: `object Main extends App {
  println("Hello from Scala!")
}
`,
  },
  {
    id: 'markdown',
    name: 'Markdown',
    shortLabel: 'MD',
    monacoId: 'markdown',
    cmLanguageId: 'markdown',
    extension: 'md',
    aliases: ['md', 'mdx'],
    category: 'Data & Markup',
    color: '#475569',
    previewInBrowser: true,
    defaultFilename: 'README.md',
    defaultStdin: '',
    starterCode: `# Velora Workspace

Write **Markdown** and preview it live inside the built-in browser!

## Highlights
- Side-by-side Input & Output panels
- Multi-language execution & intelligent syntax prediction
- 10 curated themes including 5 animated studio themes

\`\`\`python
print("Everything runs smoothly offline!")
\`\`\`
`,
  },
  {
    id: 'json',
    name: 'JSON',
    shortLabel: 'JSON',
    monacoId: 'json',
    cmLanguageId: 'json',
    extension: 'json',
    aliases: ['json'],
    category: 'Data & Markup',
    color: '#ca8a04',
    defaultFilename: 'data.json',
    defaultStdin: '',
    starterCode: `{
  "workspace": "Velora",
  "features": [
    "All programming languages",
    "Smart syntax prediction",
    "Built-in HTML browser",
    "100% offline WASM & native runners"
  ],
  "offline": true
}
`,
  },
  {
    id: 'svg',
    name: 'SVG',
    shortLabel: 'SVG',
    monacoId: 'xml',
    cmLanguageId: 'xml',
    extension: 'svg',
    aliases: ['svg', 'xml'],
    category: 'Web & Browser',
    color: '#ec4899',
    previewInBrowser: true,
    defaultFilename: 'graphic.svg',
    defaultStdin: '',
    starterCode: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" width="320" height="180">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#7c3aed"/>
      <stop offset="100%" stop-color="#06b6d4"/>
    </linearGradient>
  </defs>
  <rect width="320" height="180" rx="24" fill="url(#g)"/>
  <circle cx="90" cy="90" r="36" fill="rgba(255,255,255,0.2)"/>
  <text x="160" y="98" text-anchor="middle" fill="#fff" font-family="Inter, sans-serif" font-size="22" font-weight="700">Velora SVG</text>
</svg>
`,
  },
  {
    id: 'yaml',
    name: 'YAML',
    shortLabel: 'YML',
    monacoId: 'yaml',
    cmLanguageId: 'yaml',
    extension: 'yaml',
    aliases: ['yaml', 'yml'],
    category: 'Data & Markup',
    color: '#db2777',
    defaultFilename: 'config.yaml',
    defaultStdin: '',
    starterCode: `studio:
  name: Velora
  themes:
    - frost
    - silk
    - obsidian-dock
    - midnight
  offline: true
  autocomplete: true
`,
  },
];

export function getLanguageById(id: string): LanguageConfig {
  const normalized = id.toLowerCase();
  if (normalized === 'xml') {
    return LANGUAGES.find((l) => l.id === 'svg') ?? LANGUAGES[0];
  }
  return LANGUAGES.find((l) => l.id === normalized) ?? LANGUAGES[0];
}

export function getBasicSkeleton(
  languageId: string,
  filename?: string
): { code: string; cursorLine: number } {
  const id = languageId.toLowerCase();
  const baseClassName =
    filename && filename.endsWith('.java')
      ? filename.replace(/\.java$/i, '').replace(/[^A-Za-z0-9_]/g, '') || 'Main'
      : 'Main';

  const skeletons: Record<string, { code: string; cursorLine: number }> = {
    c: {
      code: `#include <stdio.h>\n\nint main(void) {\n    \n\n    return 0;\n}\n`,
      cursorLine: 4,
    },
    cpp: {
      code: `#include <iostream>\nusing namespace std;\n\nint main() {\n    \n\n    return 0;\n}\n`,
      cursorLine: 5,
    },
    python: {
      code: `def main():\n    pass\n\n\nif __name__ == "__main__":\n    main()\n`,
      cursorLine: 2,
    },
    javascript: {
      code: `function main() {\n    \n}\n\nmain();\n`,
      cursorLine: 2,
    },
    typescript: {
      code: `function main(): void {\n    \n}\n\nmain();\n`,
      cursorLine: 2,
    },
    html: {
      code: `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>Document</title>\n</head>\n<body>\n  \n</body>\n</html>\n`,
      cursorLine: 9,
    },
    css: {
      code: `* {\n  box-sizing: border-box;\n  margin: 0;\n  padding: 0;\n}\n\nbody {\n  font-family: system-ui, sans-serif;\n}\n`,
      cursorLine: 8,
    },
    java: {
      code: `public class ${baseClassName} {\n    public static void main(String[] args) {\n        \n    }\n}\n`,
      cursorLine: 3,
    },
    sql: {
      code: `-- SQLite Query\nSELECT 1;\n`,
      cursorLine: 2,
    },
    bash: {
      code: `#!/usr/bin/env bash\nset -e\n\n`,
      cursorLine: 4,
    },
    go: {
      code: `package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("")\n}\n`,
      cursorLine: 6,
    },
    rust: {
      code: `fn main() {\n    \n}\n`,
      cursorLine: 2,
    },
    php: {
      code: `<?php\n\n`,
      cursorLine: 3,
    },
    ruby: {
      code: `# Ruby script\n\n`,
      cursorLine: 3,
    },
    csharp: {
      code: `using System;\n\nclass Program {\n    static void Main(string[] args) {\n        \n    }\n}\n`,
      cursorLine: 5,
    },
    kotlin: {
      code: `fun main(args: Array<String>) {\n    \n}\n`,
      cursorLine: 2,
    },
    swift: {
      code: `import Foundation\n\nfunc main() {\n    \n}\n\nmain()\n`,
      cursorLine: 4,
    },
    dart: {
      code: `void main() {\n  \n}\n`,
      cursorLine: 2,
    },
    lua: {
      code: `-- Lua script\n\n`,
      cursorLine: 3,
    },
    r: {
      code: `# R script\n\n`,
      cursorLine: 3,
    },
    perl: {
      code: `use strict;\nuse warnings;\n\n`,
      cursorLine: 4,
    },
    haskell: {
      code: `main :: IO ()\nmain = do\n    return ()\n`,
      cursorLine: 3,
    },
    scala: {
      code: `object Main {\n  def main(args: Array[String]): Unit = {\n    \n  }\n}\n`,
      cursorLine: 3,
    },
    markdown: {
      code: `# Title\n\n`,
      cursorLine: 3,
    },
    json: {
      code: `{\n  \n}\n`,
      cursorLine: 2,
    },
    svg: {
      code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">\n  \n</svg>\n`,
      cursorLine: 2,
    },
    yaml: {
      code: `# Configuration\nname: app\n`,
      cursorLine: 2,
    },
  };

  return skeletons[id] ?? { code: getLanguageById(id).starterCode, cursorLine: 1 };
}

export function detectLanguageFromFilename(filename: string): LanguageConfig {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return (
    LANGUAGES.find((l) => l.extension === ext || l.aliases.includes(ext)) ??
    LANGUAGES[0]
  );
}
