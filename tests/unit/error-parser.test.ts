import { describe, expect, it } from "vitest";
import { parseCompilerDiagnostics } from "@/lib/execution/error-parser";

describe("parseCompilerDiagnostics", () => {
  it("parses GCC/C++ compiler errors with line and column", () => {
    const code = "#include <stdio.h>\nint main() {\n  printf(\"hi\")\n  return 0;\n}";
    const stderr =
      "main.c:3:15: error: expected ';' before 'return'\nmain.c:3:15: note: each undeclared identifier";

    const diags = parseCompilerDiagnostics("c", stderr, code);
    expect(diags).toEqual([
      {
        line: 3,
        column: 15,
        severity: "error",
        message: "expected ';' before 'return'",
      },
    ]);
  });

  it("parses Python traceback line and error message", () => {
    const code = "x = [1, 2]\nprint(x[5])";
    const stderr = [
      "Traceback (most recent call last):",
      '  File "main.py", line 2, in <module>',
      "    print(x[5])",
      "IndexError: list index out of range",
    ].join("\n");

    const diags = parseCompilerDiagnostics("python", stderr, code);
    expect(diags).toEqual([
      {
        line: 2,
        severity: "error",
        message: "IndexError: list index out of range",
      },
    ]);
  });

  it("parses Rust compiler error + span arrow", () => {
    const code = "fn main() {\n    let x: i32 = \"bad\";\n}";
    const stderr = [
      "error[E0308]: mismatched types",
      " --> main.rs:2:18",
      "  |",
      '2 |     let x: i32 = "bad";',
      "  |                  ^^^^^ expected `i32`, found `&str`",
    ].join("\n");

    const diags = parseCompilerDiagnostics("rust", stderr, code);
    expect(diags).toEqual([
      {
        line: 2,
        column: 18,
        severity: "error",
        message: "mismatched types",
      },
    ]);
  });

  it("parses TypeScript tsc errors and clamps out-of-range lines", () => {
    const code = "const x: number = 'abc';";
    const stderr = "index.ts(99,7): error TS2322: Type 'string' is not assignable to type 'number'.";

    const diags = parseCompilerDiagnostics("typescript", stderr, code);
    expect(diags).toEqual([
      {
        line: 1,
        column: 7,
        severity: "error",
        message: "Type 'string' is not assignable to type 'number'.",
      },
    ]);
  });

  it("parses Java compiler errors", () => {
    const code = "public class Main {\n  public static void main(String[] args) {\n    int x = \"a\";\n  }\n}";
    const stderr = "Main.java:3: error: incompatible types: String cannot be converted to int";

    const diags = parseCompilerDiagnostics("java", stderr, code);
    expect(diags).toEqual([
      {
        line: 3,
        column: undefined,
        severity: "error",
        message: "incompatible types: String cannot be converted to int",
      },
    ]);
  });
});
