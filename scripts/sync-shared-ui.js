
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const SRC = {
  css: path.join(root, 'shared-ui', 'kit.css'),
  js: path.join(root, 'shared-ui', 'kit.js'),
};
const TARGETS = [
  path.join(root, 'src', 'renderer'),
  path.join(root, 'manager-portal', 'renderer'),
  path.join(root, 'owner-console', 'renderer'),
];

for (const dir of TARGETS) {
  if (!fs.existsSync(dir)) {
    console.warn(`skip (missing): ${dir}`);
    continue;
  }
  const css = fs.readFileSync(SRC.css, 'utf8');
  const js = fs.readFileSync(SRC.js, 'utf8');
  fs.writeFileSync(path.join(dir, 'shared-ui-kit.css'), css);
  fs.writeFileSync(path.join(dir, 'shared-ui-kit.js'), js);
  fs.copyFileSync(path.join(root, 'shared-ui', 'pack-editor.js'), path.join(dir, 'pack-editor.js'));
  fs.copyFileSync(path.join(root, 'shared-ui', 'counts-panel.js'), path.join(dir, 'counts-panel.js'));
  if (!dir.includes(path.join('src', 'renderer'))) fs.copyFileSync(path.join(root, 'shared-ui', 'team-panel.js'), path.join(dir, 'team-panel.js'));
  console.log(`synced -> ${path.relative(root, dir)}`);
}
