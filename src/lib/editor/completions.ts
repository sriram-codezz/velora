import {
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippetCompletion,
} from "@codemirror/autocomplete";
import { extractSymbolsFromCode } from "./intelligence";

interface LanguageCompletionEntry {
  keywords: string[];
  builtins: string[];
  snippets: Completion[];
}

function kw(label: string): Completion {
  return { label, type: "keyword", boost: 1 };
}

function fn(label: string, detail?: string): Completion {
  return { label, type: "function", detail };
}

function prop(label: string, detail?: string): Completion {
  return { label, type: "property", detail, boost: 3 };
}

function snip(
  template: string,
  label: string,
  detail: string,
): Completion {
  return snippetCompletion(template, {
    label,
    detail,
    type: "snippet",
    boost: 2,
  });
}

const MEMBER_COMPLETIONS: Record<string, Completion[]> = {
  console: [
    prop("log", "(...data) -> void"),
    prop("error", "(...data) -> void"),
    prop("warn", "(...data) -> void"),
    prop("info", "(...data) -> void"),
    prop("table", "(tabularData) -> void"),
    prop("time", "(label) -> void"),
    prop("timeEnd", "(label) -> void"),
  ],
  Math: [
    prop("max", "(...values) -> number"),
    prop("min", "(...values) -> number"),
    prop("floor", "(x) -> number"),
    prop("ceil", "(x) -> number"),
    prop("round", "(x) -> number"),
    prop("abs", "(x) -> number"),
    prop("pow", "(base, exp) -> number"),
    prop("sqrt", "(x) -> number"),
    prop("random", "() -> number"),
    prop("PI", "3.14159..."),
  ],
  JSON: [
    prop("stringify", "(value, replacer?, space?) -> string"),
    prop("parse", "(text) -> any"),
  ],
  Array: [
    prop("from", "(arrayLike, mapFn?) -> Array"),
    prop("isArray", "(value) -> boolean"),
  ],
  Object: [
    prop("keys", "(obj) -> string[]"),
    prop("values", "(obj) -> any[]"),
    prop("entries", "(obj) -> [string, any][]"),
    prop("assign", "(target, ...sources) -> object"),
  ],
  std: [
    prop("cout", "ostream stdout"),
    prop("cin", "istream stdin"),
    prop("endl", "newline + flush"),
    prop("vector", "std::vector<T>"),
    prop("string", "std::string"),
    prop("map", "std::map<K, V>"),
    prop("unordered_map", "std::unordered_map<K, V>"),
    prop("set", "std::set<T>"),
    prop("sort", "(first, last)"),
    prop("min", "(a, b)"),
    prop("max", "(a, b)"),
    prop("getline", "(is, str)"),
  ],
  "System.out": [
    prop("println", "(x) -> void"),
    prop("print", "(x) -> void"),
    prop("printf", "(format, ...args)"),
  ],
  fmt: [
    prop("Println", "(a ...any) -> (int, error)"),
    prop("Printf", "(format string, a ...any)"),
    prop("Sprintf", "(format string, a ...any) -> string"),
    prop("Scan", "(a ...any) -> (int, error)"),
  ],
  Console: [
    prop("WriteLine", "(value) -> void"),
    prop("Write", "(value) -> void"),
    prop("ReadLine", "() -> string?"),
  ],
  sys: [
    prop("stdin", "Standard input stream"),
    prop("stdout", "Standard output stream"),
    prop("stderr", "Standard error stream"),
    prop("argv", "Command line arguments"),
    prop("exit", "(code=0)"),
  ],
  math: [
    prop("sqrt", "(x) -> float"),
    prop("pow", "(x, y) -> float"),
    prop("floor", "(x) -> int"),
    prop("ceil", "(x) -> int"),
    prop("gcd", "(a, b) -> int"),
    prop("pi", "3.14159..."),
  ],
};

