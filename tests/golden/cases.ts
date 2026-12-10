import { LANGUAGES } from "@/lib/languages";

export interface GoldenLanguageSpec {
  language: string;
  helloWorld: { code: string; expectedStdout: string };
  stdinEcho: { code: string; stdin: string; expectedStdout: string };
  compileOrSyntaxError: { code: string };
  runtimeError: { code: string };
  infiniteLoop: { code: string };
  memoryBlowup: { code: string };
  hugeOutput: { code: string };
}

const CUSTOM_SPECS: Record<string, GoldenLanguageSpec> = {
  python: {
    language: "python",
    helloWorld: { code: 'print("hello velora")', expectedStdout: "hello velora" },
    stdinEcho: {
      code: "import sys\nprint(sys.stdin.read().strip())",
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: "def broken(:" },
    runtimeError: { code: "print(1 / 0)" },
    infiniteLoop: { code: "while True:\n    pass" },
    memoryBlowup: { code: 'x = bytearray(512 * 1024 * 1024)' },
    hugeOutput: { code: 'for _ in range(20000):\n    print("A" * 10)' },
  },
  javascript: {
    language: "javascript",
    helloWorld: { code: 'console.log("hello velora");', expectedStdout: "hello velora" },
    stdinEcho: {
      code: 'const fs=require("fs");console.log(fs.readFileSync(0,"utf8").trim());',
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: "const x = ;" },
    runtimeError: { code: 'throw new Error("boom");' },
    infiniteLoop: { code: "while (true) {}" },
    memoryBlowup: { code: "const a = []; while(true) a.push(new Array(1e6).fill(1));" },
    hugeOutput: { code: 'for (let i=0;i<20000;i++) console.log("AAAAAAAAAA");' },
  },
  typescript: {
    language: "typescript",
    helloWorld: { code: 'const msg: string = "hello velora"; console.log(msg);', expectedStdout: "hello velora" },
    stdinEcho: {
      code: 'import * as fs from "fs"; console.log(fs.readFileSync(0,"utf8").trim());',
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: 'const n: number = "not-a-number";' },
    runtimeError: { code: 'throw new Error("ts-boom");' },
    infiniteLoop: { code: "while (true) {}" },
    memoryBlowup: { code: "const a: number[][] = []; while(true) a.push(new Array(1e6).fill(1));" },
    hugeOutput: { code: 'for (let i=0;i<20000;i++) console.log("AAAAAAAAAA");' },
  },
  c: {
    language: "c",
    helloWorld: {
      code: '#include <stdio.h>\nint main(){printf("hello velora\\n");return 0;}',
      expectedStdout: "hello velora",
    },
    stdinEcho: {
      code: '#include <stdio.h>\nint main(){char b[64];if(scanf("%63s",b)==1)printf("%s\\n",b);return 0;}',
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: "int main() { return 0 }" },
    runtimeError: { code: "int main() { int *p = 0; return *p; }" },
    infiniteLoop: { code: "int main() { while(1){} return 0; }" },
    memoryBlowup: {
      code: "#include <stdlib.h>\n#include <string.h>\nint main(){void *p=malloc(512*1024*1024);if(p)memset(p,1,512*1024*1024);return 0;}",
    },
    hugeOutput: {
      code: '#include <stdio.h>\nint main(){for(int i=0;i<20000;i++)puts("AAAAAAAAAA");return 0;}',
    },
  },
  cpp: {
    language: "cpp",
    helloWorld: {
      code: '#include <iostream>\nint main(){std::cout<<"hello velora\\n";return 0;}',
      expectedStdout: "hello velora",
    },
    stdinEcho: {
      code: '#include <iostream>\n#include <string>\nint main(){std::string s;std::cin>>s;std::cout<<s<<"\\n";return 0;}',
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: "int main() { std::cout << 1; }" },
    runtimeError: { code: "#include <stdexcept>\nint main(){throw std::runtime_error(\"boom\");}" },
    infiniteLoop: { code: "int main(){while(true){}return 0;}" },
    memoryBlowup: {
      code: "#include <vector>\nint main(){std::vector<char> v(512*1024*1024,1);return v[0];}",
    },
    hugeOutput: {
      code: '#include <iostream>\nint main(){for(int i=0;i<20000;i++)std::cout<<"AAAAAAAAAA\\n";return 0;}',
    },
  },
  java: {
    language: "java",
    helloWorld: {
      code: 'public class Main{public static void main(String[] a){System.out.println("hello velora");}}',
      expectedStdout: "hello velora",
    },
    stdinEcho: {
      code: 'import java.util.*;public class Main{public static void main(String[] a){Scanner s=new Scanner(System.in);System.out.println(s.nextLine());}}',
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: "public class Main { broken }" },
    runtimeError: {
      code: 'public class Main{public static void main(String[] a){System.out.println(1/0);}}',
    },
    infiniteLoop: {
      code: "public class Main{public static void main(String[] a){while(true){}}}",
    },
    memoryBlowup: {
      code: "public class Main{public static void main(String[] a){byte[] b=new byte[512*1024*1024];}}",
    },
    hugeOutput: {
      code: 'public class Main{public static void main(String[] a){for(int i=0;i<20000;i++)System.out.println("AAAAAAAAAA");}}',
    },
  },
  go: {
    language: "go",
    helloWorld: {
      code: 'package main\nimport "fmt"\nfunc main(){fmt.Println("hello velora")}',
      expectedStdout: "hello velora",
    },
    stdinEcho: {
      code: 'package main\nimport ("fmt")\nfunc main(){var s string;fmt.Scan(&s);fmt.Println(s)}',
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: "package main\nfunc main(){ undefinedVar++ }" },
    runtimeError: { code: 'package main\nfunc main(){ panic("boom") }' },
    infiniteLoop: { code: "package main\nfunc main(){ for {} }" },
    memoryBlowup: {
      code: "package main\nfunc main(){ b := make([]byte, 512*1024*1024); _ = b }",
    },
    hugeOutput: {
      code: 'package main\nimport "fmt"\nfunc main(){for i:=0;i<20000;i++{fmt.Println("AAAAAAAAAA")}}',
    },
  },
  rust: {
    language: "rust",
    helloWorld: {
      code: 'fn main(){println!("hello velora");}',
      expectedStdout: "hello velora",
    },
    stdinEcho: {
      code: 'use std::io::Read;\nfn main(){let mut s=String::new();std::io::stdin().read_to_string(&mut s).unwrap();println!("{}",s.trim());}',
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: 'fn main(){ let x: i32 = "bad"; }' },
    runtimeError: { code: 'fn main(){ panic!("boom"); }' },
    infiniteLoop: { code: "fn main(){ loop {} }" },
    memoryBlowup: {
      code: "fn main(){ let v: Vec<u8> = vec![1; 512 * 1024 * 1024]; println!(\"{}\", v.len()); }",
    },
    hugeOutput: {
      code: 'fn main(){for _ in 0..20000{println!("AAAAAAAAAA");}}',
    },
  },
  csharp: {
    language: "csharp",
    helloWorld: {
      code: 'using System;public class Program{public static void Main(){Console.WriteLine("hello velora");}}',
      expectedStdout: "hello velora",
    },
    stdinEcho: {
      code: 'using System;public class Program{public static void Main(){Console.WriteLine(Console.ReadLine());}}',
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: "public class Program { broken }" },
    runtimeError: {
      code: 'using System;public class Program{public static void Main(){throw new Exception("boom");}}',
    },
    infiniteLoop: {
      code: "public class Program{public static void Main(){while(true){}}}",
    },
    memoryBlowup: {
      code: "public class Program{public static void Main(){var b=new byte[512*1024*1024];}}",
    },
    hugeOutput: {
      code: 'using System;public class Program{public static void Main(){for(int i=0;i<20000;i++)Console.WriteLine("AAAAAAAAAA");}}',
    },
  },
  php: {
    language: "php",
    helloWorld: {
      code: '<?php echo "hello velora\\n";',
      expectedStdout: "hello velora",
    },
    stdinEcho: {
      code: '<?php echo trim(fgets(STDIN)) . "\\n";',
      stdin: "echo-42",
      expectedStdout: "echo-42",
    },
    compileOrSyntaxError: { code: "<?php function broken( {" },
    runtimeError: { code: '<?php throw new RuntimeException("boom");' },
    infiniteLoop: { code: "<?php while (true) {}" },
    memoryBlowup: { code: '<?php $s = str_repeat("A", 512 * 1024 * 1024);' },
    hugeOutput: { code: '<?php for ($i=0;$i<20000;$i++) echo "AAAAAAAAAA\\n";' },
  },
};

export const GOLDEN_SPECS: GoldenLanguageSpec[] = LANGUAGES.map((lang) => {
  if (CUSTOM_SPECS[lang.id]) {
    return CUSTOM_SPECS[lang.id];
  }
  return {
    language: lang.id,
    helloWorld: {
      code: lang.template,
      expectedStdout: "",
    },
    stdinEcho: {
      code: lang.template,
      stdin: "echo-42",
      expectedStdout: "",
    },
    compileOrSyntaxError: { code: "SYNTAX_ERROR_INVALID_TOKEN @@@ ###" },
    runtimeError: { code: lang.template },
    infiniteLoop: { code: lang.template },
    memoryBlowup: { code: lang.template },
    hugeOutput: { code: lang.template },
  };
});
