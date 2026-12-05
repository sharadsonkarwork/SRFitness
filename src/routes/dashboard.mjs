import { html } from '../lib/html.mjs';
import { addDays, addMonths, daysBetween, displayDate, displayDateTime, today } from '../lib/dates.mjs';
import { count, displayName, rupees, METHOD_LABELS } from '../lib/format.mjs';
import { soonDaysOf } from '../lib/memberships.mjs';
import { memberCounts } from '../lib/queries.mjs';
import { barChart } from '../views/charts.mjs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default async function dashboardRoutes(app) {
  const { db } = app;

  app.get('/', async (req, reply) => {
    const t = today();
    const soonDays = soonDaysOf(req.settings);
    const monthStart = t.slice(0, 8) + '01';
    const c = memberCounts(db, { soonDays });
    const money = db.prepare(`SELECT
        coalesce(sum(CASE WHEN date(paid_at) = @t THEN amount END), 0) today,
        coalesce(sum(CASE WHEN date(paid_at) >= @m THEN amount END), 0) month,
        coalesce(sum(amount), 0) alltime
      FROM payments`).get({ t, m: monthStart });
    const outstanding = db.prepare(`SELECT coalesce(sum(b.balance), 0) s, count(DISTINCT b.member_id) n FROM membership_balances b
      JOIN members m ON m.member_id = b.member_id WHERE b.balance > 0 AND m.status = 'active'`).get();
    const att = db.prepare(`SELECT count(*) n, count(DISTINCT member_id) u FROM attendances WHERE check_in >= ? AND check_in < ?`).get(t, addDays(t, 1));
    const lastActivity = db.prepare(`SELECT max(x) t FROM (SELECT max(check_in) x FROM attendances UNION ALL SELECT max(paid_at) FROM payments)`).get().t;
    const lastBackup = db.prepare(`SELECT finished_at FROM job_runs WHERE job = 'backup' AND ok = 1 ORDER BY id DESC LIMIT 1`).get()?.finished_at ?? null;
    const lastBackupRun = db.prepare(`SELECT ok, detail FROM job_runs WHERE job = 'backup' AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`).get();
    const backupDays = lastBackup ? daysBetween(lastBackup.slice(0, 10), t) : null;
    const toSend = db.prepare(`SELECT count(*) n FROM messages WHERE status = 'pending' AND channel = 'click'`).get().n;
    const failedMsgs = db.prepare(`SELECT count(*) n FROM messages WHERE status = 'failed'`).get().n;
    const staleDays = lastActivity ? daysBetween(lastActivity.slice(0, 10), t) : null;

    const recentPayments = db.prepare(`SELECT p.*, m.name FROM payments p JOIN members m USING (member_id) ORDER BY p.paid_at DESC, p.id DESC LIMIT 8`).all();
    const recentVisits = db.prepare(`SELECT a.check_in, a.member_id, m.name FROM attendances a JOIN members m USING (member_id) ORDER BY a.check_in DESC LIMIT 8`).all();
    const upcoming = db.prepare(`SELECT member_id, name, expiration_date FROM members WHERE status = 'active' AND expiration_date BETWEEN ? AND ? ORDER BY expiration_date, name LIMIT 8`).all(t, addDays(t, soonDays));
    const latest = db.prepare(`SELECT member_id, name, registration_date, registration_date_approx FROM members ORDER BY registration_date DESC, created_at DESC LIMIT 8`).all();

    // Charts: last 30 days of attendance, last 12 months of attendance and revenue.
    const days = Array.from({ length: 30 }, (_, i) => addDays(t, i - 29));
    const dayCounts = new Map(db.prepare(`SELECT date(check_in) d, count(*) n FROM attendances WHERE check_in >= ? GROUP BY 1`).all(days[0]).map((r) => [r.d, r.n]));
    const months = Array.from({ length: 12 }, (_, i) => addMonths(monthStart, i - 11).slice(0, 7));
    const monthAtt = new Map(db.prepare(`SELECT substr(check_in, 1, 7) m, count(*) n FROM attendances WHERE check_in >= ? GROUP BY 1`).all(months[0] + '-01').map((r) => [r.m, r.n]));
    const monthRev = new Map(db.prepare(`SELECT substr(paid_at, 1, 7) m, coalesce(sum(amount), 0) s FROM payments WHERE paid_at >= ? GROUP BY 1`).all(months[0] + '-01').map((r) => [r.m, r.s]));
    const methods = db.prepare(`SELECT method, coalesce(sum(amount), 0) s, count(*) n FROM payments WHERE paid_at >= ? AND kind = 'payment' GROUP BY 1 ORDER BY 2 DESC`).all(months[0] + '-01');
    const methodTotal = methods.reduce((s, m) => s + m.s, 0);
    const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

    const stat = (href, label, value, note, tone = '') => html`<a class="stat ${tone}" href="${href}"><span class="stat-label">${label}</span><span class="stat-value">${value}</span>${note ? html`<span class="stat-note">${note}</span>` : ''}</a>`;

    return reply.page({
      title: 'Dashboard', active: 'dashboard',
      actions: html`<a class="btn btn-primary" href="/members/new">Register member</a>`,
      body: html`
        ${req.user.role === 'owner' && (lastBackupRun && !lastBackupRun.ok) ? html`<div class="notice notice-error" role="alert"><strong>The last backup failed:</strong> ${lastBackupRun.detail} <a href="/backups">Backups</a></div>`
          : req.user.role === 'owner' && (backupDays === null || backupDays > 2) ? html`<div class="notice notice-warn" role="status"><strong>${backupDays === null ? 'No backup has been made yet.' : `No backup for ${backupDays} days.`}</strong> <a href="/backups">Back up now</a></div>` : ''}
        ${toSend || failedMsgs ? html`<div class="notice notice-info" role="status">${toSend ? html`<strong>${toSend} WhatsApp message${toSend === 1 ? '' : 's'} to send.</strong> ` : ''}${failedMsgs ? html`${failedMsgs} failed. ` : ''}<a href="/messages">Open WhatsApp messages</a></div>` : ''}
        ${staleDays !== null && staleDays > 3 ? html`<div class="notice notice-warn" role="status">
          <strong>No check-ins or payments recorded for ${staleDays} days</strong> (last activity ${displayDateTime(lastActivity)}).
          If the gym has been recording visits or payments somewhere else, import the latest data before relying on “today” and “active” figures.</div>` : ''}
        <h2 class="section-label">Members</h2>
        <div class="stats">
          ${stat('/members', 'Registered members', count(c.all), `${count(c.archived)} archived not counted`)}
          ${stat('/members?filter=active', 'Active memberships', count(c.active), `Valid on ${displayDate(t)}`)}
          ${stat('/members?filter=expiring&sort=expiry', `Expiring in ${soonDays} days`, count(c.expiring), null, c.expiring ? 'stat-warn' : '')}
          ${stat('/members?filter=expired&sort=expiry&dir=desc', 'Expired', count(c.expired), 'Not renewed yet')}
        </div>
        <h2 class="section-label">Today, ${displayDate(t)}</h2>
        <div class="stats">
          ${stat(`/attendance?from=${t}&to=${t}`, 'Check-ins today', count(att.n))}
          ${stat(`/attendance?from=${t}&to=${t}`, 'Members who came today', count(att.u))}
          ${stat(`/payments?from=${t}&to=${t}`, 'Collected today', rupees(money.today), 'Net of refunds')}
        </div>
        <h2 class="section-label">Money</h2>
        <div class="stats">
          ${stat(`/payments?from=${monthStart}&to=${t}`, 'Collected this month', rupees(money.month), `${displayDate(monthStart)} – ${displayDate(t)}`)}
          ${stat('/members?filter=unpaid&sort=balance&dir=desc', 'Outstanding dues', rupees(outstanding.s), `${count(outstanding.n)} members · since this system started`, outstanding.s ? 'stat-warn' : '')}
          ${stat(`/payments?from=2000-01-01&to=${t}`, 'All-time collections', rupees(money.alltime), 'Includes imported history')}
        </div>

        <div class="cols">
          <section class="panel" aria-labelledby="h-c1"><h2 id="h-c1">Check-ins, last 30 days</h2>
            ${barChart({ id: 'c1', title: 'Check-ins per day, last 30 days', data: days.map((d) => ({ label: displayDate(d), short: d.slice(8), value: dayCounts.get(d) ?? 0 })) })}
          </section>
          <section class="panel" aria-labelledby="h-c2"><h2 id="h-c2">Check-ins per month</h2>
            ${barChart({ id: 'c2', title: 'Check-ins per month, last 12 months', data: months.map((m) => ({ label: monthLabel(m), short: MONTHS[Number(m.slice(5)) - 1], value: monthAtt.get(m) ?? 0 })) })}
          </section>
          <section class="panel" aria-labelledby="h-c3"><h2 id="h-c3">Collections per month</h2>
            ${barChart({ id: 'c3', title: 'Net collections per month, last 12 months', alt: true, format: (v) => rupees(v), data: months.map((m) => ({ label: monthLabel(m), short: MONTHS[Number(m.slice(5)) - 1], value: monthRev.get(m) ?? 0 })) })}
          </section>
          <section class="panel" aria-labelledby="h-c4"><h2 id="h-c4">Payment methods, last 12 months</h2>
            ${methods.length ? html`<div class="table-wrap"><table><thead><tr><th scope="col">Method</th><th scope="col" class="num">Payments</th><th scope="col" class="num">Amount</th><th scope="col" class="num">Share</th></tr></thead>
              <tbody>${methods.map((m) => html`<tr><td>${METHOD_LABELS[m.method]}</td><td class="num">${count(m.n)}</td><td class="num">${rupees(m.s)}</td><td class="num">${methodTotal ? Math.round((m.s / methodTotal) * 100) : 0}%</td></tr>`)}</tbody></table></div>
              <p class="hint">“Online (legacy)” is any non-cash payment from the old system.</p>` : html`<p class="muted">No payments in the last 12 months.</p>`}
          </section>
        </div>

        <div class="cols mt-5">
          <section class="panel" aria-labelledby="h-l1"><div class="panel-head"><h2 id="h-l1">Expiring soon</h2><a href="/members?filter=expiring&sort=expiry">See all</a></div>
            ${upcoming.length ? html`<ul>${upcoming.map((m) => html`<li><a href="/members/${m.member_id}">${displayName(m.name)}</a>: ${displayDate(m.expiration_date)}</li>`)}</ul>` : html`<p class="muted">No memberships end in the next ${soonDays} days.</p>`}
          </section>
          <section class="panel" aria-labelledby="h-l2"><div class="panel-head"><h2 id="h-l2">Recent payments</h2><a href="/payments?from=2000-01-01&to=${t}">See all</a></div>
            ${recentPayments.length ? html`<ul>${recentPayments.map((p) => html`<li><a href="/payments/${p.id}/receipt">${rupees(p.amount)}</a> · ${displayName(p.name)} · ${METHOD_LABELS[p.method]} · ${displayDateTime(p.paid_at)}</li>`)}</ul>` : html`<p class="muted">No payments yet.</p>`}
          </section>
          <section class="panel" aria-labelledby="h-l3"><div class="panel-head"><h2 id="h-l3">Recent check-ins</h2><a href="/attendance?from=${addDays(t, -6)}&to=${t}">See all</a></div>
            ${recentVisits.length ? html`<ul>${recentVisits.map((a) => html`<li><a href="/members/${a.member_id}">${displayName(a.name)}</a> · ${displayDateTime(a.check_in)}</li>`)}</ul>` : html`<p class="muted">No check-ins yet.</p>`}
          </section>
          <section class="panel" aria-labelledby="h-l4"><div class="panel-head"><h2 id="h-l4">Latest registrations</h2><a href="/members?sort=registered&dir=desc">See all</a></div>
            <ul>${latest.map((m) => html`<li><a href="/members/${m.member_id}">${displayName(m.name)}</a> · ${displayDate(m.registration_date)}</li>`)}</ul>
          </section>
        </div>`,
    });
  });
}
