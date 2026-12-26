# Counts and shrink

## How a count works

1. **Print.** On the register: Merchandise, Categories, Print next to Rename. Also under Merchandise, Counts and Shrink, in both portals, and in the staff app under More, Counts. Each sheet is made from the stock of that moment.
2. **Count on paper.** The sheet shows vendor, item and pack size. It never shows an expected quantity, cost or price.
3. **Enter.** A manager scans the code on the sheet or opens the count from the list. The order on screen is the order on paper. Numbers are saved one by one. Expected numbers appear only after Submit for review.
4. **Answer.** Every item that is off, even by one unit, asks: update system inventory to the counted number? Yes sets the stock to the count, plus or minus whatever was sold or received after the item was counted. No changes nothing. Both are logged with name, time and device.

A recount replaces the count; both stay on file. Items without a number are left alone. A cancelled count changes nothing, and a count cannot be cancelled after the first Yes.

## Who may do what

| Permission | Allows | Managers by default |
|---|---|---|
| `run_inventory_count` | Print sheets, enter and submit counts | Yes |
| `view_variance` | See results | Yes |
| `approve_count` | Answer Yes or No | Yes |
| `view_shrink` | The shrink page | Yes |

Employees hold none of these. The owner changes them in the Owner Console, Team and schedule, Permissions. The cloud functions and the register's own handlers check them, not only the screens.

## Shrink

Shrink is approved count corrections plus stock removed on the register with one of these reasons: damaged, expired, theft, write-off, vendor shortage. Other stock changes are ordinary movements and are not shrink. Losses are positive; overages are taken off. The percentage is of net sales. All screens use `summarizeShrink` in `src/shared/counts.ts`.

Owners set limits per category under Limits and reasons. The first time a category passes its limit in a month, everyone who may see shrink gets one notification.

## Without a connection

- The register does everything offline and syncs later. A count made on one register reaches the others when both are online.
- The phone enters counts, submits, and answers results it has already loaded. Making a sheet and seeing results for the first time need a connection.
- An item of a count is applied once, no matter how many devices answer it: the count item's id is also the id of the stock movement.

## Limits

- Items with variants are not on sheets, because variant stock is kept only on the register. The sheet dialog names them.
- The register has no shelf, bin or discontinued field, so sheets sort by vendor and name, and there is no option for discontinued items.
- Two devices that answer the same item differently while both are offline: a Yes that was applied stands, and both answers stay on file.
- Theft and other reasons never name a person.
