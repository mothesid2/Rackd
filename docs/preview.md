# Rackd POS Preview

A separate app for looking at a register build before any store gets it. It installs beside the real POS.

- Own data folder (`%APPDATA%\Rackd POS Preview`) with a sample shop, made on the first start.
- No cloud: the settings are empty and every connection is blocked, except the check for a new preview. Card payments are simulated. Printing works, so a sheet or receipt goes to a real printer if you choose one.
- Sign in with a PIN: Alex Owner 1111, Morgan Manager 2222, Casey Cashier 3333.

## Use

| Command | Does |
|---|---|
| `npm run ship preview` | Builds this folder as it is and sends it to installed previews. No register is touched, no version number changes |
| `npm run ship pos` | Sends the build to the staging channel, then updates the preview too |

Installed previews pick the build up on the next start. First install: `release-preview/Rackd-POS-Preview-Setup.exe`.

To start over with fresh sample data, close the preview and delete its data folder.

Not covered, because it needs the cloud: online orders, reports across stores, sync between registers, activation.

Code: `src/main/preview.ts`, `src/main/previewData.ts`. Test: `npx electron scripts/tests/preview.js`.
