import { describe, expect, it } from "vitest";
import { formatSourceCode } from "@/lib/format";
import { createShareSnippet, getShareSnippet } from "@/lib/share";

describe("Phase 4 power features (formatter & share snippets)", () => {
  it("formats brace-delimited code with consistent indentation and trailing newline", () => {
    const messy = [
      "int main() {",
      "int x = 1;   ",
      "if (x > 0) {",
      "return 0;",
      "}",
      "}",
    ].join("\n");

    const formatted = formatSourceCode("c", messy);
    expect(formatted).toBe(
      [
        "int main() {",
        "  int x = 1;",
        "  if (x > 0) {",
        "    return 0;",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("trims trailing whitespace cleanly for Python without altering indentation", () => {
    const py = "def foo():   \n    return 42  \n\n";
    expect(formatSourceCode("python", py)).toBe("def foo():\n    return 42\n");
  });

  it("creates and retrieves shared snippets in local fallback storage", async () => {
    const created = await createShareSnippet({
      language: "Rust",
      code: 'fn main() { println!("hi"); }',
      stdin: "42",
    });

    expect(created.id.length).toBeGreaterThanOrEqual(6);
    expect(created.language).toBe("rust");

    const fetched = await getShareSnippet(created.id);
    expect(fetched).not.toBeNull();
    expect(fetched?.code).toBe('fn main() { println!("hi"); }');
    expect(fetched?.stdin).toBe("42");

    expect(await getShareSnippet("bad id with spaces")).toBeNull();
  });
});