const INSTANCE_METHODS_BY_LANG: Record<string, Completion[]> = {
  python: [
    prop("append", "(x) — list"),
    prop("extend", "(iterable) — list"),
    prop("pop", "(index=-1) — list/dict"),
    prop("sort", "(key=None, reverse=False)"),
    prop("strip", "(chars=None) -> str"),
    prop("split", "(sep=None) -> list[str]"),
    prop("join", "(iterable) -> str"),
    prop("replace", "(old, new) -> str"),
    prop("items", "() — dict key-value pairs"),
    prop("keys", "() — dict keys"),
    prop("values", "() — dict values"),
    prop("get", "(key, default=None) — dict"),
  ],
  javascript: [
    prop("map", "(fn) -> Array"),
    prop("filter", "(fn) -> Array"),
    prop("reduce", "(fn, init) -> any"),
    prop("forEach", "(fn) -> void"),
    prop("find", "(fn) -> item | undefined"),
    prop("includes", "(item) -> boolean"),
    prop("push", "(...items) -> number"),
    prop("pop", "() -> item"),
    prop("slice", "(start, end?)"),
    prop("join", "(sep) -> string"),
    prop("split", "(sep) -> string[]"),
    prop("trim", "() -> string"),
    prop("length", "number"),
  ],
  typescript: [
    prop("map", "<U>(fn) -> U[]"),
    prop("filter", "(fn) -> T[]"),
    prop("reduce", "(fn, init)"),
    prop("find", "(fn) -> T | undefined"),
    prop("includes", "(item) -> boolean"),
    prop("push", "(...items) -> number"),
    prop("slice", "(start, end?) -> T[]"),
    prop("join", "(sep) -> string"),
    prop("split", "(sep) -> string[]"),
    prop("trim", "() -> string"),
    prop("length", "number"),
  ],
  rust: [
    prop("iter", "() -> Iter"),
    prop("into_iter", "() -> IntoIter"),
    prop("collect", "() -> B"),
    prop("map", "(f) -> Map"),
    prop("filter", "(p) -> Filter"),
    prop("unwrap", "() -> T"),
    prop("expect", "(msg) -> T"),
    prop("clone", "() -> T"),
    prop("to_string", "() -> String"),
    prop("push", "(value)"),
    prop("len", "() -> usize"),
    prop("trim", "() -> &str"),
  ],
};

