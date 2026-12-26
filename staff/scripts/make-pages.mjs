// Writes the public pages (privacy, terms, account deletion, support) into public/. Run after changing the text: node scripts/make-pages.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const out = join(dirname(fileURLToPath(import.meta.url)), '../public'), MAIL = '<a href="mailto:support@r4ckd.net">support@r4ckd.net</a>';
const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} | Rackd Staff</title><link rel="icon" href="/icons/icon-192.png">
<style>:root{color-scheme:light dark}body{max-width:42rem;margin:0 auto;padding:2rem 1.25rem 4rem;font:1rem/1.6 system-ui,sans-serif}h1{line-height:1.2}h2{margin-top:2rem;font-size:1.15rem}nav a{margin-right:1rem}</style></head>
<body><nav><a href="/">Rackd Staff</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a><a href="/delete-account.html">Delete account</a><a href="/support.html">Support</a></nav>
<h1>${title}</h1>
${body}
</body></html>
`;
const pages = {
  privacy: page('Privacy policy', `<p>Last updated December 25, 2026. This policy covers the Rackd Staff app and website. Rackd Staff is used by employees, managers and owners of retail businesses. Your employer decides who gets an account and is responsible for your employment records. Rackd stores and processes them on your employer's behalf.</p>
<h2>What is stored</h2><ul><li><b>Your account:</b> name, work email address, role and a protected form of your password.</li><li><b>Your work records:</b> clock-in, clock-out and break times, the store, changes made to them and by whom, shifts and shift trades.</li><li><b>Pay details your employer enters:</b> hourly rate, worker type, overtime rule and estimated deductions.</li><li><b>Tax documents your employer uploads,</b> such as a W-2 or 1099, and a record of each time one is opened.</li><li><b>What you share with your team:</b> posts, photos, replies and reports.</li><li><b>Your device:</b> the address used to send you notifications, if you turn them on.</li><li><b>Crash details:</b> where in the app an error happened. Personal details are removed first and the report is not linked to you.</li></ul>
<h2>Location</h2><p>Location is off unless your employer turns on the clock-in check. Then the app looks once, when you clock in, at how far you are from the store. Only the distance is sent, not your position. The app never follows you and never uses location in the background. You can say no and still clock in.</p>
<h2>Camera, photos, Face ID and fingerprint</h2><p>The camera scans barcodes and takes photos you choose to share. The app only receives the photos you pick. Face ID, Touch ID and fingerprint checks happen on your phone; the app only learns whether the check passed.</p>
<h2>Who can see it</h2><p>You see your own records. Managers see hours, schedules and team posts. Pay rates and worker type are visible only to the owner and people the owner has chosen. A tax document can be opened only by the employee it belongs to and the owner. Other businesses can never see your data.</p>
<h2>What is not done</h2><p>There are no ads and no tracking. Data is not sold and is not used for marketing.</p>
<h2>Service providers</h2><p>Data is stored with Supabase. Emails are sent with Resend. Notifications travel through Apple, Google or your browser's notification service.</p>
<h2>How long it is kept</h2><p>When you leave, your sign-in is turned off and your work and pay records are kept for the period your employer sets, four years unless they change it. After that they can be deleted. Your employer may have to keep some records longer by law.</p>
<h2>Your choices</h2><p>You can turn off notifications, report a post, block a coworker and <a href="/delete-account.html">delete your account</a>. To see or correct your records, ask your employer or write to ${MAIL}. The app is meant for people at work and not for children.</p>`),
  terms: page('Terms of use', `<p>Last updated December 25, 2026.</p>
<h2>What Rackd Staff is for</h2><p>Rackd Staff is an inventory, timekeeping, scheduling and team communication app for retail businesses. Your employer gives you access and can end it. There is nothing to buy in the app.</p>
<h2>Estimates are not payroll</h2><p>Hours, gross pay, deductions and net pay shown in the app are estimates. They are not a pay statement, not payroll and not tax advice. Rackd is not a payroll provider or a tax adviser. Your pay statement from your employer is what counts. Tell your employer if a time entry looks wrong.</p>
<h2>Tax documents</h2><p>Your employer creates and uploads tax documents. Rackd stores them and does not check or prepare them.</p>
<h2>Using it fairly</h2><p>Clock in and out only for yourself. Do not share your sign-in. Posts must not be abusive, hateful, sexual, threatening or illegal, and must not share other people's private information. There is no tolerance for abuse: use Report on a post and a manager will review it. Posts can be hidden and accounts turned off. You can also write to ${MAIL}.</p>
<h2>Availability</h2><p>The app works without a connection for clocking in and sends the event later. Your employer may correct time entries. Each correction keeps its reason and is marked for you to see.</p>`),
  'delete-account': page('Delete your account', `<p>You can delete your Rackd Staff account yourself, in the app or here on the web.</p>
<ol><li><a href="/settings/delete">Sign in and open Delete account</a>. In the phone app, go to More, then Delete account.</li><li>Read what is removed and what your employer keeps.</li><li>Enter your password and confirm.</li></ol>
<p>Cannot sign in? Write to ${MAIL} from the email address of your account and ask for deletion. We answer within 30 days.</p>
<h2>What is deleted</h2><p>Your sign-in, email address, password, devices, notification settings, inbox and your posts and photos in the team feed. This happens right away.</p>
<h2>What is kept</h2><p>Time entries, pay details and tax documents are business records of your employer. They are kept for the period your employer sets, four years unless they change it, and can then be deleted.</p>`),
  support: page('Support', `<p>Write to ${MAIL}. Tell us the name of your business and what you were doing. Never send your password.</p>
<h2>Common questions</h2><p><b>I have no account.</b> Accounts are set up by your employer. Ask your manager for an invite code.</p><p><b>I forgot my password.</b> On the sign-in screen choose “Email me a sign-in link”.</p><p><b>My hours are wrong.</b> Ask your manager. They can correct an entry with a reason, and you will see that it was edited.</p><p><b>Someone posted something that is not okay.</b> Open the options on the post and choose Report. You can also block a coworker.</p>`),
};
for (const [n, html] of Object.entries(pages)) writeFileSync(join(out, `${n}.html`), html);
