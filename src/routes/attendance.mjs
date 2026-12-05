import { html, raw } from '../lib/html.mjs';
import { addDays, displayDate, displayDateTime, today } from '../lib/dates.mjs';
import { count, displayName } from '../lib/format.mjs';
import { audit } from '../lib/audit.mjs';
import { pagination, emptyState } from '../views/layout.mjs';
import { csvResponse, dateParam } from './util.mjs';

function attendanceQuery({ from, to, q }) {
  const where = ['a.check_in >= @fromTs AND a.check_in < @toTs'];
  const params = { fromTs: from, toTs: addDays(to, 1) };
  const term = String(q ?? '').trim();
  if (term) {
    where.push(`(m.name LIKE @like ESCAPE '\\' OR a.member_id LIKE @like ESCAPE '\\' OR m.phone_number LIKE @like ESCAPE '\\')`);
    params.like = `%${term.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
  }
  return { sql: `FROM attendances a JOIN members m ON m.member_id = a.member_id WHERE ${where.join(' AND ')}`, params };
}

export default async function attendanceRoutes(app) {
  const { db } = app;

  app.get('/attendance', async (req, reply) => {
    const t = today();
    const from = dateParam(req.query.from, t);
    const to = dateParam(req.query.to, t);
    const q = req.query.q ?? '';
    const { sql, params } = attendanceQuery({ from, to, q });
    const totals = db.prepare(`SELECT count(*) n, count(DISTINCT a.member_id) members ${sql}`).get(params);
    const per = 100;
    const pages = Math.max(1, Math.ceil(totals.n / per));
    const page = Math.min(Math.max(1, Number(req.query.page) || 1), pages);
    const rows = db.prepare(`SELECT a.id, a.check_in, a.member_id, m.name ${sql} ORDER BY a.check_in DESC LIMIT ${per} OFFSET ${(page - 1) * per}`).all(params);
    const daily = from !== to ? db.prepare(`SELECT date(a.check_in) d, count(*) n, count(DISTINCT a.member_id) u ${sql} GROUP BY 1 ORDER BY 1 DESC LIMIT 62`).all(params) : [];
    const last = db.prepare('SELECT max(check_in) t FROM attendances').get().t;
    const query = Object.fromEntries(Object.entries({ from, to, q }).filter(([, v]) => v));
    const presets = [['Today', t, t], ['Yesterday', addDays(t, -1), addDays(t, -1)], ['Last 7 days', addDays(t, -6), t], ['This month', t.slice(0, 8) + '01', t]];
    return reply.page({
      title: 'Attendance', active: 'attendance',
      actions: req.user.role === 'owner' ? html`<a class="btn" href="/attendance/export.csv?${new URLSearchParams(query)}">Export CSV</a>` : '',
      body: html`
        <div class="notice notice-info">QR and fingerprint check-in will be added in the next phase. This page shows recorded attendance${last ? html`; the latest check-in on record is <strong>${displayDateTime(last)}</strong>` : ''}.</div>
        <form class="toolbar" method="get" action="/attendance" role="search" aria-label="Filter this list">
          <div class="field grow"><label for="f-q">Member name, ID or phone</label><input id="f-q" name="q" type="search" value="${q}"></div>
          <div class="field"><label for="f-from">From</label><input id="f-from" name="from" type="date" value="${from}"></div>
          <div class="field"><label for="f-to">To</label><input id="f-to" name="to" type="date" value="${to}"></div>
          <button class="btn btn-primary" type="submit">Show</button>
        </form>
        <ul class="chips" aria-label="Date range">${presets.map(([l, a, b]) => html`<li><a href="/attendance?${new URLSearchParams({ ...query, from: a, to: b })}" ${from === a && to === b ? raw('aria-current="true"') : ''}>${l}</a></li>`)}</ul>
        <div class="stats">
          <div class="stat"><span class="stat-label">Check-ins</span><span class="stat-value">${count(totals.n)}</span><span class="stat-note">${displayDate(from)}${from !== to ? ` – ${displayDate(to)}` : ''}</span></div>
          <div class="stat"><span class="stat-label">Different members</span><span class="stat-value">${count(totals.members)}</span></div>
        </div>
        ${daily.length ? html`<section class="panel"><h2>By day</h2><div class="table-wrap"><table>
          <thead><tr><th scope="col">Date</th><th scope="col" class="num">Check-ins</th><th scope="col" class="num">Members</th></tr></thead>
          <tbody>${daily.map((d) => html`<tr><td><a href="/attendance?${new URLSearchParams({ ...query, from: d.d, to: d.d })}">${displayDate(d.d)}</a></td><td class="num">${d.n}</td><td class="num">${d.u}</td></tr>`)}</tbody></table></div></section>` : ''}
        ${rows.length === 0 ? emptyState('No check-ins in this range', last ? `The most recent check-in on record is ${displayDateTime(last)}.` : 'No attendance has been recorded yet.') : html`
        <div class="table-wrap"><table class="table-responsive">
          <thead><tr><th scope="col">Time</th><th scope="col">Member</th><th scope="col">Member ID</th></tr></thead>
          <tbody>${rows.map((r) => html`<tr><td data-label="Time" class="nowrap">${displayDateTime(r.check_in)}</td><td data-label="Member"><a href="/members/${r.member_id}">${displayName(r.name)}</a></td><td data-label="Member ID" class="mono">${r.member_id}</td></tr>`)}</tbody>
        </table></div>
        ${pagination({ page, pages, total: totals.n, query, path: '/attendance', noun: 'check-ins' })}`}`,
    });
  });

  app.get('/attendance/export.csv', { preHandler: app.requireOwner }, async (req, reply) => {
    const t = today();
    const from = dateParam(req.query.from, t), to = dateParam(req.query.to, t);
    const { sql, params } = attendanceQuery({ from, to, q: req.query.q });
    const rows = db.prepare(`SELECT a.id, a.check_in, a.member_id, m.name ${sql} ORDER BY a.check_in`).all(params);
    audit(db, { userId: req.user.id, action: 'export_attendance', entity: 'attendance', details: { from, to, rows: rows.length } });
    return csvResponse(reply, `attendance-${from}-to-${to}.csv`, ['Check-in ID', 'Date and time (IST)', 'Member ID', 'Member name'], rows.map((r) => [r.id, r.check_in, r.member_id, r.name]));
  });
}