const LANGUAGE_COMPLETIONS: Record<string, LanguageCompletionEntry> = {
  python: {
    keywords: [
      "def", "class", "return", "if", "elif", "else", "for", "while", "break",
      "continue", "import", "from", "as", "try", "except", "finally", "raise",
      "with", "yield", "lambda", "pass", "assert", "async", "await", "global",
      "nonlocal", "True", "False", "None", "and", "or", "not", "in", "is",
    ],
    builtins: [
      "print", "input", "len", "range", "enumerate", "zip", "map", "filter",
      "sorted", "reversed", "sum", "min", "max", "abs", "round", "int", "float",
      "str", "bool", "list", "dict", "set", "tuple", "open", "isinstance", "type",
    ],
    snippets: [
      snip("def ${name}(${params}):\n    ${pass}", "def", "Define function"),
      snip("class ${Name}:\n    def __init__(self, ${args}):\n        ${pass}", "class", "Define class"),
      snip("if ${condition}:\n    ${pass}", "if", "If statement"),
      snip("for ${item} in ${iterable}:\n    ${pass}", "for", "For-in loop"),
      snip("while ${condition}:\n    ${pass}", "while", "While loop"),
      snip('if __name__ == "__main__":\n    ${main()}', "main", "Main entry block"),
      snip("try:\n    ${pass}\nexcept ${Exception} as ${e}:\n    print(${e})", "try", "Try / except block"),
    ],
  },
  javascript: {
    keywords: [
      "const", "let", "var", "function", "return", "if", "else", "for", "while",
      "do", "switch", "case", "default", "break", "continue", "try", "catch",
      "finally", "throw", "new", "class", "extends", "import", "export",
      "async", "await", "typeof", "instanceof", "true", "false", "null", "undefined",
    ],
    builtins: [
      "console.log", "console.error", "console.warn", "JSON.stringify",
      "JSON.parse", "Math.max", "Math.min", "Math.floor", "Math.random",
      "Array.from", "Object.keys", "Object.entries", "Promise.all", "setTimeout",
      "readline", "parseInt", "parseFloat", "Map", "Set",
    ],
    snippets: [
      snip("function ${name}(${params}) {\n  ${}\n}", "function", "Function declaration"),
      snip("const ${name} = (${params}) => {\n  ${}\n};", "arrow", "Arrow function"),
      snip("for (let ${i} = 0; ${i} < ${len}; ${i}++) {\n  ${}\n}", "for", "For loop"),
      snip("for (const ${item} of ${items}) {\n  ${}\n}", "forof", "For-of loop"),
      snip("if (${condition}) {\n  ${}\n}", "if", "If block"),
      snip("console.log(${value});", "log", "Console log"),
      snip("try {\n  ${}\n} catch (${err}) {\n  console.error(${err});\n}", "try", "Try / catch"),
    ],
  },
  typescript: {
    keywords: [
      "const", "let", "function", "return", "interface", "type", "enum",
      "implements", "extends", "readonly", "public", "private", "protected",
      "as", "satisfies", "keyof", "typeof", "if", "else", "for", "while",
      "switch", "case", "try", "catch", "async", "await", "import", "export",
      "string", "number", "boolean", "unknown", "never", "void", "Record", "Partial",
    ],
    builtins: [
      "console.log", "console.error", "JSON.stringify", "JSON.parse",
      "Promise.all", "Array.from", "Object.entries", "Map", "Set",
    ],
    snippets: [
      snip("interface ${Name} {\n  ${prop}: ${string};\n}", "interface", "Interface"),
      snip("type ${Name} = ${string};", "type", "Type alias"),
      snip("function ${name}(${param}: ${string}): ${void} {\n  ${}\n}", "function", "Typed function"),
      snip("const ${name} = (${param}: ${string}): ${void} => {\n  ${}\n};", "arrow", "Typed arrow function"),
      snip("for (const ${item} of ${items}) {\n  ${}\n}", "forof", "For-of loop"),
      snip("console.log(${value});", "log", "Console log"),
    ],
  },
  c: {
    keywords: [
      "int", "long", "double", "float", "char", "void", "bool", "struct",
      "typedef", "enum", "union", "const", "static", "extern", "sizeof",
      "return", "if", "else", "for", "while", "do", "switch", "case",
      "default", "break", "continue", "#include", "#define", "NULL",
    ],
    builtins: [
      "printf", "scanf", "fprintf", "fgets", "puts", "malloc", "calloc",
      "realloc", "free", "strlen", "strcmp", "strcpy", "memcpy", "memset",
    ],
    snippets: [
      snip('#include <stdio.h>\n\nint main(void) {\n    ${}\n    return 0;\n}', "main", "C main function"),
      snip('printf("${%s\\n}", ${val});', "printf", "Print formatted output"),
      snip("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n    ${}\n}", "for", "For loop"),
      snip("if (${cond}) {\n    ${}\n}", "if", "If statement"),
      snip("struct ${Name} {\n    ${int field};\n};", "struct", "Struct definition"),
    ],
  },
  cpp: {
    keywords: [
      "int", "long", "double", "float", "char", "bool", "void", "auto", "const",
      "constexpr", "struct", "class", "public", "private", "protected", "virtual",
      "override", "template", "typename", "namespace", "using", "return", "if",
      "else", "for", "while", "switch", "case", "try", "catch", "throw", "nullptr",
      "#include",
    ],
    builtins: [
      "std::cout", "std::cin", "std::endl", "std::vector", "std::string",
      "std::map", "std::unordered_map", "std::set", "std::pair", "std::sort",
      "std::min", "std::max", "std::getline", "push_back", "emplace_back",
    ],
    snippets: [
      snip('#include <iostream>\n\nint main() {\n    ${}\n    return 0;\n}', "main", "C++ main function"),
      snip("std::cout << ${value} << std::endl;", "cout", "Print to stdout"),
      snip("std::vector<${int}> ${vec};", "vector", "std::vector"),
      snip("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n    ${}\n}", "for", "For loop"),
      snip("for (const auto& ${item} : ${container}) {\n    ${}\n}", "forrange", "Range-based for loop"),
      snip("class ${Name} {\npublic:\n    ${}\n};", "class", "Class definition"),
    ],
  },
  java: {
    keywords: [
      "public", "private", "protected", "static", "final", "abstract", "class",
      "interface", "extends", "implements", "void", "int", "long", "double",
      "boolean", "char", "String", "return", "if", "else", "for", "while",
      "switch", "case", "try", "catch", "finally", "throw", "throws", "new",
      "import", "package", "true", "false", "null",
    ],
    builtins: [
      "System.out.println", "System.out.print", "System.out.printf", "Scanner",
      "ArrayList", "HashMap", "HashSet", "Arrays.sort", "Collections.sort",
      "Math.max", "Math.min", "StringBuilder", "Integer.parseInt",
    ],
    snippets: [
      snip("public class Main {\n    public static void main(String[] args) {\n        ${}\n    }\n}", "main", "Main class"),
      snip("System.out.println(${value});", "sout", "Print line"),
      snip("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n    ${}\n}", "for", "For loop"),
      snip("if (${cond}) {\n    ${}\n}", "if", "If statement"),
      snip("try {\n    ${}\n} catch (Exception ${e}) {\n    ${e}.printStackTrace();\n}", "try", "Try / catch"),
    ],
  },
  go: {
    keywords: [
      "package", "import", "func", "return", "var", "const", "type", "struct",
      "interface", "map", "chan", "go", "select", "defer", "if", "else", "for",
      "range", "switch", "case", "default", "break", "continue", "true", "false", "nil",
    ],
    builtins: [
      "fmt.Println", "fmt.Printf", "fmt.Scan", "len", "cap", "make", "append",
      "copy", "delete", "panic", "recover", "error", "string", "int", "bool",
    ],
    snippets: [
      snip('package main\n\nimport "fmt"\n\nfunc main() {\n\t${}\n}', "main", "Go main"),
      snip("func ${name}(${params}) ${error} {\n\t${}\n}", "func", "Function"),
      snip("for ${i} := 0; ${i} < ${n}; ${i}++ {\n\t${}\n}", "for", "For loop"),
      snip("for ${idx}, ${val} := range ${items} {\n\t${}\n}", "forrange", "For-range loop"),
      snip("if err != nil {\n\treturn ${err}\n}", "iferr", "Error check"),
      snip("fmt.Println(${val})", "println", "Print line"),
    ],
  },
  rust: {
    keywords: [
      "fn", "let", "mut", "const", "static", "struct", "enum", "impl", "trait",
      "pub", "mod", "use", "crate", "match", "if", "else", "loop", "while",
      "for", "in", "return", "break", "continue", "async", "await", "where",
      "Some", "None", "Ok", "Err", "Vec", "String", "Option", "Result",
    ],
    builtins: [
      "println!", "print!", "eprintln!", "format!", "vec!", "dbg!",
      "unwrap", "expect", "iter", "collect", "clone", "to_string",
    ],
    snippets: [
      snip("fn main() {\n    ${}\n}", "main", "Main function"),
      snip("fn ${name}(${params}) -> ${i32} {\n    ${}\n}", "fn", "Function"),
      snip("struct ${Name} {\n    ${field}: ${i32},\n}", "struct", "Struct"),
      snip("match ${expr} {\n    ${pattern} => ${},\n    _ => {},\n}", "match", "Match expression"),
      snip('println!("${{}}", ${val});', "println", "Print macro"),
      snip("for ${item} in ${iter} {\n    ${}\n}", "for", "For-in loop"),
    ],
  },
  csharp: {
    keywords: [
      "using", "namespace", "public", "private", "protected", "internal",
      "static", "readonly", "class", "struct", "interface", "record", "void",
      "int", "long", "double", "bool", "string", "var", "return", "if", "else",
      "for", "foreach", "while", "switch", "case", "try", "catch", "async", "await",
    ],
    builtins: [
      "Console.WriteLine", "Console.ReadLine", "List", "Dictionary", "Math.Max",
      "Math.Min", "string.Join", "int.Parse", "Enumerable.Range",
    ],
    snippets: [
      snip("Console.WriteLine(${val});", "cw", "Console.WriteLine"),
      snip("for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n    ${}\n}", "for", "For loop"),
      snip("foreach (var ${item} in ${collection}) {\n    ${}\n}", "foreach", "Foreach loop"),
      snip("public class ${Name} {\n    ${}\n}", "class", "Class"),
    ],
  },
  php: {
    keywords: [
      "function", "class", "public", "private", "protected", "static", "return",
      "if", "elseif", "else", "foreach", "for", "while", "switch", "case",
      "try", "catch", "throw", "new", "use", "namespace", "echo", "print",
      "true", "false", "null", "array", "match",
    ],
    builtins: [
      "echo", "var_dump", "print_r", "count", "strlen", "implode", "explode",
      "array_map", "array_filter", "json_encode", "json_decode", "fgets", "trim",
    ],
    snippets: [
      snip("function ${name}(${$param}) {\n    ${}\n}", "function", "Function"),
      snip("foreach (${$items} as ${$item}) {\n    ${}\n}", "foreach", "Foreach loop"),
      snip("echo ${$val} . PHP_EOL;", "echo", "Echo with newline"),
    ],
  },
  kotlin: {
    keywords: [
      "fun", "val", "var", "class", "data", "object", "interface", "return",
      "if", "else", "when", "for", "in", "while", "try", "catch", "import",
      "package", "null", "true", "false", "override", "suspend",
    ],
    builtins: ["println", "print", "readLine", "listOf", "mutableListOf", "mapOf", "let", "apply"],
    snippets: [
      snip("fun main() {\n    ${}\n}", "main", "Main function"),
      snip("fun ${name}(${param}: ${Int}): ${Unit} {\n    ${}\n}", "fun", "Function"),
      snip("when (${x}) {\n    ${1} -> ${}\n    else -> ${}\n}", "when", "When expression"),
    ],
  },
  ruby: {
    keywords: [
      "def", "end", "class", "module", "if", "elsif", "else", "unless", "while",
      "until", "for", "in", "do", "begin", "rescue", "ensure", "return", "yield",
      "require", "true", "false", "nil", "self",
    ],
    builtins: ["puts", "print", "p", "gets", "each", "each_with_index", "map", "select", "reduce"],
    snippets: [
      snip("def ${name}(${args})\n  ${}\nend", "def", "Method definition"),
      snip("${items}.each do |${item}|\n  ${}\nend", "each", "Each block"),
      snip("if ${cond}\n  ${}\nend", "if", "If block"),
    ],
  },
  swift: {
    keywords: [
      "let", "var", "func", "struct", "class", "enum", "protocol", "extension",
      "return", "if", "else", "guard", "switch", "case", "for", "in", "while",
      "import", "true", "false", "nil", "self", "async", "await",
    ],
    builtins: ["print", "readLine", "Int", "String", "Double", "Array", "Dictionary", "map", "filter"],
    snippets: [
      snip("func ${name}(${param}: ${Int}) -> ${Void} {\n    ${}\n}", "func", "Function"),
      snip("guard let ${val} = ${opt} else { return }", "guard", "Guard let"),
      snip("for ${item} in ${items} {\n    ${}\n}", "for", "For-in loop"),
    ],
  },
  dart: {
    keywords: [
      "void", "var", "final", "const", "class", "extends", "implements", "mixin",
      "return", "if", "else", "for", "while", "switch", "case", "try", "catch",
      "async", "await", "Future", "import", "true", "false", "null",
    ],
    builtins: ["print", "List", "Map", "Set", "String", "int", "double", "bool"],
    snippets: [
      snip("void main() {\n  ${}\n}", "main", "Main function"),
      snip("for (final ${item} in ${items}) {\n  ${}\n}", "for", "For-in loop"),
    ],
  },
  r: {
    keywords: ["function", "if", "else", "for", "in", "while", "repeat", "return", "TRUE", "FALSE", "NULL", "NA"],
    builtins: ["print", "cat", "c", "mean", "sum", "length", "seq", "lapply", "sapply", "data.frame", "readLines"],
    snippets: [
      snip("${name} <- function(${args}) {\n  ${}\n}", "function", "R function"),
      snip("for (${i} in ${1:10}) {\n  ${}\n}", "for", "For loop"),
    ],
  },
  bash: {
    keywords: ["if", "then", "elif", "else", "fi", "for", "in", "do", "done", "while", "case", "esac", "function", "local", "return", "exit", "export"],
    builtins: ["echo", "printf", "read", "grep", "awk", "sed", "cat", "wc", "sort", "uniq"],
    snippets: [
      snip("if [ ${cond} ]; then\n  ${}\nfi", "if", "If statement"),
      snip("for ${i} in ${1 2 3}; do\n  echo \"$${i}\"\ndone", "for", "For loop"),
    ],
  },
  sql: {
    keywords: [
      "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
      "DELETE", "CREATE", "TABLE", "ALTER", "DROP", "JOIN", "INNER", "LEFT",
      "RIGHT", "ON", "GROUP", "BY", "HAVING", "ORDER", "ASC", "DESC", "LIMIT",
      "AS", "AND", "OR", "NOT", "NULL", "PRIMARY", "KEY", "INTEGER", "TEXT",
    ],
    builtins: ["COUNT", "SUM", "AVG", "MIN", "MAX", "COALESCE", "DISTINCT", "LOWER", "UPPER"],
    snippets: [
      snip("SELECT ${*} FROM ${table} WHERE ${condition};", "select", "SELECT query"),
      snip("CREATE TABLE ${name} (\n  id INTEGER PRIMARY KEY,\n  ${col} TEXT\n);", "create", "CREATE TABLE"),
      snip("INSERT INTO ${table} (${cols}) VALUES (${vals});", "insert", "INSERT INTO"),
    ],
  },
  scala: {
    keywords: [
      "def", "val", "var", "object", "class", "case", "trait", "extends", "with",
      "match", "if", "else", "for", "yield", "while", "return", "import", "package",
      "true", "false", "null", "Unit", "Int", "String", "Option", "Some", "None",
    ],
    builtins: ["println", "print", "List", "Seq", "Map", "Set", "Vector"],
    snippets: [
      snip("@main def ${hello}(): Unit =\n  println(${\"Hello\"})", "main", "Scala 3 @main"),
      snip("def ${name}(${x}: ${Int}): ${Int} =\n  ${x}", "def", "Method definition"),
    ],
  },
  lua: {
    keywords: ["local", "function", "end", "if", "then", "elseif", "else", "for", "in", "do", "while", "repeat", "until", "return", "break", "and", "or", "not", "true", "false", "nil"],
    builtins: ["print", "ipairs", "pairs", "tostring", "tonumber", "table.insert", "table.concat", "string.format", "math.max", "math.min"],
    snippets: [
      snip("local function ${name}(${args})\n  ${}\nend", "function", "Local function"),
      snip("for ${i} = ${1}, ${10} do\n  ${}\nend", "for", "Numeric for loop"),
    ],
  },
  haskell: {
    keywords: ["module", "import", "where", "let", "in", "if", "then", "else", "case", "of", "data", "type", "newtype", "class", "instance", "deriving", "do", "IO"],
    builtins: ["putStrLn", "print", "show", "map", "filter", "foldl", "foldr", "sum", "length", "head", "tail", "zip"],
    snippets: [
      snip('main :: IO ()\nmain = putStrLn "${Hello}"', "main", "Main IO action"),
      snip("case ${expr} of\n  ${pat} -> ${res}", "case", "Case expression"),
    ],
  },
};

