// Fails when a word that does not belong in the staff app shows up in its code, built files, native projects, images' names or store listing.
// The staff app is neutral: product and category names come only from each business's own data.
const fs = require('fs'), path = require('path');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..', 'staff'));
const BANNED = /vap(?:e|ing|or)s?(?![a-z])|vape|tobacco|cigar|nicotine|smok(?:e|ing)/i;
const PLACES = ['src', 'public', 'dist', 'fastlane', 'dev', 'index.html', 'capacitor.config.json', 'config.js', 'config.example.js', 'package.json', 'ios/App/App', 'ios/App/App.xcodeproj', 'android/app/src/main', 'android/app/build.gradle', '../supabase/seed/staff_demo.sql', '../supabase/functions/staff-app', '../src/shared'];
const found = [];
let files = 0;
function look(p) {
  const st = fs.statSync(p);
  if (st.isDirectory()) return fs.readdirSync(p).forEach((f) => look(path.join(p, f)));
  files++;
  const name = path.relative(root, p);
  if (BANNED.test(path.basename(p))) found.push(`${name}: file name`);
  const text = fs.readFileSync(p).toString('latin1');           // also finds words inside images and other binary files
  for (let m, re = new RegExp(BANNED.source, 'gi'); (m = re.exec(text)); ) found.push(`${name}:${text.slice(0, m.index).split('\n').length}: ${text.slice(Math.max(0, m.index - 30), m.index + 30).replace(/[^\x20-\x7e]/g, ' ')}`);
}
for (const p of PLACES) { const f = path.join(root, p); if (fs.existsSync(f)) look(f); }
if (!files) { console.error('Nothing was checked: ' + root); process.exit(1); }
if (found.length) { console.error('These words must not appear in the staff app:\n' + found.slice(0, 40).join('\n')); process.exit(1); }
console.log(`Staff app wording is neutral (${files} files checked).`);
