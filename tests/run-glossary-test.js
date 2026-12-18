// Node で用語集のテストを動かす: node tests/run-glossary-test.js
const vm = require("vm"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const win = {}; vm.createContext(win); win.window = win;
["js/glossary-data.js", "js/glossary.js", "tests/glossary.test.js"].forEach((f) => vm.runInContext(fs.readFileSync(path.join(root, f), "utf8"), win, { filename: f }));
const r = win.runGlossaryTests(win.Glossary);
console.log((r.fails ? "FAIL " + r.fails : "PASS") + " (" + r.n + " checks)\n" + r.out.join("\n"));
process.exit(r.fails ? 1 : 0);