export function getCompletionItemsForLanguage(languageId: string): Completion[] {
  const entry = LANGUAGE_COMPLETIONS[languageId.toLowerCase()];
  if (!entry) return [];
  return [
    ...entry.snippets,
    ...entry.keywords.map(kw),
    ...entry.builtins.map((b) => fn(b)),
  ];
}

/**
 * Full VS Code-style completion source:
 * 1) Dot / :: member completions (console., std::, Math., Python/JS/Rust methods)
 * 2) Scope-extracted symbols (functions with param signatures, classes, imports, vars)
 * 3) Language keywords, built-ins, and interactive snippets
 */
export function createLanguageCompletionSource(languageId: string) {
  const staticItems = getCompletionItemsForLanguage(languageId);
  const lang = languageId.toLowerCase();

  return (context: CompletionContext): CompletionResult | null => {
    // 1. Member / dot / :: access completion (e.g. "console.", "std::", "items.ap")
    const memberMatch = context.matchBefore(/([A-Za-z_][\w.]*)(?:\.|::)([A-Za-z_]\w*)?$/);
    if (memberMatch) {
      const fullText = memberMatch.text;
      const sepIdx = fullText.lastIndexOf("::") !== -1
        ? fullText.lastIndexOf("::")
        : fullText.lastIndexOf(".");
      const sepLen = fullText.lastIndexOf("::") !== -1 ? 2 : 1;
      const receiver = fullText.slice(0, sepIdx);
      const from = memberMatch.from + sepIdx + sepLen;

      const specific = MEMBER_COMPLETIONS[receiver];
      const instanceMethods = INSTANCE_METHODS_BY_LANG[lang] ?? [];
      const options = specific
        ? [...specific, ...instanceMethods]
        : instanceMethods;

      if (options.length > 0) {
        return {
          from,
          options,
          validFor: /^[A-Za-z_]\w*$/,
        };
      }
    }

    // 2. Identifier / keyword / snippet completion
    const word = context.matchBefore(/[A-Za-z_#$][\w$]*/);
    if (!word && !context.explicit) return null;
    if (word && word.from === word.to && !context.explicit) return null;

    const docText = context.state.doc.toString();
    const extracted = extractSymbolsFromCode(lang, docText);
    const knownLabels = new Set(staticItems.map((item) => item.label));
    const scopeItems: Completion[] = [];

    for (const sym of extracted) {
      if (word && sym.name === word.text) continue;
      if (!knownLabels.has(sym.name)) {
        knownLabels.add(sym.name);
        scopeItems.push({
          label: sym.name,
          type:
            sym.kind === "function"
              ? "function"
              : sym.kind === "class"
                ? "class"
                : sym.kind === "import"
                  ? "namespace"
                  : "variable",
          detail: sym.detail,
          info: sym.info,
          boost: sym.kind === "function" ? 2 : 0,
        });
      }
    }

    return {
      from: word ? word.from : context.pos,
      options: [...scopeItems, ...staticItems],
      validFor: /^[A-Za-z_#$][\w$]*$/,
    };
  };
}
