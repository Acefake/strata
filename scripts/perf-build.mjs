import { build } from "vite";
import ts from "typescript";

// Only this explicit build instruments the original functions. Normal Vite builds
// cannot load the replay bridge or this transform.
const names = new Set(["bootstrap", "render", "callCommand", "chatPage",
  "manager-stream-text", "manager-state-changed"]);
await build({
  build: { outDir: process.argv[2] || "dist-perf", emptyOutDir: false },
  plugins: [{
    name: "diehao-profile",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/src/main.ts")) return;
      const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true);
      const edits = [];
      const seen = new Set();
      function visit(node) {
        let name, body;
        if (ts.isFunctionDeclaration(node)) {
          name = node.name?.text;
          body = node.body;
        } else if (ts.isCallExpression(node) && node.expression.getText(source) === "listen") {
          name = node.arguments[0]?.text;
          body = node.arguments[1]?.body;
        }
        if (names.has(name) && body && ts.isBlock(body)) {
          seen.add(name);
          edits.push([body.getStart(source) + 1, "const perfStart = performance.now(); try {"],
            [body.end - 1, '} finally { performance.measure("diehao.' + name + '", {start: perfStart}); }']);
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
      if (seen.size !== names.size) throw Error("Missing measurement points: " + [...names].filter(n => !seen.has(n)));
      for (const [at, insert] of edits.sort((a,b) => b[0] - a[0])) {
        code = code.slice(0, at) + insert + code.slice(at);
      }
      return code;
    },
  }],
});
