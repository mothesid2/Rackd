// Emits src/shared (compiled by tsc into dist/shared) as one plain script, window.RackdCore, for the HTML pages that have
// no bundler: the POS renderer and both portals. Run after `tsc`; `npm test` fails when a copy is stale.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist', 'shared');
const TARGETS = ['src/renderer', 'manager-portal/renderer', 'owner-console/renderer'].map((d) => path.join(root, d, 'rackd-core.js'));

function build() {
  const files = fs.readdirSync(dist).filter((f) => f.endsWith('.js') && fs.existsSync(path.join(root, 'src/shared', f.replace(/\.js$/, '.ts')))).sort();
  // every file ends up on one object, so two files must not export the same name
  const owner = new Map();
  for (const f of files) for (const m of fs.readFileSync(path.join(dist, f), 'utf8').matchAll(/^exports\.(\w+) = (?!void 0)/gm)) {
    if (owner.has(m[1]) && owner.get(m[1]) !== f) throw new Error(`${m[1]} is exported by ${owner.get(m[1])} and ${f}`);
    owner.set(m[1], f);
  }
  const defs = files.map((f) => {
    const code = fs.readFileSync(path.join(dist, f), 'utf8').replace(/\r\n/g, '\n').replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n');
    return `${JSON.stringify(f.replace(/\.js$/, ''))}: function (exports, require) {\n${code}}`;
  });
  return `// Generated from src/shared by scripts/build-core-browser.js. Do not edit.
(function (root) {
var defs = {
${defs.join(',\n')}
};
var cache = {};
function load(name) {
  var key = name.replace(/^\\.\\//, '');
  if (!cache[key]) { cache[key] = {}; defs[key](cache[key], load); }
  return cache[key];
}
var core = {};
Object.keys(defs).forEach(function (k) { var m = load(k); Object.keys(m).forEach(function (n) { core[n] = m[n]; }); });
root.RackdCore = core;
})(typeof window !== 'undefined' ? window : globalThis);
`;
}

module.exports = { build, TARGETS };
if (require.main === module) {
  const out = build();
  for (const t of TARGETS) { fs.writeFileSync(t, out); console.log(`wrote ${path.relative(root, t)}`); }
}
