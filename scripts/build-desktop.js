
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false'; 

const path = require('path');
const builder = require('electron-builder');


require(path.join(__dirname, 'sync-shared-ui.js'));

const appDir = process.argv[2] || '.';
const variant = ['demo', 'preview'].includes(process.argv[3]) ? process.argv[3] : 'prod';
const projectDir = path.resolve(appDir);
const pkg = require(path.join(projectDir, 'package.json'));
const base = pkg.build || {};

const slug = String(base.productName || pkg.name).replace(/[^A-Za-z0-9]+/g, '-');

const config =
  variant === 'preview'
    ? {
        // Installs beside the real app: its own id, name, data folder (src/main/preview.ts) and update feed.
        ...base,
        appId: `${base.appId || pkg.name}.preview`,
        productName: 'Rackd POS Preview',
        // A new version every time, so an installed preview always notices the build.
        extraMetadata: { ...(base.extraMetadata || {}), rackdPreview: true, name: 'rackd-pos-preview', version: `${pkg.version}-preview.${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}` },
        detectUpdateChannel: false,
        directories: { ...(base.directories || {}), output: 'release-preview' },
        nsis: { ...(base.nsis || {}), oneClick: true, allowToChangeInstallationDirectory: false, shortcutName: 'Rackd POS Preview', artifactName: 'Rackd-POS-Preview-Setup.${ext}' },
        publish: { ...base.publish, url: base.publish.url.replace('/pos/production', '/pos-preview/staging') },
      }
    : variant === 'demo'
    ? {
        ...base,
        appId: `${base.appId || pkg.name}.demo`,
        productName: `${base.productName || pkg.name} (Demo)`,
        extraMetadata: { ...(base.extraMetadata || {}), rackdDemo: true },
        nsis: {
          ...(base.nsis || {}),
          shortcutName: `${(base.nsis && base.nsis.shortcutName) || base.productName || pkg.name} (Demo)`,
          artifactName: `${slug}-Demo-Setup-\${version}.\${ext}`,
        },
        
        publish: null,
      }
    : base;

console.log(`Building ${config.productName} [${variant}] from ${projectDir} …`);
builder
  .build({ projectDir, config })
  .then((files) => console.log(`✓ ${config.productName}: ${files.join(', ')}`))
  .catch((err) => { console.error(err); process.exit(1); });
