# Rackd Staff: store submission

Check the current rules on the day you submit. This was last checked on December 25, 2026.

## Facts for the form

| | |
|---|---|
| Name | Rackd Staff |
| Bundle and package id | `net.r4ckd.staff` |
| Category | Business |
| Age | Work app for adults. Google Play target age: 18 and over |
| Privacy policy | https://staff.r4ckd.net/privacy.html |
| Account deletion | In the app under More, Delete account. On the web: https://staff.r4ckd.net/delete-account.html |
| Support | https://staff.r4ckd.net/support.html |
| Texts | `staff/fastlane/metadata` |

These pages must be online, without a sign-in, before you submit.

## Demo sign-ins

Load `supabase/seed/staff_demo.sql` with your own password at the top, then enter these in App Store Connect and the Play Console. Do not write the password in this file.

| Role | Email |
|---|---|
| Employee | employee.demo@r4ckd.net |
| Manager | manager.demo@r4ckd.net |
| Owner | owner.demo@r4ckd.net |

The demo business, "Main Street" and "Lakeside", sells snacks, drinks and phone accessories. It has one finished count, one waiting for answers and one printed sheet.

## Review notes (paste this)

> Rackd Staff is the companion app for people who work at retail businesses that use the Rackd point of sale. It covers timekeeping, scheduling, inventory and team communication. Accounts are created by the employer, so there is no public sign-up. There are no purchases, prices or subscriptions in the app, and customers do not use it.
>
> Sign in with the demo accounts. Employee: clock in and out (Time), hours and estimated pay, schedule and trades, team feed, tax documents. Manager: also Stock, Counts (print a count sheet, enter it, answer the differences), Shrink, Sales audit, Team hours, People. Owner: everything.
>
> Item and category names come from each business's own data. Pay figures are estimates entered by the employer, not payroll. Location is off by default; an employer can turn on one check at clock-in. It is never used in the background.
>
> Users can report a post, block a coworker and delete their account in the app. Managers can hide posts.

If a reviewer asks who the customers are, answer plainly: independent retail stores of several kinds that use the Rackd point of sale, including convenience and specialty stores that sell age-restricted products. The app does not sell, show or advertise those products; a business sees only its own item list.

## Distribution

| Choice | When |
|---|---|
| Public listing, sign-in by invite only (**recommended to start**) | Simple updates, employees find it by name. The review notes explain the sign-in |
| Apple unlisted link | If Apple asks for it, or you do not want it in search |
| Apple Business Manager custom app | One company distributes to its own staff only |

## Apple: privacy answers

Tracking: **no**. Data used for: app functionality only.

| Data | Linked to the person | Why |
|---|---|---|
| Name, email address, user id | Yes | Account |
| Device id (push token) | Yes | Notifications |
| Photos, other user content | Yes | Team feed |
| Other financial info | Yes | Hourly rate and estimates entered by the employer |
| Precise location | Yes | Only if the employer turns the check on. The phone sends the distance to the store, not the position. Declared to be safe |
| Crash data | No | Fixing errors |

The same list is in the privacy manifest (`staff/scripts/native-setup.mjs`). Export compliance: only standard encryption (HTTPS and the system's storage), so the app is exempt (`ITSAppUsesNonExemptEncryption` is false).

## Google Play: Data safety

Collected: name, email address, user ids, other financial info, approximate and precise location (optional), photos (optional), other in-app messages, crash logs, device ids. Shared with others: none. Encrypted in transit: yes. People can ask for deletion: yes, with the web address above. Not used for advertising or analytics.

Other declarations: no ads; app access needs a sign-in (give the demo accounts); not a financial product, not a health app, not a government app; user content is limited to a person's own team, with reporting, blocking and moderation.

Permissions: internet, notifications, camera, biometrics, vibrate or wake for notifications, start after restart (keeps shift reminders), location while in use. Not requested: contacts, calls, text messages, background location, photo library, exact alarms.

## Included packages

React, PDF.js, Capacitor (core, app, push and local notifications, camera, share, filesystem, geolocation, barcode scanner), Aparajita secure storage and biometric authentication, Capacitor Community SQLite. On Android, Google's Firebase Cloud Messaging delivers push. No advertising, analytics or tracking package.

## Testing rule for new Google accounts

A **personal** Play account made after November 13, 2023 must run a closed test with at least 12 people for 14 days in a row before it can publish ([Google](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en)). The rule is written for personal accounts, so an organization account is the better choice. It needs a D-U-N-S number.

## Screenshots to take (demo business only)

1. Time: clocked in, with this pay period
2. Schedule: my week
3. Hours with the estimate and its disclaimer
4. Team feed: announcement with a confirmation
5. Stock: list with Low and Out
6. Sales audit: a day that matches its Z report
7. Counts: entering the Phone accessories count, and the Snacks results

Sizes: the largest iPhone and iPad sizes App Store Connect asks for, Android phone and 10-inch tablet. `SHOTS=<folder> npm run test:e2e` in `staff/` saves draft pictures of each screen.

## Before you submit

- [ ] `npm run check:staff-words` passes on the exact build, and nobody added product names to the demo data
- [ ] Privacy, terms, support and deletion pages open without a sign-in
- [ ] Demo sign-ins work, demo data is fresh (run the seed again)
- [ ] Device test list in `docs/staff-app.md` is filled in
- [ ] No placeholder text, no "beta", every link works
- [ ] Apple: built with the iOS 26 SDK or later; no price, purchase or subscribe text anywhere
- [ ] Apple 1.2: report, block, hide and support contact work. Apple 5.1.1: account deletion works
- [ ] Google: target API 36 or higher, app bundle, Play App Signing on, 16 KB page check passed in CI
- [ ] Google: Data safety, content rating, app access, target audience filled in from this page
- [ ] A lawyer has read the privacy policy and the terms
