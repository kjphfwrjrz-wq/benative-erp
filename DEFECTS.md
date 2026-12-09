# Defect table

Working list of what was wrong, what it says now, and how it was verified.
Only rows marked **verified** have been checked against the running app or the
database. Anything unverified says so.

| # | Screen / area | What it said or did | Now | Verified how |
| --- | --- | --- | --- | --- |
| 1 | Sign-in | The password hash was read once at boot and cached, so a password changed anywhere except inside the running app was silently ignored and sign-in kept failing | The hash is read from the database on every sign-in attempt, with the boot copy used only if the database cannot be reached | Code reviewed and deployed (`6998da1`); a successful sign-in with a newly set password is **not yet verified** because the vault blocked the browser fill on the app address pending one site approval |
| 2 | Language switch | The toggle in the top bar flipped only its own label. `language` is read in four places and no label uses it | Unchanged so far: the pass is designed, not built | Code review. This is a dead control and the clearest remaining violation of "every control works" |
| 3 | Backups | The nightly dump carried 12 tables; `offsite_deliveries` and `system_backups` were absent, so a restore would come back with a blank Backups screen | The dump carries 14 tables: `offsite_deliveries` with rows, `system_backups` as a record only (no payload) | Downloaded from the app from outside (`/api/offsite/dump.sql.gz`, 51,725 bytes, `application/gzip`), 14 `CREATE TABLE` statements, then restored in one transaction into a scratch schema: all 14 tables matched, rollback left no schema |
| 4 | Backups (my own error, recorded for honesty) | A first check reported the dump endpoint returning HTML instead of gzip | Not a defect: the test called `/api/offsite/dump`, which is not a route, so the app answered with its SPA page and a 200 | The real route `/api/offsite/dump.sql.gz` returns `application/gzip` |
| 5 | Courier | Two closings were labelled December that belong to November (`cl-10-12-11`, `cl-12-11`) | Period corrected to November; a sweep now checks every closing by the rule that a closing is December only if its own label ends in `.12` | Database: wrong-period rows = 0; November 17 closings / 183,485, December 1 / 17,760 |
| 6 | Orders | The screen opened on an all-dates range and a reset could widen it into the earlier period | Opens on 1 November, and the only reset returns to 1 November | Deployed bundle contains the 1 November literal and no earlier-month literal |
| 7 | Overview / report | Totals did not say whether shipping was included, so the app's number disagreed with Shopify's | "Items total, shipping excluded" stated on Orders and in the owner report in Arabic | Deployed bundle; owner report source |
| 8 | Batches | Screen could not show orders per batch | Still true, and it is a data gap rather than a bug: 0 of 320 orders carry a batch number | Database counts |
| 9 | Signed-in screens (all) | No visual pass has ever been done: layout, RTL, tap targets and counts have not been seen by a person or a screenshot | Unverified | Blocked: the vault needs one approval to type the password on the app address. Scheduled for the next run |
| 10 | Arabic pass | The app's labels are English while the owner report is Arabic | Unverified / not started in code | The translation table is drafted (about 250 strings, Sameh's own vocabulary) but nothing is wired yet, and shipping a half-translated screen would be worse than the current state |

## Standing rules this table is checked against

- One source of truth per fact; a status line that contradicts the data below
  it is a defect.
- Every control works, or it is not in the menu.
- Every sum is re-checked before it is shown.
- Nothing marked verified until it has been seen working.
