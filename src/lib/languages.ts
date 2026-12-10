export type EditorLanguagePack =
  | "cpp"
  | "java"
  | "python"
  | "javascript"
  | "typescript"
  | "go"
  | "rust"
  | "php"
  | "sql"
  | "csharp"
  | "kotlin"
  | "scala"
  | "dart"
  | "ruby"
  | "swift"
  | "r"
  | "bash"
  | "lua"
  | "haskell"
  | "plain";

export interface LanguageConfig {
  id: string;
  name: string;
  extension: string;
  fileName: string;
  pistonName: string;
  pistonVersion: string;
  judge0Id: number;
  editorPack: EditorLanguagePack;
  supportsBrowserRunner: boolean;
  mvp: boolean;
  template: string;
}

export const LANGUAGES: readonly LanguageConfig[] = [
  {
    id: "python",
    name: "Python",
    extension: "py",
    fileName: "main.py",
    pistonName: "python",
    pistonVersion: "3.10.0",
    judge0Id: 71,
    editorPack: "python",
    supportsBrowserRunner: true,
    mvp: true,
    template: `def greet(name: str) -> str:
    return f"Hello, {name}! Welcome to Velora."

if __name__ == "__main__":
    user = input().strip() or "World"
    print(greet(user))
`,
  },
  {
    id: "javascript",
    name: "JavaScript",
    extension: "js",
    fileName: "index.js",
    pistonName: "javascript",
    pistonVersion: "18.15.0",
    judge0Id: 63,
    editorPack: "javascript",
    supportsBrowserRunner: true,
    mvp: true,
    template: `function fibonacci(n) {
  const seq = [0, 1];
  for (let i = 2; i < n; i++) {
    seq.push(seq[i - 1] + seq[i - 2]);
  }
  return seq.slice(0, n);
}

console.log("Fibonacci(8):", fibonacci(8).join(", "));
`,
  },
  {
    id: "typescript",
    name: "TypeScript",
    extension: "ts",
    fileName: "index.ts",
    pistonName: "typescript",
    pistonVersion: "5.0.3",
    judge0Id: 74,
    editorPack: "typescript",
    supportsBrowserRunner: true,
    mvp: true,
    template: `interface Task {
  id: number;
  title: string;
  done: boolean;
}

const tasks: Task[] = [
  { id: 1, title: "Write code", done: true },
  { id: 2, title: "Compile & run", done: false },
];

for (const task of tasks) {
  console.log(\`[\${task.done ? "x" : " "}] #\${task.id}: \${task.title}\`);
}
`,
  },
  {
    id: "c",
    name: "C",
    extension: "c",
    fileName: "main.c",
    pistonName: "c",
    pistonVersion: "10.2.0",
    judge0Id: 50,
    editorPack: "cpp",
    supportsBrowserRunner: false,
    mvp: true,
    template: `#include <stdio.h>

int main(void) {
    char name[64] = "World";
    if (scanf("%63s", name) == 1) {
        printf("Hello, %s!\\n", name);
    } else {
        printf("Hello, World!\\n");
    }
    return 0;
}
`,
  },
  {
    id: "cpp",
    name: "C++",
    extension: "cpp",
    fileName: "main.cpp",
    pistonName: "c++",
    pistonVersion: "10.2.0",
    judge0Id: 54,
    editorPack: "cpp",
    supportsBrowserRunner: false,
    mvp: true,
    template: `#include <iostream>
#include <vector>

int main() {
    std::vector<int> nums = {1, 2, 3, 4, 5};
    int sum = 0;
    for (int n : nums) {
        sum += n;
    }
    std::cout << "Sum = " << sum << std::endl;
    return 0;
}
`,
  },
  {
    id: "java",
    name: "Java",
    extension: "java",
    fileName: "Main.java",
    pistonName: "java",
    pistonVersion: "15.0.2",
    judge0Id: 62,
    editorPack: "java",
    supportsBrowserRunner: false,
    mvp: true,
    template: `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        String name = scanner.hasNextLine() ? scanner.nextLine().trim() : "";
        if (name.isEmpty()) {
            name = "World";
        }
        System.out.println("Hello, " + name + " from Java!");
    }
}
`,
  },
  {
    id: "go",
    name: "Go",
    extension: "go",
    fileName: "main.go",
    pistonName: "go",
    pistonVersion: "1.16.2",
    judge0Id: 60,
    editorPack: "go",
    supportsBrowserRunner: false,
    mvp: true,
    template: `package main

import "fmt"

func main() {
    langs := []string{"Go", "Rust", "TypeScript"}
    for i, lang := range langs {
        fmt.Printf("%d. %s\\n", i+1, lang)
    }
}
`,
  },
  {
    id: "rust",
    name: "Rust",
    extension: "rs",
    fileName: "main.rs",
    pistonName: "rust",
    pistonVersion: "1.68.2",
    judge0Id: 73,
    editorPack: "rust",
    supportsBrowserRunner: false,
    mvp: true,
    template: `fn main() {
    let numbers = vec![2, 4, 6, 8];
    let total: i32 = numbers.iter().sum();
    println!("Total: {}", total);
}
`,
  },
  {
    id: "csharp",
    name: "C#",
    extension: "cs",
    fileName: "Program.cs",
    pistonName: "csharp",
    pistonVersion: "6.12.0",
    judge0Id: 51,
    editorPack: "csharp",
    supportsBrowserRunner: false,
    mvp: true,
    template: `using System;

public class Program {
    public static void Main() {
        Console.WriteLine("Hello from C# on Velora!");
    }
}
`,
  },
  {
    id: "php",
    name: "PHP",
    extension: "php",
    fileName: "main.php",
    pistonName: "php",
    pistonVersion: "8.2.3",
    judge0Id: 68,
    editorPack: "php",
    supportsBrowserRunner: false,
    mvp: true,
    template: `<?php
$items = ["Velora", "Online", "Compiler"];
echo implode(" ", $items) . PHP_EOL;
`,
  },
  {
    id: "kotlin",
    name: "Kotlin",
    extension: "kt",
    fileName: "Main.kt",
    pistonName: "kotlin",
    pistonVersion: "1.8.20",
    judge0Id: 78,
    editorPack: "kotlin",
    supportsBrowserRunner: false,
    mvp: false,
    template: `fun main() {
    val nums = listOf(1, 2, 3, 4)
    println("Squares: \${nums.map { it * it }}")
}
`,
  },
  {
    id: "ruby",
    name: "Ruby",
    extension: "rb",
    fileName: "main.rb",
    pistonName: "ruby",
    pistonVersion: "3.0.1",
    judge0Id: 72,
    editorPack: "ruby",
    supportsBrowserRunner: false,
    mvp: false,
    template: `names = %w[Alice Bob Charlie]
names.each_with_index do |name, idx|
  puts "#{idx + 1}. Hello, #{name}!"
end
`,
  },
  {
    id: "swift",
    name: "Swift",
    extension: "swift",
    fileName: "main.swift",
    pistonName: "swift",
    pistonVersion: "5.3.3",
    judge0Id: 83,
    editorPack: "swift",
    supportsBrowserRunner: false,
    mvp: false,
    template: `let greeting = "Hello from Swift!"
print(greeting)
`,
  },
  {
    id: "dart",
    name: "Dart",
    extension: "dart",
    fileName: "main.dart",
    pistonName: "dart",
    pistonVersion: "2.19.6",
    judge0Id: 90,
    editorPack: "dart",
    supportsBrowserRunner: false,
    mvp: false,
    template: `void main() {
  final values = [10, 20, 30];
  print('Sum: \${values.reduce((a, b) => a + b)}');
}
`,
  },
  {
    id: "r",
    name: "R",
    extension: "r",
    fileName: "main.R",
    pistonName: "rscript",
    pistonVersion: "4.1.1",
    judge0Id: 80,
    editorPack: "r",
    supportsBrowserRunner: false,
    mvp: false,
    template: `nums <- c(4, 8, 15, 16, 23, 42)
cat("Mean:", mean(nums), "\\n")
`,
  },
  {
    id: "bash",
    name: "Bash",
    extension: "sh",
    fileName: "script.sh",
    pistonName: "bash",
    pistonVersion: "5.2.0",
    judge0Id: 46,
    editorPack: "bash",
    supportsBrowserRunner: false,
    mvp: false,
    template: `#!/usr/bin/env bash
for i in 1 2 3; do
  echo "Step $i"
done
`,
  },
  {
    id: "sql",
    name: "SQL",
    extension: "sql",
    fileName: "query.sql",
    pistonName: "sqlite3",
    pistonVersion: "3.36.0",
    judge0Id: 82,
    editorPack: "sql",
    supportsBrowserRunner: false,
    mvp: false,
    template: `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);
INSERT INTO users (name) VALUES ('Ada'), ('Linus');
SELECT * FROM users;
`,
  },
  {
    id: "scala",
    name: "Scala",
    extension: "scala",
    fileName: "Main.scala",
    pistonName: "scala",
    pistonVersion: "3.2.2",
    judge0Id: 81,
    editorPack: "scala",
    supportsBrowserRunner: false,
    mvp: false,
    template: `object Main {
  def main(args: Array[String]): Unit = {
    println("Hello from Scala!")
  }
}
`,
  },
  {
    id: "lua",
    name: "Lua",
    extension: "lua",
    fileName: "main.lua",
    pistonName: "lua",
    pistonVersion: "5.4.4",
    judge0Id: 64,
    editorPack: "lua",
    supportsBrowserRunner: false,
    mvp: false,
    template: `local function fact(n)
  if n <= 1 then return 1 end
  return n * fact(n - 1)
end

print("5! = " .. fact(5))
`,
  },
  {
    id: "haskell",
    name: "Haskell",
    extension: "hs",
    fileName: "Main.hs",
    pistonName: "haskell",
    pistonVersion: "9.0.1",
    judge0Id: 61,
    editorPack: "haskell",
    supportsBrowserRunner: false,
    mvp: false,
    template: `main :: IO ()
main = putStrLn ("Sum 1..10 = " ++ show (sum [1..10]))
`,
  },
] as const;

export const DEFAULT_LANGUAGE_ID = "python";

const LANGUAGE_MAP = new Map<string, LanguageConfig>(
  LANGUAGES.map((lang) => [lang.id, lang]),
);

export function getLanguage(id: string): LanguageConfig | undefined {
  return LANGUAGE_MAP.get(id.toLowerCase());
}

export function isSupportedLanguage(id: string): boolean {
  return LANGUAGE_MAP.has(id.toLowerCase());
}
