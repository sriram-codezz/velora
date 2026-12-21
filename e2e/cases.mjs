// Runner conformance matrix for the offline WASM toolchains.
// Every expectation describes what a *real* compiler / interpreter would do, so a FAIL is a Velora bug.
//
// Case fields:
//   mode      'batch' (Split I/O panel, executeBatch) | 'live' (Interactive terminal, startInteractive)
//   stdin     pre-filled stdin (batch) / initial stdin box (live)
//   inputs    lines typed live, one after the terminal went quiet (live only)
//   expect    { exit, compileError, out:[substr], outExact, err:[substr], notOut:[substr], notErr:[substr],
//               errorLines:[n], timedOut, minMs, maxMs, outOrder:[substr...] }

const C = 'c';
const CPP = 'cpp';
const PY = 'python';
const JS = 'javascript';
const TS = 'typescript';
const SQL = 'sql';

export const CASES = [
  // ───────────────────────────── C ─────────────────────────────
  {
    name: 'c: hello world',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nint main(void){ printf("Hello, World!\\n"); return 0; }\n',
    expect: { exit: 0, outExact: 'Hello, World!\n' },
  },
  {
    name: 'c: scanf (batch stdin)',
    lang: C, file: 'main.c', mode: 'batch', stdin: '3 4\n',
    code: '#include <stdio.h>\nint main(void){ int a,b; scanf("%d %d",&a,&b); printf("%d\\n",a+b); return 0; }\n',
    expect: { exit: 0, out: ['7'] },
  },
  {
    name: 'c: scanf (live terminal, prompt visible before typing)',
    lang: C, file: 'main.c', mode: 'live', inputs: ['5'],
    code: '#include <stdio.h>\nint main(void){ int n; printf("Enter n: "); scanf("%d",&n); printf("Square: %d\\n", n*n); return 0; }\n',
    expect: { exit: 0, outOrder: ['Enter n: ', '⟦in:5⟧', 'Square: 25'] },
  },
  {
    name: 'c: several scanf in a loop (live)',
    lang: C, file: 'main.c', mode: 'live', inputs: ['3', '10', '20', '30'],
    code: '#include <stdio.h>\nint main(void){ int n,s=0,v; printf("How many? "); scanf("%d",&n); for(int i=0;i<n;i++){ printf("Value %d: ",i+1); scanf("%d",&v); s+=v;} printf("Total=%d\\n",s); return 0; }\n',
    expect: { exit: 0, out: ['How many? ', 'Value 1: ', 'Value 3: ', 'Total=60'] },
  },
  {
    name: 'c: fgets / strings (batch)',
    lang: C, file: 'main.c', mode: 'batch', stdin: 'hello world\n',
    code: '#include <stdio.h>\n#include <string.h>\nint main(void){ char b[100]; fgets(b,100,stdin); b[strcspn(b,"\\n")]=0; printf("[%s] len=%zu\\n", b, strlen(b)); return 0; }\n',
    expect: { exit: 0, out: ['[hello world] len=11'] },
  },
  {
    name: 'c: getchar until EOF (batch)',
    lang: C, file: 'main.c', mode: 'batch', stdin: 'a\nb\nc\n',
    code: '#include <stdio.h>\nint main(void){ int c, n=0; while((c=getchar())!=EOF) if(c==\'\\n\') n++; printf("lines=%d\\n", n); return 0; }\n',
    expect: { exit: 0, out: ['lines=3'] },
  },
  {
    name: 'c: compile error reports line + "error:"',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nint main(void){\n  int x = 5\n  printf("%d\\n", x);\n  return 0;\n}\n',
    expect: { compileError: true, exitNot: 0, err: ['error'], errorLines: [3] },
  },
  {
    name: 'c: undefined function is a link/compile error',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nint main(void){ foo(); return 0; }\n',
    expect: { compileError: true, exitNot: 0, err: ['foo'] },
  },
  {
    name: 'c: warnings do not block the run and are shown',
    lang: C, file: 'main.c', mode: 'live',
    code: '#include <stdio.h>\nint main(void){ int unused; printf("ran\\n"); return 0; }\n',
    expect: { exit: 0, out: ['ran'], anyOutput: ['unused'] },
  },
  {
    name: 'c: non-zero exit code is preserved',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdlib.h>\nint main(void){ return 3; }\n',
    expect: { exit: 3 },
  },
  {
    name: 'c: math.h / libm',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\n#include <math.h>\nint main(void){ printf("%.3f %.1f %.4f\\n", sqrt(2.0), pow(2,10), sin(1.0)); return 0; }\n',
    expect: { exit: 0, out: ['1.414 1024.0 0.8415'] },
  },
  {
    name: 'c: 64 MB malloc',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\n#include <stdlib.h>\nint main(void){ size_t n=64u*1024*1024; char*p=malloc(n); if(!p){puts("malloc failed");return 1;} for(size_t i=0;i<n;i+=4096)p[i]=1; long s=0; for(size_t i=0;i<n;i+=4096)s+=p[i]; printf("ok %ld\\n", s); free(p); return 0; }\n',
    expect: { exit: 0, out: ['ok 16384'] },
  },
  {
    name: 'c: recursion depth 50000 (default stack must be sane)',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nlong sum(long n){ return n==0?0:n+sum(n-1); }\nint main(void){ printf("%ld\\n", sum(50000)); return 0; }\n',
    expect: { exit: 0, out: ['1250025000'] },
  },
  {
    name: 'c: real sleep()/usleep() actually waits',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\n#include <unistd.h>\nint main(void){ puts("a"); sleep(1); puts("b"); return 0; }\n',
    expect: { exit: 0, out: ['a\nb'], minRunMs: 900 },
  },
  {
    name: 'c: file I/O (fopen write then read back)',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nint main(void){ FILE*f=fopen("data.txt","w"); if(!f){puts("open failed");return 1;} fprintf(f,"42 hello\\n"); fclose(f); f=fopen("data.txt","r"); int n; char w[20]; if(fscanf(f,"%d %19s",&n,w)==2) printf("%d %s\\n",n,w); fclose(f); return 0; }\n',
    expect: { exit: 0, out: ['42 hello'] },
  },
  {
    name: 'c: UTF-8 output',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nint main(void){ printf("héllo ✓ 你好\\n"); return 0; }\n',
    expect: { exit: 0, outExact: 'héllo ✓ 你好\n' },
  },
  {
    name: 'c: 100k lines of output stays fast',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nint main(void){ for(int i=0;i<100000;i++) printf("line %d\\n", i); return 0; }\n',
    expect: { exit: 0, out: ['line 99999'], maxRunMs: 20000 },
  },
  {
    name: 'c: runtime stderr + abort',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\n#include <stdlib.h>\nint main(void){ fprintf(stderr,"boom\\n"); abort(); }\n',
    expect: { exitNot: 0, err: ['boom'] },
  },
  {
    name: 'c: infinite loop is killed by the batch timeout',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nint main(void){ puts("start"); fflush(stdout); while(1){} return 0; }\n',
    expect: { timedOut: true, out: ['start'] },
  },
  {
    name: 'c: runs again after a killed infinite loop (worker recovers)',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nint main(void){ puts("alive"); return 0; }\n',
    expect: { exit: 0, out: ['alive'] },
  },
  {
    name: 'c: second compile of the same code is cached/fast',
    lang: C, file: 'main.c', mode: 'batch',
    code: '#include <stdio.h>\nint main(void){ puts("alive"); return 0; }\n',
    expect: { exit: 0, out: ['alive'], maxRunMs: 1500 },
  },

  // ───────────────────────────── C++ ─────────────────────────────
  {
    name: 'cpp: iostream + getline + cin (batch)',
    lang: CPP, file: 'main.cpp', mode: 'batch', stdin: 'Ada Lovelace\n7\n',
    code: '#include <iostream>\n#include <string>\nusing namespace std;\nint main(){ string n; getline(cin,n); int k; cin>>k; cout<<"Hi "<<n<<" "<<k*2<<endl; }\n',
    expect: { exit: 0, out: ['Hi Ada Lovelace 14'] },
  },
  {
    name: 'cpp: STL (vector/map/sort/algorithm/sstream/iomanip)',
    lang: CPP, file: 'main.cpp', mode: 'batch',
    code: '#include <bits/stdc++.h>\nusing namespace std;\nint main(){ vector<int> v={5,3,9,1}; sort(v.begin(),v.end()); map<string,int> m; m["a"]=1; m["b"]=2; stringstream ss; for(int x:v) ss<<x<<","; cout<<ss.str()<<" "<<m.size()<<" "<<fixed<<setprecision(2)<<3.14159<<endl; }\n',
    expect: { exit: 0, out: ['1,3,5,9, 2 3.14'] },
  },
  {
    name: 'cpp: try / catch / throw (exceptions enabled)',
    lang: CPP, file: 'main.cpp', mode: 'batch',
    code: '#include <iostream>\n#include <stdexcept>\nint main(){ try{ throw std::runtime_error("oops"); }catch(const std::exception&e){ std::cout<<"caught "<<e.what()<<"\\n"; } return 0; }\n',
    expect: { exit: 0, out: ['caught oops'] },
  },
  {
    name: 'cpp: classes, virtual, templates, smart pointers',
    lang: CPP, file: 'main.cpp', mode: 'batch',
    code: '#include <iostream>\n#include <memory>\ntemplate<class T> T add(T a,T b){return a+b;}\nstruct A{ virtual ~A()=default; virtual const char* n(){return "A";} };\nstruct B:A{ const char* n() override {return "B";} };\nint main(){ std::unique_ptr<A> p=std::make_unique<B>(); std::cout<<p->n()<<add(2,3)<<"\\n"; }\n',
    expect: { exit: 0, out: ['B5'] },
  },
  {
    name: 'cpp: C++20 features (ranges / concepts / format-free)',
    lang: CPP, file: 'main.cpp', mode: 'batch',
    code: '#include <iostream>\n#include <vector>\n#include <ranges>\n#include <concepts>\ntemplate<std::integral T> T twice(T x){return x*2;}\nint main(){ std::vector<int> v{1,2,3,4}; int s=0; for(int x: v | std::views::filter([](int i){return i%2==0;})) s+=x; std::cout<<twice(s)<<"\\n"; }\n',
    expect: { exit: 0, out: ['12'] },
  },
  {
    name: 'cpp: <random> / <chrono> / <numeric>',
    lang: CPP, file: 'main.cpp', mode: 'batch',
    code: '#include <iostream>\n#include <random>\n#include <chrono>\n#include <numeric>\n#include <vector>\nint main(){ std::mt19937 g(42); std::vector<int> v(5); std::iota(v.begin(),v.end(),1); auto t=std::chrono::steady_clock::now(); (void)t; std::cout<<std::accumulate(v.begin(),v.end(),0)<<" "<<(g()%1000<1000)<<"\\n"; }\n',
    expect: { exit: 0, out: ['15 1'] },
  },
  {
    name: 'cpp: cin >> in a loop until EOF (live terminal)',
    lang: CPP, file: 'main.cpp', mode: 'live', inputs: ['4', '6'],
    code: '#include <iostream>\nint main(){ int a,b; std::cout<<"a: "; std::cin>>a; std::cout<<"b: "; std::cin>>b; std::cout<<a*b<<"\\n"; }\n',
    expect: { exit: 0, outOrder: ['a: ', '⟦in:4⟧', 'b: ', '⟦in:6⟧', '24'] },
  },
  {
    name: 'cpp: compile error with line',
    lang: CPP, file: 'main.cpp', mode: 'batch',
    code: '#include <iostream>\nint main(){\n  std::cout << undefined_var << "\\n";\n}\n',
    expect: { compileError: true, exitNot: 0, err: ['undefined_var'], errorLines: [3] },
  },
  {
    name: 'cpp: std::thread either works or fails with a clear message',
    lang: CPP, file: 'main.cpp', mode: 'batch',
    code: '#include <iostream>\n#include <thread>\nint main(){ std::thread t([]{ std::cout<<"in thread\\n"; }); t.join(); }\n',
    expect: { anyOutput: ['in thread', 'thread'] },
  },
  {
    name: 'cpp: file I/O with fstream',
    lang: CPP, file: 'main.cpp', mode: 'batch',
    code: '#include <fstream>\n#include <iostream>\n#include <string>\nint main(){ { std::ofstream o("t.txt"); o<<"abc\\n"; } std::ifstream i("t.txt"); std::string s; i>>s; std::cout<<s<<"\\n"; }\n',
    expect: { exit: 0, out: ['abc'] },
  },

  // ───────────────────────────── Python ─────────────────────────────
  {
    name: 'py: hello',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'print("Hello, World!")\n',
    expect: { exit: 0, outExact: 'Hello, World!\n' },
  },
  {
    name: 'py: input() batch + int parsing',
    lang: PY, file: 'main.py', mode: 'batch', stdin: '4\n5\n',
    code: 'a=int(input())\nb=int(input())\nprint(a*b)\n',
    expect: { exit: 0, out: ['20'] },
  },
  {
    name: 'py: input() prompt appears before the typed answer (live)',
    lang: PY, file: 'main.py', mode: 'live', inputs: ['Ada', '2'],
    code: 'n=input("Name: ")\nk=int(input("Times: "))\nfor i in range(k): print("hi", n)\n',
    expect: { exit: 0, outOrder: ['Name: ', '⟦in:Ada⟧', 'Times: ', '⟦in:2⟧', 'hi Ada'] },
  },
  {
    name: 'py: sys.stdin.read() and iteration',
    lang: PY, file: 'main.py', mode: 'batch', stdin: 'x y\nz\n',
    code: 'import sys\ndata=sys.stdin.read().split()\nprint(len(data), data)\n',
    expect: { exit: 0, out: ["3 ['x', 'y', 'z']"] },
  },
  {
    name: 'py: for line in sys.stdin',
    lang: PY, file: 'main.py', mode: 'batch', stdin: '1\n2\n3\n',
    code: 'import sys\nt=0\nfor line in sys.stdin: t+=int(line)\nprint(t)\n',
    expect: { exit: 0, out: ['6'] },
  },
  {
    name: 'py: input() with no stdin -> EOFError traceback',
    lang: PY, file: 'main.py', mode: 'batch', stdin: '',
    code: 'x = input("Enter: ")\nprint(x)\n',
    expect: { exitNot: 0, err: ['EOFError'], errorLines: [1] },
  },
  {
    name: 'py: exception traceback + error line',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'def f(x):\n    return 1 / x\nprint("before")\nprint(f(0))\n',
    expect: { exit: 1, out: ['before'], err: ['ZeroDivisionError'], errorLines: [2, 4] },
  },
  {
    name: 'py: syntax error is reported as SyntaxError with line',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'print("ok")\nif True print("bad")\n',
    expect: { exitNot: 0, err: ['SyntaxError'], errorLines: [2] },
  },
  {
    name: 'py: sys.exit(3) code is preserved',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'import sys\nsys.exit(3)\n',
    expect: { exit: 3 },
  },
  {
    name: 'py: common stdlib imports',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'import math,random,datetime,json,re,collections,itertools,functools,statistics,decimal,fractions,string,textwrap,heapq,bisect,typing,dataclasses,os,sys,time,csv,io,hashlib,base64,copy,enum,pprint,operator,array,uuid\nprint("imports ok", round(math.pi,3))\n',
    expect: { exit: 0, out: ['imports ok 3.142'] },
  },
  {
    name: 'py: time.sleep really waits',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'import time\nt=time.time()\ntime.sleep(1)\nprint(round(time.time()-t))\n',
    expect: { exit: 0, out: ['1'], minRunMs: 900 },
  },
  {
    name: 'py: unicode + f-strings + dataclasses',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'from dataclasses import dataclass\n@dataclass\nclass P:\n    n:str\n    a:int\np=P("héllo ✓ 你好",3)\nprint(f"{p.n} {p.a:03d}")\nprint(p)\n',
    expect: { exit: 0, out: ['héllo ✓ 你好 003', "P(n='héllo ✓ 你好', a=3)"] },
  },
  {
    name: 'py: deep recursion with raised limit',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'import sys\nsys.setrecursionlimit(20000)\ndef s(n): return 0 if n==0 else n+s(n-1)\nprint(s(5000))\n',
    expect: { exit: 0, out: ['12502500'] },
  },
  {
    name: 'py: 100k prints stay fast',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'for i in range(100000): print("line", i)\n',
    expect: { exit: 0, out: ['line 99999'], maxRunMs: 20000 },
  },
  {
    name: 'py: missing third-party module gives a clear message',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'import numpy as np\nprint(np.arange(3))\n',
    expect: { anyOutput: ['numpy'], notErr: ['Traceback (most recent call last):\n  File "<exec>"'] },
  },
  {
    name: 'py: state does not leak between runs',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'try:\n    print(leaked)\nexcept NameError:\n    print("clean")\n',
    expect: { exit: 0, out: ['clean'] },
  },
  {
    name: 'py: infinite loop is killed, next run recovers',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'print("go", flush=True)\nwhile True:\n    pass\n',
    expect: { timedOut: true, out: ['go'] },
  },
  {
    name: 'py: hello after a killed loop',
    lang: PY, file: 'main.py', mode: 'batch',
    code: 'print("recovered")\n',
    expect: { exit: 0, out: ['recovered'] },
  },

  // ───────────────────────────── JavaScript ─────────────────────────────
  {
    name: 'js: console.log basics',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.log("a", 1, true, null, undefined);\n',
    expect: { exit: 0, outExact: 'a 1 true null undefined\n' },
  },
  {
    name: 'js: console.log of arrays/objects matches Node formatting',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.log([1,2,3]);\nconsole.log({a:1,b:"x",c:[1,2],d:{e:null}});\nconsole.log(["a","b"]);\nconsole.log(new Map([[1,"a"]]), new Set([1,2]));\nconsole.log([undefined, null, -0, 10n]);\n',
    expect: { exit: 0, outExact: "[ 1, 2, 3 ]\n{ a: 1, b: 'x', c: [ 1, 2 ], d: { e: null } }\n[ 'a', 'b' ]\nMap(1) { 1 => 'a' } Set(2) { 1, 2 }\n[ undefined, null, -0, 10n ]\n" },
  },
  {
    name: 'js: long array is wrapped like Node (numeric grouping)',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.log(Array.from({length: 30}, (_, i) => i * 3));\n',
    expect: { exit: 0, outExact: '[\n   0,  3,  6,  9, 12, 15, 18, 21, 24, 27,\n  30, 33, 36, 39, 42, 45, 48, 51, 54, 57,\n  60, 63, 66, 69, 72, 75, 78, 81, 84, 87\n]\n' },
  },
  {
    name: 'js: console.log format specifiers (%s %d %o %j)',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.log("%s is %d years", "Ann", 30);\nconsole.log("100%");\nconsole.log("%j", {a:1});\n',
    expect: { exit: 0, outExact: 'Ann is 30 years\n100%\n{"a":1}\n' },
  },
  {
    name: 'js: process.stdout.write',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'process.stdout.write("no newline");\nprocess.stdout.write(" -> done\\n");\n',
    expect: { exit: 0, outExact: 'no newline -> done\n' },
  },
  {
    name: 'js: setTimeout / setInterval / promises ordering',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.log("1 sync");\nsetTimeout(()=>console.log("4 timeout"),50);\nPromise.resolve().then(()=>console.log("3 micro"));\nlet n=0; const id=setInterval(()=>{ n++; console.log("tick",n); if(n===2) clearInterval(id); },10);\nconsole.log("2 sync");\n',
    expect: { exit: 0, outOrder: ['1 sync', '2 sync', '3 micro', 'tick 1', 'tick 2', '4 timeout'] },
  },
  {
    name: 'js: async/await with sleep',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'const sleep=ms=>new Promise(r=>setTimeout(r,ms));\n(async()=>{ console.log("a"); await sleep(100); console.log("b"); })();\n',
    expect: { exit: 0, outExact: 'a\nb\n' },
  },
  {
    name: 'js: readline.createInterface line events (the standard way to read stdin)',
    lang: JS, file: 'app.js', mode: 'batch', stdin: '3\n4\n',
    code: "const rl=require('readline').createInterface({input:process.stdin});\nconst lines=[];\nrl.on('line',l=>lines.push(l));\nrl.on('close',()=>console.log(lines.map(Number).reduce((a,b)=>a+b,0)));\n",
    expect: { exit: 0, out: ['7'] },
  },
  {
    name: 'js: fs.readFileSync(0) stdin',
    lang: JS, file: 'app.js', mode: 'batch', stdin: '5 6\n',
    code: "const s=require('fs').readFileSync(0,'utf8').trim().split(/\\s+/).map(Number);\nconsole.log(s[0]*s[1]);\n",
    expect: { exit: 0, out: ['30'] },
  },
  {
    name: 'js: prompt-style input (live terminal)',
    lang: JS, file: 'app.js', mode: 'live', inputs: ['Sam'],
    code: "const name = readline('Name? ');\nconsole.log('Hello ' + name);\n",
    expect: { exit: 0, outOrder: ['Name? ', '⟦in:Sam⟧', 'Hello Sam'] },
  },
  {
    name: 'js: uncaught error prints Node-style message and exits 1',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.log("x");\nfunction f(){ throw new Error("boom"); }\nf();\n',
    expect: { exit: 1, out: ['x'], err: ['Error: boom'], errorLines: [2] },
  },
  {
    name: 'js: syntax error is reported with line',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.log("a");\nlet x = ;\n',
    expect: { exitNot: 0, err: ['SyntaxError'], errorLines: [2] },
  },
  {
    name: 'js: unhandled promise rejection fails the run',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'Promise.reject(new Error("nope"));\n',
    expect: { exitNot: 0, err: ['nope'] },
  },
  {
    name: 'js: modern builtins (replaceAll, at, flatMap, Object.fromEntries, structuredClone, toSorted, ??=, ?.)',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'let o={a:{b:1}}; o.z ??= 5;\nconsole.log("a-b".replaceAll("-","+"), [1,2,3].at(-1), [[1],[2]].flatMap(x=>x).length, Object.fromEntries([["k",1]]).k, o.a?.b, o.z, structuredClone({q:1}).q, [3,1,2].toSorted().join(""));\n',
    expect: { exit: 0, out: ['a+b 3 2 1 1 5 1 123'] },
  },
  {
    name: 'js: toLocaleString / Intl.NumberFormat / Date basics',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.log((1234567.891).toLocaleString());\nconsole.log(new Date(Date.UTC(2024,0,15)).toISOString());\nconsole.log(typeof Intl);\n',
    expect: { exit: 0, out: ['1,234,567.891', '2024-01-15T00:00:00.000Z', 'object'] },
  },
  {
    name: 'js: classes, getters, generators, destructuring, regex, JSON',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'class A{ #p=2; get v(){return this.#p;} static s(){return "S";} }\nfunction* g(){ yield 1; yield 2; }\nconst [x,y]=[...g()];\nconsole.log(new A().v, A.s(), x+y, /(\\d+)-(\\d+)/.exec("10-20").slice(1).join("|"), JSON.stringify({a:[1,{b:2}]}));\n',
    expect: { exit: 0, out: ['2 S 3 10|20 {"a":[1,{"b":2}]}'] },
  },
  {
    name: 'js: console.table / console.error / console.assert / console.group / console.dir',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.table([{a:1,b:2},{a:3,b:4}]);\nconsole.group("G"); console.log("inner"); console.groupEnd();\nconsole.dir({x:1});\nconsole.error("E");\n',
    expect: { exit: 0, out: ['inner', '{ x: 1 }'], err: ['E'], anyOutput: ['│', '┌'] },
  },
  {
    name: 'js: infinite loop is stopped (no frozen UI / worker)',
    lang: JS, file: 'app.js', mode: 'batch',
    code: 'console.log("go");\nwhile(true){}\n',
    expect: { timedOut: true, out: ['go'], maxRunMs: 15000 },
  },
  {
    name: 'js: ES module syntax (import/export) works',
    lang: JS, file: 'app.js', mode: 'batch',
    code: "import fs from 'fs';\nexport const v = 41;\nconsole.log(v + 1, typeof fs.readFileSync);\n",
    expect: { exit: 0, out: ['42 function'] },
  },

  // ───────────────────────────── TypeScript ─────────────────────────────
  {
    name: 'ts: interfaces, enums, generics, abstract classes',
    lang: TS, file: 'index.ts', mode: 'batch',
    code: 'enum Color { Red, Green }\ninterface P<T> { v: T }\nabstract class B { abstract n(): string; hi(){ return "hi " + this.n(); } }\nclass C extends B { constructor(private x: number){ super(); } n(){ return "c" + this.x; } }\nconst p: P<number> = { v: 2 };\nconsole.log(Color.Green, p.v, new C(7).hi());\n',
    expect: { exit: 0, out: ['1 2 hi c7'] },
  },
  {
    name: 'ts: type errors are reported (like tsc) instead of silently running',
    lang: TS, file: 'index.ts', mode: 'batch',
    code: 'const n: number = "not a number";\nconsole.log(n);\n',
    expect: { exitNot: 0, err: ['number'], errorLines: [1] },
  },

  // ───────────────────────────── SQL ─────────────────────────────
  {
    name: 'sql: create/insert/select renders a table',
    lang: SQL, file: 'query.sql', mode: 'batch',
    code: "CREATE TABLE t(id INTEGER PRIMARY KEY, name TEXT);\nINSERT INTO t(name) VALUES ('a'),('b');\nSELECT id, name FROM t ORDER BY id;\n",
    expect: { exit: 0, out: ['id', 'name', 'a', 'b'] },
  },
  {
    name: 'sql: syntax error is reported with a message',
    lang: SQL, file: 'query.sql', mode: 'batch',
    code: 'SELEC 1;\n',
    expect: { exitNot: 0, err: ['syntax error'] },
  },
  {
    name: 'sql: multiple SELECTs produce multiple result sets',
    lang: SQL, file: 'query.sql', mode: 'batch',
    code: "SELECT 1 AS one;\nSELECT 'two' AS two;\n",
    expect: { exit: 0, out: ['one', 'two'] },
  },
  {
    name: 'sql: UPDATE / DELETE report affected rows',
    lang: SQL, file: 'query.sql', mode: 'batch',
    code: "CREATE TABLE t(a);\nINSERT INTO t VALUES (1),(2),(3);\nUPDATE t SET a=a+1 WHERE a>1;\nDELETE FROM t WHERE a=1;\nSELECT count(*) AS n FROM t;\n",
    expect: { exit: 0, out: ['n', '2'] },
  },

  // ───────────────────────────── Unsupported / data formats ─────────────────────────────
  {
    name: 'json: pretty-prints valid JSON',
    lang: 'json', file: 'data.json', mode: 'batch',
    code: '{"a":1,"b":[1,2]}',
    expect: { exit: 0, out: ['"a": 1'] },
  },
  {
    name: 'json: invalid JSON reports line',
    lang: 'json', file: 'data.json', mode: 'batch',
    code: '{\n  "a": 1,\n  "b": ,\n}',
    expect: { exitNot: 0, err: ['JSON'], errorLines: [3] },
  },
  {
    name: 'yaml: invalid YAML is detected (not just tabs)',
    lang: 'yaml', file: 'config.yaml', mode: 'batch',
    code: 'a: 1\nb: [1, 2\nc: 3\n',
    expect: { exitNot: 0 },
  },
];
