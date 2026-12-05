# SR Fitness: gym management

Runs on the gym's Windows PC. Members, trainers, memberships, renewals,
payments, receipts and attendance history, built on the gym's existing
`gym.db` (3,946 members, 172,261 check-ins, 12,583 payments).

| Phase | Status |
|---|---|
| 1. Database audit and migration | Done: see [docs/phase-1-findings.md](docs/phase-1-findings.md) |
| 2. Core: sign-in and roles, dashboard, members, trainers, renewals, payments, receipts | Done |
| 3. QR check-in and Mantra MFS100 fingerprint | Not started. Members already have QR codes; scanning comes next |
| 4. WhatsApp reminders | Not started |
| 5. QA on the gym PC | Not started |

> **Privacy.** This repository is public. Never commit `gym.db`, anything in
> `data/`, or exports. `.gitignore` blocks them; don't override it.

## Install on the gym PC (Windows 10/11)

1. Install **Node.js 22 LTS** from nodejs.org (tick “Automatically install the necessary tools” if asked).
2. Download this repository and unzip it, e.g. to `C:\SRFitness`.
3. Open **PowerShell** in that folder and run:

   ```powershell
   npm install
   ```

4. Close the old gym app, then import the current database (the original file is only read, never changed):

   ```powershell
   npm run import -- "C:\path\to\gym.db"
   ```

   The import backs up the source (checking its SHA-256), migrates a copy,
   checks every row against the source, and installs it as
   `data\srfitness.db` only if every check passes. It prints each check.

5. Start the app:

   ```powershell
   npm start
   ```

6. Open **http://localhost:3000** on the same PC. The first visit asks you to
   create the owner account; this only works on the PC itself.

### Switch-over day

If the old app was used after you first imported, import again on the day
you switch: `npm run import -- "C:\path\to\gym.db" --replace`. The existing
`data\srfitness.db` is backed up first. Re-importing is refused once anyone
has registered members or recorded payments in the new app, because those
would be lost.

## Daily use

- **Register member:** name, mobile, plan, payment: one form. Part payments
  leave a balance that shows under **Payment due**.
- **Renew:** the new period starts the day after the current expiry, whether
  early or late (owner's rule). If that would end before today, the screen
  warns you; the owner can set another start date with a reason.
- **UPI:** record only after seeing the money arrive, and enter the UTR.
- **Mistakes:** the owner reverses a wrong payment (the original stays on
  record); money given back is a separate **refund**. Nothing financial is
  ever edited or deleted.
- **Archive** hides a member and keeps their history. Members with any
  payments or visits can't be deleted.
- **Data review** (owner) lists problems found in the imported data, for you
  to check one by one. Nothing was changed automatically.
- Press **/** anywhere to search members.

## Roles

| | Owner | Staff |
|---|---|---|
| Register, edit, renew members; take payments; print receipts | ✓ | ✓ |
| Archive members, reissue QR codes | ✓ | ✓ |
| Correct expiry dates, renewal start date override | ✓ | |
| Reverse payments, refunds, permanent delete | ✓ | |
| Trainers, staff accounts, settings and plans, data review, CSV exports, change history | ✓ | |

Every change is recorded in **Settings → Change history**.

## Backups

Until scheduled backups arrive in Phase 4, copy the `data` folder to a USB
drive at least weekly, ideally with the app stopped. To restore, stop the
app and put the copied `data\srfitness.db` back. Earlier copies made by the
import are kept in `data\backups`.

## Troubleshooting

| Problem | Fix |
|---|---|
| “Database not found” | Run the import (step 4). |
| “gym.db-wal exists: close the old app” | The old app still has the database open. Close it and retry. |
| Forgot the owner password | Stop the app, run `npm run create-owner -- owner "Owner Name"`, enter a new password. |
| Staff account locked | Wait 15 minutes, or the owner sets a new password in Staff accounts. |
| Port 3000 in use | `$env:PORT=3001; npm start` |

## For developers

```bash
npm test                         # 37 tests: rules, import, HTTP flows
npm run audit-db -- path/to/gym.db   # read-only audit report into data/reports/
npm run dev                      # restart on file changes
```

Node 22, Fastify, better-sqlite3, server-rendered HTML with a small
progressive-enhancement script; every form works without JavaScript.
Times are IST (Asia/Kolkata), stored in the old system's format.
Money is whole rupees. Accessibility target: WCAG 2.2 AA (axe-core checked on
24 pages, zero violations).
