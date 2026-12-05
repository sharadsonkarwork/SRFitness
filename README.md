# SR Fitness: gym management

Runs on the gym's Windows PC. Members, trainers, memberships, renewals,
payments, receipts, a check-in desk (QR and fingerprint) and attendance, built on the gym's existing
`gym.db` (3,946 members, 172,261 check-ins, 12,583 payments).

| Phase | Status |
|---|---|
| 1. Database audit and migration | Done: see [docs/phase-1-findings.md](docs/phase-1-findings.md) |
| 2. Core: sign-in and roles, dashboard, members, trainers, renewals, payments, receipts | Done |
| 3. Check-in desk: QR, search, Mantra MFS100 fingerprint, spoken results, attendance reports | Built and tested in software. **Fingerprint not yet tested on the gym’s scanner**: see [docs/fingerprint.md](docs/fingerprint.md) |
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
- **Check-in desk:** leave it open on the front-desk PC. A USB QR scanner types
  into the box by itself; the camera button scans QR codes too; you can also
  type a name, phone or member ID. The result is shown in large colour with
  an icon and spoken aloud: **“Access granted”**, **“Membership expired”** or
  **“Access denied”**. Press **Turn on sound** once when you open the desk.
- **Expired members** are stopped. Staff can let them in with a reason (for
  example “paying today”); the reason and their name are recorded.
- A second scan within 10 minutes still says “Access granted” but isn’t counted
  as another visit.
- **Fingerprint:** see [docs/fingerprint.md](docs/fingerprint.md). Enrolment
  needs the member’s consent; QR stays available to everyone.
- **Attendance → Access log** lists every attempt, including people turned
  away and scanner problems.

## Roles

| | Owner | Staff |
|---|---|---|
| Register, edit, renew members; take payments; print receipts | ✓ | ✓ |
| Archive members, reissue QR codes | ✓ | ✓ |
| Check-in desk, expired-member override with reason, fingerprint enrolment and deletion | ✓ | ✓ |
| Correct expiry dates, renewal start date override | ✓ | |
| Reverse payments, refunds, permanent delete | ✓ | |
| Trainers, staff accounts, settings (including fingerprint and announcements) and plans, data review, CSV exports, change history | ✓ | |

Every change is recorded in **Settings → Change history**.

## Backups

Until scheduled backups arrive in Phase 4, copy the `data` folder to a USB
drive at least weekly, ideally with the app stopped. To restore, stop the
app and put the copied `data\srfitness.db` back. Earlier copies made by the
import are kept in `data\backups`. When a new version of the app changes the
database, it saves a full copy in `data\backups` before changing anything.

`data\biometric.key` unlocks the stored fingerprints. Keep a copy of it
**separately** from database backups (for example on a different USB drive).
If it is lost, nothing else is affected: members just enrol their finger again.

## Troubleshooting

| Problem | Fix |
|---|---|
| “Database not found” | Run the import (step 4). |
| “gym.db-wal exists: close the old app” | The old app still has the database open. Close it and retry. |
| Forgot the owner password | Stop the app, run `npm run create-owner -- owner "Owner Name"`, enter a new password. |
| Staff account locked | Wait 15 minutes, or the owner sets a new password in Staff accounts. |
| Port 3000 in use | `$env:PORT=3001; npm start` |
| No sound at the desk | Press **Turn on sound**, check the PC volume, and in Windows Settings → Time & language → Speech, add an English (India) voice. |
| “Can’t reach the Mantra MFS100 Client Service” | See [docs/fingerprint.md](docs/fingerprint.md#if-something-goes-wrong). Use QR or search meanwhile. |

## For developers

```bash
npm test                         # 47 tests: rules, import, HTTP flows, check-in, fingerprint
npm run upgrade                  # back up, then apply new migrations (also done on start)
npm run audit-db -- path/to/gym.db   # read-only audit report into data/reports/
npm run dev                      # restart on file changes
```

Node 22, Fastify, better-sqlite3, server-rendered HTML with a small
progressive-enhancement script; every form works without JavaScript.
Times are IST (Asia/Kolkata), stored in the old system's format.
Money is whole rupees. Accessibility target: WCAG 2.2 AA (axe-core checked on
31 pages, zero violations).
