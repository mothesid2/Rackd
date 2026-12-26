# Rackd Staff: build, run and release

Rackd Staff is the app for people who work at a store: clock in and out, hours, schedule, team feed, and for managers stock, sales audit, hours and approvals. Customers do not use it. It lives in `staff/` and runs as a website (PWA), an iPhone app and an Android app from the same code.

## Parts

| Where | What |
|---|---|
| `staff/src` | Screens (React), the clock queue, the session |
| `staff/src/native` | One `Native` interface with a browser version (`web.ts`) and a phone version (`device.ts`). Screens never ask which platform they run on |
| `supabase/migrations/104`, `105` (and `106` for counts) | Tables, row rules and every function the app calls |
| `supabase/functions/staff-app` | Sign-in, invites, documents, photos, account deletion, push |
| `src/shared` | Pay, permissions, sales and stock rules used by the register, portals and app |
| `shared-ui/team-panel.js` | The Team tab of the Manager Portal and the Owner Console |
| `shared-ui/counts-panel.js` | Counts and shrink on the register and in both portals. See `docs/counts.md` |

## Run it here

```
cd staff && npm ci
npm run dev          # http://localhost:3120, in-memory database with the demo business
npm test             # phone layer on both platforms (stand-in plugins), clock queue, session
npm run test:e2e     # the app and the Team panel in a browser against the real cloud functions
npm run typecheck
```

Demo sign-ins on this computer: `employee.demo@r4ckd.net`, `manager.demo@r4ckd.net`, `owner.demo@r4ckd.net`, password `demo password`.

## Supported versions

| | Lowest | Built against |
|---|---|---|
| iPhone | iOS 16 | iOS 26 SDK or later. Capacitor 9 needs Xcode 27 or later |
| Android | 8.0 (API 26) | compile and target API 37 (Google Play asks for 36 or higher since August 31, 2026) |
| Browser | Chrome 110, Safari 16 | Web push on iPhone works only after "Add to Home Screen" |

Sources: [Capacitor 9 update guide](https://capacitorjs.com/docs/updating/9-0), [Apple upcoming requirements](https://developer.apple.com/news/upcoming-requirements/), [Google Play target API](https://support.google.com/googleplay/android-developer/answer/11926878?hl=en). Check them again before each release.

## Put it in service

1. Apply migrations 103, 104, 105 (and 106) with the matching `supabase/deploy-NNN.sql`. Do this **before** installing the register version that belongs to them.
2. Create two private storage buckets if migration 105 could not: `tax-documents` and `team-photos`.
3. Deploy the function: `supabase functions deploy staff-app --no-verify-jwt`. It checks its own tokens.
4. Set its secrets:

| Secret | For |
|---|---|
| `JWT_SECRET` | The project's JWT secret, the same one the other functions use |
| `STAFF_APP_URL` | `https://staff.r4ckd.net` |
| `STAFF_CRON_KEY` | Any long random text; the scheduler sends it as `x-cron-key` |
| `RESEND_API_KEY` | Sign-in links by email |
| `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` | iPhone push. `APNS_BUNDLE_ID` is `net.r4ckd.staff` |
| `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` | Android push |
| `STAFF_VAPID_PUBLIC`, `STAFF_VAPID_PRIVATE`, `STAFF_VAPID_SUBJECT` | Browser push |

5. Call the function every minute with `{"action":"cron"}` and the `x-cron-key` header (a Supabase scheduled job). It sends waiting notifications, shift reminders, daily summaries and cleans up.
6. Copy `staff/config.example.js` to `staff/config.js`, fill in the public values, run `npm run build` and host `staff/dist` at `staff.r4ckd.net`. Set `APPLE_TEAM_ID` and `ANDROID_CERT_SHA256` for that build so links open the installed app.
7. Demo business for store reviewers: set a password at the top of `supabase/seed/staff_demo.sql` and run it. Running it again resets the demo.

## Phone builds

The `ios/` and `android/` projects are generated, not stored: `npm run build && npx cap add ios && npx cap add android && npm run native:setup`. `scripts/native-setup.mjs` holds every native change (permissions and their texts, push, links, privacy manifest, icons, versions). It stops when a Capacitor update changes the template it edits.

`.github/workflows/staff-app.yml` runs all tests, checks the wording, builds both phones and starts each app on a simulator or emulator. Run it by hand with **release** to make signed builds for TestFlight and the Play internal track. Nothing is submitted for review.

Secrets for signed builds (GitHub environment `stores`): `APPLE_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_CONTENT` (base64), `MATCH_GIT_URL`, `MATCH_PASSWORD`, `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `PLAY_JSON`, `GOOGLE_SERVICES_JSON`, `STAFF_CONFIG_JS`.

## Real-device test list

Automatic tests cannot cover these. Run them on an iPhone (oldest and newest iOS you support), an iPad, and two Android phones (one on Android 8 to 10, one on the newest).

| Check | iPhone | iPad | Android old | Android new |
|---|---|---|---|---|
| Sign in with password, invite code, email link opens the app | | | | |
| Clock in, airplane mode, break, close the app, reopen, go online: each event arrives once | | | | |
| Face ID or fingerprint, then passcode instead, before pay and documents | | | | |
| Scan a barcode; refuse the camera, type it instead | | | | |
| Scan a count sheet with the camera app and in the app: the right count opens | | | | |
| Enter a count in airplane mode, close the app, reopen, go online: stock changes once | | | | |
| Print or share a count sheet to a real printer | | | | |
| Take and pick a photo for the feed | | | | |
| Push arrives for a shift, low stock and a post; tapping opens the right screen | | | | |
| Android: the channels Shifts, Stock alerts, Team feed can be switched off one by one | n/a | n/a | | |
| Refuse notifications: the inbox still works | | | | |
| Shift reminder arrives with the app closed | | | | |
| Tax document opens inside the app; Share only when the owner allows it | | | | |
| Largest text size, VoiceOver or TalkBack, dark mode, landscape on tablet | | | | |
| Back gesture and Android back button | | | | |
| Cold start in under 3 seconds | | | | |

## Good to know

- Pay and tax documents ask for a password or the phone's own check every time, valid for about 9 minutes, and are never kept on the phone.
- Tokens are in the Keychain or Keystore-backed storage. The local database (time, schedule, stock names, and for managers count results with costs) is not encrypted by the app and is left out of Android backups.
- Crash details go to the function's log without names, emails or addresses. No analytics or crash service is included.
- Work weeks for overtime start on the weekday of the pay period's first day. For semimonthly and monthly pay they start on Monday. A shift past midnight counts for each day it touches.
