# Parts A, B, C: pack conversion, staff app and time clock, count sheets and shrink

Date: 2026-12-25. Branch `feature/parts-a-b-c`, cut from `feature/pwa` at 3625941.
Order: A, then B (uses A's pack display), then C (uses A's pack entry and B's roles, app shell and push). One commit per part.

## 1. What exists, and where the request differs from the code

| Request assumes | What is in the code | What we do |
|---|---|---|
| Cycle counts, blind counts, shrink and variance from "Prompt 5" | Not on any local or remote branch | Part C builds them. There is one shrink calculation, in Part C |
| Purchase orders | None. Receiving is `invoices` + `invoice_items` | Receiving lines take pack + quantity. The reorder report shows pack counts |
| Transfers between locations | None | Not invented. Pack entry is in receiving, adjustments, counts and returns |
| Rename button on each category row | Rename is in the detail panel header; rows have none | Print goes beside Rename in the header, and on each row |
| `Start count` | None | Added next to Print; it opens the count list |
| `time_entries` | `time_clock` / `time_clock_cloud` already hold punches | Those tables are extended. No second punch table |
| Employee / Manager / Owner | Roles are `cashier` / `manager` / `admin` | Employee = cashier, Owner = admin (plus the Owner Console token) |

Facts that shape the design:

- Products are matched across registers by **barcode**, not by id. Everything new that syncs is keyed by barcode + its own uid.
- Stock converges through the sum of `stock_movements_cloud` per barcode. A movement uid is applied once.
- Location is in the JWT; `current_location_id()` null means all locations of the tenant.
- A register with an app version newer than the cloud schema must keep selling: new columns are sent only when they are used.

## 2. Decisions taken conservatively

1. A pack sale is stored with `qty` in **base units**, `unit_price = line_total / qty`, and `pack_*` columns beside it. Existing reports, cost of goods, sales velocity and rebate files then need no change.
2. Pack price wins. A pack-priced line gets no quantity break and no store group promo. Manufacturer rebates still apply, on base units.
3. Costing stays last-cost: `products.cost = pack cost / units_per_pack`, 4 decimals.
4. `transaction_items` keep a link to the original line so a unit line and a case line of the same item refund separately.
5. Staff app sessions use a new token `kind = 'staff'`. A restrictive policy denies that kind on every existing tenant table; it only reaches data through `sa_*` security-definer functions that check the permission.
6. Pay, worker type and tax documents live in their own tables. `employees_cloud` is readable by manager tokens, so nothing sensitive goes there.
7. Sensitive permission keys are never auto-granted to managers, and only an owner can grant them (database trigger, not only UI).
8. Shrink sign: loss is positive "shrink", overage is negative; net = short - over.
9. Employees never receive expected quantities: the count RPCs omit the field rather than hiding it in the UI.
10. The POS works offline: it posts its own count adjustments locally and syncs them. The staff app sends an answer with a uid; the server posts the movement once.

## 3. Shared logic (`src/shared/`)

Pure TypeScript with no Electron or DOM import, compiled by the root `tsconfig`, imported by the staff app, and emitted as `rackd-core.js` for the plain HTML pages by `scripts/build-core-browser.js`. A test fails if the emitted file is stale.

- `packs.ts`: `validatePacks`, `toBaseUnits`, `splitUnits`, `formatStock`, `packLine`, `unitCostFromPack`, `packsToOrder`, `applyQtyBreak`, `resolveBarcode`
- `permissions.ts`: keys, role defaults, sensitive set, `can(role, grants, key)`
- `pay.ts`: `payPeriodFor`, `entryMinutes`, `summarize`, `estimatePay`
- `counts.ts`: `buildSheet`, `expectedAtEntry`, `variance`, `adjustmentDelta`, `summarizeShrink`
- `contract.ts`: the column lists the POS and the staff app both rely on, with a version number. The contract test compares them with the migrations.

## 4. Part A: pack conversion

Local migration 024, cloud migration 103.

- `product_packs` (uid, barcode of product, name, units_per_pack >= 2, pack barcode, cost, price, is_default_receiving, is_sellable, sort_order), `product_qty_breaks`; pack columns on `stock_movements`, `invoice_items`, `transaction_items`.
- Database rules: whole numbers, one default receiving pack per product, a pack barcode unique in the business and not equal to a product barcode, a pack made of smaller packs must equal inner quantity x inner size.
- `src/main/packs.ts` (data access) and `src/main/ipc/packs.ts` (handlers): list, save, delete (reports history first), CSV import, barcode label.
- `products:getByBarcode`: product barcode, then variant, then pack; a pack match returns `pack`.
- Screens: receive invoice (pack picker, cases + loose, live conversion, cost change flag), checkout, inventory (stock text, pack structure column, pack editor), reorder (packs rounded up), adjust stock, receipts, customer display.
- Portals: pack editor, CSV import, pack structure column. Storefront: a sellable pack can be listed as its own item.
- Tests: receiving, carton sale, rebate units, tax, barcode order, integers only, sync replay, refund of mixed lines, RLS.

## 5. Part B: staff app and time clock

Local migration 025, cloud migrations 104 (identity, time, pay) and 105 (schedule, feed, alerts, documents, sales days, push).

- **Server:** `staff_accounts`, `staff_invites`, `employee_pay`, `staff_settings`, `time_breaks`, `time_entry_edits` (append-only), `shifts`, `shift_trades`, `feed_*`, `tax_documents`, `tax_document_access`, `stock_alerts`, `staff_inbox`, `staff_devices`, `daily_sales_summary`. Edge function `staff-app` handles sign-in, invites, magic links, refresh, signed document links, push sending and account deletion.
- **App:** `staff/`, React + esbuild like `manage/`, Capacitor config and native plugins behind `staff/src/native` (one interface; native and web implementations).
- **POS:** clock with breaks, clock from the lock screen, manager edits with a reason, threshold events, daily sales rows, sync status.
- **Portals:** pay and worker type, invites, permission matrix, documents, schedule, edit audit, hours CSV.
- **Store safety:** `scripts/check-banned-words.js` runs on the built app and listing files, and in CI. `docs/store-review.md`, `docs/staff-app.md`.
- Tests: permission matrix per function, double clock-in, edit reason, overtime, period boundaries, offline replay, alert de-duplication, trade conflicts, link expiry, RLS by business and role.

## 6. Part C: count sheets, count entry, shrink

Local migration 026, cloud migration 106.

- `count_sessions`, `count_session_items`, `count_entries`, `count_adjustments`, `count_reviews` (audit of every answer), `shrink_settings`.
- Sheet built by one HTML builder in `src/shared` used by POS and app. The builder's input type has no quantity, cost or price field, so they cannot be printed.
- Entry, review and answers in the POS and the staff app. Expected = snapshot + movements after the snapshot and before entry. Yes sets on hand to counted + movements since entry. Applying is keyed by (session, product) and happens once.
- Shrink: one summary function used by POS, both portals and the app, from count adjustments and coded manual adjustments.
- Tests: sheet content, order, page breaks, offline, QR, variance with sales during count, exactly once, permissions, RLS, totals equal the sum of adjustments. A rendered three-vendor sheet is checked by eye.

## 7. Verification per part

`npm test`, `npm run test:sql`, package typechecks and unit tests, and a run of the changed screens. Native builds need Xcode and the Android SDK, which this machine does not have; that work is prepared and listed as untested in the final report.

## 8. Rollback

Local migrations have `down()`. Cloud migrations 103 to 106 each have `supabase/down/NNN_down.sql`. Nothing here is deployed by this branch.
