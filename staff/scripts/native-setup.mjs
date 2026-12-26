// Turns the projects made by `npx cap add ios` / `npx cap add android` into the Rackd Staff projects: permissions and their reasons, push,
// links, privacy manifest, icons and versions. The projects are generated in every build and are not kept in git, so this file is the source.
//   node scripts/native-setup.mjs            changes ios/ and android/ (whichever exist). Running it twice changes nothing more.
// STAFF_DOMAIN (default staff.r4ckd.net), BUILD_NUMBER (default 1), APPLE_TEAM_ID (optional) come from the environment.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REASONS = {
  NSCameraUsageDescription: 'Rackd Staff uses the camera to scan item barcodes and to take photos you choose to share with your team.',
  NSPhotoLibraryUsageDescription: 'Rackd Staff lets you pick a photo to share with your team.',
  NSFaceIDUsageDescription: 'Rackd Staff uses Face ID to keep your pay details and tax documents private.',
  NSLocationWhenInUseUsageDescription: 'If your employer turned this on, Rackd Staff checks once, when you clock in, whether you are near the store.',
};
/** Replaces text that has to be there exactly once, unless the change is already in. */
function swap(text, from, to, done = to) {
  if (text.includes(done)) return text;
  if (text.split(from).length !== 2) throw new Error(`The native project template changed; expected once: ${from.slice(0, 80)}`);
  return text.replace(from, () => to);
}
export function infoPlist(s) {
  const add = Object.entries(REASONS).map(([k, v]) => `\t<key>${k}</key>\n\t<string>${v}</string>\n`).join('') + '\t<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>\n';
  s = s.replace(/(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*/, '$1Rackd Staff');
  s = s.replace('<string>armv7</string>', '<string>arm64</string>');
  return s.includes('NSFaceIDUsageDescription') ? s : swap(s, '\t<key>LSRequiresIPhoneOS</key>', add + '\t<key>LSRequiresIPhoneOS</key>');
}
export const appDelegate = (s) => swap(s, '    func application(\n        _ application: UIApplication,\n        configurationForConnecting', `    // Push: hand the device token to the app
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func application(\n        _ application: UIApplication,\n        configurationForConnecting`, 'capacitorDidRegisterForRemoteNotifications');
export const capacitorView = (s) => swap(swap(s, '        CAPBridgeViewController()\n', '        StaffViewController()\n'), 'public struct CapacitorView', `// Swipe from the left edge goes back, as in other apps
class StaffViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        webView?.allowsBackForwardNavigationGestures = true
    }
}

public struct CapacitorView`, 'class StaffViewController');
export const entitlements = (domain) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
\t<key>aps-environment</key><string>production</string>
\t<key>com.apple.developer.associated-domains</key><array><string>applinks:${domain}</string></array>
</dict></plist>
`;
const collected = (type, purpose = 'NSPrivacyCollectedDataTypePurposeAppFunctionality') => `\t\t<dict><key>NSPrivacyCollectedDataType</key><string>${type}</string><key>NSPrivacyCollectedDataTypeLinked</key><true/><key>NSPrivacyCollectedDataTypeTracking</key><false/><key>NSPrivacyCollectedDataTypePurposes</key><array><string>${purpose}</string></array></dict>\n`;
const reason = (api, code) => `\t\t<dict><key>NSPrivacyAccessedAPIType</key><string>${api}</string><key>NSPrivacyAccessedAPITypeReasons</key><array><string>${code}</string></array></dict>\n`;
/** No tracking. The list matches the privacy answers in docs/store-review.md. */
export const PRIVACY = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
\t<key>NSPrivacyTracking</key><false/>
\t<key>NSPrivacyTrackingDomains</key><array/>
\t<key>NSPrivacyCollectedDataTypes</key><array>
${['Name', 'EmailAddress', 'PhotosorVideos', 'OtherUserContent', 'UserID', 'DeviceID', 'OtherFinancialInfo', 'PreciseLocation'].map((t) => collected('NSPrivacyCollectedDataType' + t)).join('')}\t\t<dict><key>NSPrivacyCollectedDataType</key><string>NSPrivacyCollectedDataTypeCrashData</string><key>NSPrivacyCollectedDataTypeLinked</key><false/><key>NSPrivacyCollectedDataTypeTracking</key><false/><key>NSPrivacyCollectedDataTypePurposes</key><array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality</string></array></dict>
\t</array>
\t<key>NSPrivacyAccessedAPITypes</key><array>
${reason('NSPrivacyAccessedAPICategoryFileTimestamp', 'C617.1')}${reason('NSPrivacyAccessedAPICategoryUserDefaults', 'CA92.1')}\t</array>
</dict></plist>
`;
export function pbxproj(s, version, build, team) {
  const A = 'AD00000000000000000000A1', B = 'AD00000000000000000000A2';
  if (!s.includes('PrivacyInfo.xcprivacy')) {
    s = swap(s, '/* Begin PBXBuildFile section */\n', `/* Begin PBXBuildFile section */\n\t\t${A} /* PrivacyInfo.xcprivacy in Resources */ = {isa = PBXBuildFile; fileRef = ${B} /* PrivacyInfo.xcprivacy */; };\n`);
    s = swap(s, '/* Begin PBXFileReference section */\n', `/* Begin PBXFileReference section */\n\t\t${B} /* PrivacyInfo.xcprivacy */ = {isa = PBXFileReference; lastKnownFileType = text.xml; path = PrivacyInfo.xcprivacy; sourceTree = "<group>"; };\n`);
    s = s.replace(/(\t+)(\w{24} \/\* Assets\.xcassets \*\/,\n)/, `$1$2$1${B} /* PrivacyInfo.xcprivacy */,\n`).replace(/(\t+)(\w{24} \/\* Assets\.xcassets in Resources \*\/,\n)/, `$1$2$1${A} /* PrivacyInfo.xcprivacy in Resources */,\n`);
  }
  if (!s.includes('CODE_SIGN_ENTITLEMENTS')) s = s.replace(/(\t+)(MARKETING_VERSION = [^;]+;\n)/g, `$1CODE_SIGN_ENTITLEMENTS = App/App.entitlements;\n$1$2`);
  s = s.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`).replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${build};`);
  return team && !s.includes('DEVELOPMENT_TEAM') ? s.replace(/(\t+)(MARKETING_VERSION = [^;]+;\n)/g, `$1DEVELOPMENT_TEAM = ${team};\n$1$2`) : s;
}
export function manifest(s, domain) {
  s = s.replace('android:allowBackup="true"', 'android:allowBackup="false"');       // time and schedule data stays out of cloud backups
  if (!s.includes('xmlns:tools')) s = s.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ');
  s = swap(s, '                <category android:name="android.intent.category.LAUNCHER" />\n            </intent-filter>\n', `                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${domain}" />
            </intent-filter>
`, 'android:autoVerify');
  return swap(s, '    <uses-permission android:name="android.permission.INTERNET" />\n', `    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.USE_BIOMETRIC" />
    <!-- One check at clock-in, only when the employer turned it on. Never in the background. -->
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" tools:node="remove" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.location.gps" android:required="false" />
`, 'android.permission.USE_BIOMETRIC');
}
export function gradle(s, version, build) {
  s = s.replace(/versionCode \d+/, `versionCode ${build}`).replace(/versionName "[^"]*"/, `versionName "${version}"`);
  return swap(s, '    buildTypes {\n        release {\n', `    signingConfigs {
        release {
            // The upload key comes from the build machine's secrets; without it the bundle is left unsigned
            if (System.getenv("ANDROID_KEYSTORE")) {
                storeFile file(System.getenv("ANDROID_KEYSTORE"))
                storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            if (System.getenv("ANDROID_KEYSTORE")) { signingConfig = signingConfigs.release }
`, 'signingConfigs {');
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..'), domain = process.env.STAFF_DOMAIN || 'staff.r4ckd.net', build = Number(process.env.BUILD_NUMBER || 1), { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const change = (f, fn) => { const p = join(root, f), s = readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); writeFileSync(p, fn(s)); };
  const sharp = createRequire(join(root, '../packages/pwa/package.json'))('sharp'), mark = join(root, 'public/icons/mark.svg');
  const icon = (size, file, inner = 0.76, bg = '#16191d') => sharp(mark, { density: 600 }).resize(Math.round(size * inner)).toBuffer().then((m) => sharp({ create: { width: size, height: size, channels: 4, background: bg } }).composite([{ input: m, gravity: 'center' }]).flatten({ background: bg }).png().toFile(join(root, file)));
  if (existsSync(join(root, 'ios'))) {
    change('ios/App/App/Info.plist', infoPlist); change('ios/App/App/AppDelegate.swift', appDelegate); change('ios/App/App/CapacitorView.swift', capacitorView);
    writeFileSync(join(root, 'ios/App/App/App.entitlements'), entitlements(domain)); writeFileSync(join(root, 'ios/App/App/PrivacyInfo.xcprivacy'), PRIVACY);
    change('ios/App/App.xcodeproj/project.pbxproj', (s) => pbxproj(s, version, build, process.env.APPLE_TEAM_ID));
    await icon(1024, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png', 1);
    for (const n of ['', '-1', '-2']) await icon(2732, `ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732${n}.png`, 0.16, '#f3f4f2');
    console.log('iPhone project ready');
  }
  if (existsSync(join(root, 'android'))) {
    change('android/app/src/main/AndroidManifest.xml', (s) => manifest(s, domain)); change('android/app/build.gradle', (s) => gradle(s, version, build));
    const res = 'android/app/src/main/res';
    for (const [d, px] of [['mdpi', 48], ['hdpi', 72], ['xhdpi', 96], ['xxhdpi', 144], ['xxxhdpi', 192]]) { await icon(px, `${res}/mipmap-${d}/ic_launcher.png`, 1); await icon(px, `${res}/mipmap-${d}/ic_launcher_round.png`, 1); await icon(px * 2.25, `${res}/mipmap-${d}/ic_launcher_foreground.png`, 0.62); }
    mkdirSync(join(root, res, 'values'), { recursive: true });
    writeFileSync(join(root, res, 'values/ic_launcher_background.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#16191D</color>\n</resources>\n');
    for (const o of ['port', 'land']) for (const [d, w, h] of [['mdpi', 320, 480], ['hdpi', 480, 800], ['xhdpi', 720, 1280], ['xxhdpi', 960, 1600], ['xxxhdpi', 1280, 1920]]) {
      const [x, y] = o === 'port' ? [w, h] : [h, w], m = await sharp(mark, { density: 600 }).resize(Math.round(w * 0.24)).toBuffer();
      await sharp({ create: { width: x, height: y, channels: 4, background: '#f3f4f2' } }).composite([{ input: m, gravity: 'center' }]).png().toFile(join(root, res, `drawable-${o}-${d}/splash.png`));
    }
    console.log('Android project ready');
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
