// The check-in desk: QR (USB scanner or camera), member search, fingerprint.
//
// Every form here works as a normal page post. With JavaScript, the desk
// posts in the background (header X-Requested-With: fetch) and gets JSON back,
// so the page never reloads and the result can be spoken aloud.

import { html, raw } from '../lib/html.mjs';
import { displayDate, displayDateTime, today } from '../lib/dates.mjs';
import { displayName, rupees } from '../lib/format.mjs';
import { csrfField, badge, noticeBox } from '../views/layout.mjs';
import { avatar } from './members.mjs';
import {
  describe, evaluateEntry, findByQr, getMember, identify, parseQr, recordAttempt, recordError, searchMembers,
} from '../lib/checkin.mjs';
import { FINGER_ERRORS, FingerprintError, exclusive, providerFor } from '../lib/fingerprint.mjs';
import { memberStatus, soonDaysOf } from '../lib/memberships.mjs';
import { PROBE_SAMPLES, faceSettings, identifyFace, parseDescriptors } from '../lib/face.mjs';

const OUTCOME_TONE = { granted: 'ok', already_in: 'ok', override: 'ok', expired: 'warn', denied: 'bad', error: 'bad' };
const OUTCOME_LABEL = {
  granted: 'Granted', already_in: 'Already in', override: 'Override', expired: 'Expired', denied: 'Denied', error: 'Scanner problem',
};
const METHOD_LABEL = { qr: 'QR', fingerprint: 'Fingerprint', face: 'Face', manual: 'Search' };
const OUTCOME_ICON = {
  ok: 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z',
  warn: 'M1 21h22L12 2zm12-3h-2v-2h2zm0-4h-2v-4h2z',
  bad: 'M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z',
};

const wantsJson = (req) => req.headers['x-requested-with'] === 'fetch';

export default async function checkinRoutes(app) {
  const { db } = app;

  function resultPanel(req, r) {
    if (!r) {
      return html`<div class="result result-idle"><p class="result-title">Ready</p>
        <p>Scan a member’s QR code, place a finger on the scanner, or search by name, member ID or phone.</p></div>`;
    }
    if (r.kind === 'search') return searchPanel(req, r);
    if (r.kind === 'notice') return html`<div class="result result-idle">${noticeBox(r.notice)}</div>`;
    const tone = OUTCOME_TONE[r.outcome];
    const m = r.member;
    const d = describe(r, { announceName: req.settings.announce_name === 'on' });
    const lines = [];
    if (r.test) lines.push(html`<strong>Test mode:</strong> no attendance was recorded.`);
    if (r.reasonText ?? d.reasonText) lines.push(r.reasonText ?? d.reasonText);
    if (m && r.outcome === 'expired') lines.push(html`Expired on <strong>${displayDate(m.expiration_date)}</strong>${r.daysAgo > 0 ? ` (${r.daysAgo} day${r.daysAgo === 1 ? '' : 's'} ago)` : ''}.`);
    if (m && ['granted', 'already_in', 'override'].includes(r.outcome) && m.expiration_date) {
      lines.push(html`Membership valid until <strong>${displayDate(m.expiration_date)}</strong>${r.daysLeft != null && r.daysLeft >= 0 && r.daysLeft <= 30 ? ` (${r.daysLeft === 0 ? 'last day today' : `${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'} left`})` : ''}.`);
    }
    if (r.outcome === 'already_in') lines.push(html`Already checked in at ${displayDateTime(r.lastCheckIn)}. Not counted again.`);
    if (r.outcome === 'override') lines.push(html`Entry allowed by ${req.user.display_name}. Reason recorded.`);
    if (m && r.balance > 0) lines.push(html`<strong>Payment due: ${rupees(r.balance)}</strong>`);
    return html`<div class="result result-${tone}" data-say="${req.settings.announce === 'on' ? d.say : ''}" data-tone="${tone}">
      <div class="result-head">
        <svg class="result-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${OUTCOME_ICON[tone]}"/></svg>
        <p class="result-title">${d.title}</p>
      </div>
      ${m ? html`<div class="result-member">${avatar(m, 'avatar-xl')}<div>
          <p class="result-name">${displayName(m.name) || 'Name not recorded'}</p>
          <p class="mono muted">${m.member_id}</p>
          <p><a href="/members/${m.member_id}">Open profile</a>${r.outcome === 'expired' || r.reason === 'no_membership' ? html` · <a href="/members/${m.member_id}/renew">Renew</a>` : ''}${r.balance > 0 ? html` · <a href="/members/${m.member_id}/pay">Take payment</a>` : ''}</p>
        </div></div>` : ''}
      ${lines.length ? html`<ul class="result-lines">${lines.map((l) => html`<li>${l}</li>`)}</ul>` : ''}
      ${r.canOverride ? overrideForm(req, r) : ''}
      ${r.reason === 'face_no_match' ? html`<p class="btn-row"><a class="btn btn-primary" href="#f-code" data-focus-search>Search by name instead</a></p>` : ''}
    </div>`;
  }

  function overrideForm(req, r, error) {
    return html`<details class="override" ${error ? raw('open') : ''}>
      <summary>Let them in anyway…</summary>
      <form method="post" action="/checkin/override" data-desk novalidate>${csrfField(req)}
        <input type="hidden" name="member_id" value="${r.member.member_id}">
        <input type="hidden" name="method" value="${r.method ?? 'manual'}">
        ${r.test ? html`<input type="hidden" name="test" value="1">` : ''}
        <div class="field${error ? ' has-error' : ''}">
          <label for="f-override-${r.member.member_id}">Reason for letting them in</label>
          <p class="hint" id="f-override-${r.member.member_id}-hint">Recorded with your name. For example: “Paying today”, “Renewal promised by Friday”.</p>
          ${error ? html`<p class="field-error" id="f-override-${r.member.member_id}-error"><span aria-hidden="true">!</span> ${error}</p>` : ''}
          <input id="f-override-${r.member.member_id}" name="reason" required aria-required="true" maxlength="200"
            aria-describedby="f-override-${r.member.member_id}-hint${error ? ` f-override-${r.member.member_id}-error` : ''}" ${error ? raw('aria-invalid="true"') : ''}>
        </div>
        <button class="btn btn-primary" type="submit">Allow entry</button>
      </form>
    </details>`;
  }

  function searchPanel(req, r) {
    const soonDays = soonDaysOf(req.settings);
    if (!r.rows.length) {
      return html`<div class="result result-idle"><p class="result-title">No members found</p>
        <p>Nothing matches “${r.q}”. Check the spelling, or search by phone number or member ID.</p></div>`;
    }
    return html`<div class="result result-idle">
      <p class="result-title">Choose the member</p>
      <p>${r.rows.length} match${r.rows.length === 1 ? '' : 'es'} for “${r.q}”. Check the photo or phone number before checking in.</p>
      <ul class="pick-list" data-pick>${r.rows.map((m) => html`<li>
        ${avatar(m)}
        <div class="grow"><strong>${displayName(m.name) || 'Name not recorded'}</strong> ${badge(memberStatus(m, { soonDays }))}<br>
          <span class="muted">${m.member_id} · ${m.phone_number ? `phone ending ${String(m.phone_number).slice(-4)}` : 'no phone'} · expiry ${displayDate(m.expiration_date)}</span></div>
        <form method="post" action="/checkin" data-desk>${csrfField(req)}<input type="hidden" name="member_id" value="${m.member_id}">
          <button class="btn" type="submit">Check in<span class="visually-hidden"> ${displayName(m.name)}</span></button></form>
      </li>`)}</ul>
    </div>`;
  }

  function recentList() {
    const rows = db.prepare(`SELECT e.*, m.name FROM access_events e LEFT JOIN members m ON m.member_id = e.member_id
      WHERE e.at >= ? ORDER BY e.id DESC LIMIT 12`).all(today());
    if (!rows.length) return html`<p class="muted">Nothing at the desk yet today.</p>`;
    return html`<ol class="recent-list">${rows.map((e) => html`<li>
      <span class="badge badge-${OUTCOME_TONE[e.outcome]}">${OUTCOME_LABEL[e.outcome]}</span>
      <span class="grow">${e.member_id ? html`<a href="/members/${e.member_id}">${displayName(e.name) || e.member_id}</a>` : html`<span class="muted">Unknown</span>`}${e.test ? html` <span class="badge badge-muted">Test</span>` : ''}</span>
      <span class="muted nowrap">${METHOD_LABEL[e.method]} · ${displayDateTime(e.at).split(', ')[1]}</span>
    </li>`)}</ol>`;
  }

  function deskPage(req, reply, result, code = 200) {
    const mode = req.settings.fingerprint_mode;
    const face = faceSettings(req.settings);
    const fpOn = mode === 'mantra' || mode === 'test';
    const testFingers = mode === 'test' ? db.prepare(`SELECT e.member_id, m.name FROM biometric_enrollments e JOIN members m USING (member_id)
      WHERE e.provider = 'test' AND e.revoked_at IS NULL ORDER BY m.name`).all() : [];
    return reply.code(code).page({
      title: 'Check-in desk', active: 'checkin',
      body: html`
        ${mode === 'test' ? html`<div class="notice notice-warn" role="note"><strong>Fingerprint test mode.</strong> No scanner is used and test check-ins are not counted as attendance. An owner can change this in Settings.</div>` : ''}
        <div class="desk">
          <div class="desk-inputs">
            <section class="panel desk-scan" aria-labelledby="h-scan">
              <h2 id="h-scan">Scan or search</h2>
              <form method="post" action="/checkin" data-desk data-scan-form novalidate>${csrfField(req)}
                <div class="field">
                  <label for="f-code">QR code, name, member ID or phone</label>
                  <p class="hint" id="f-code-hint">A USB QR scanner types here by itself. Keep this box selected.</p>
                  <input id="f-code" name="code" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="f-code-hint" autofocus data-scan-input>
                </div>
                <div class="btn-row"><button class="btn btn-primary" type="submit">Check</button>
                  <button class="btn" type="button" data-camera-open hidden>Scan with camera</button></div>
              </form>
              <div class="camera" data-camera hidden>
                <video data-camera-video playsinline muted aria-label="Camera preview for QR scanning"></video>
                <p class="hint" data-camera-status role="status">Starting camera…</p>
                <button class="btn" type="button" data-camera-close>Stop camera</button>
              </div>
            </section>
            ${face.on ? html`<section class="panel" aria-labelledby="h-face" data-face-desk data-csrf="${req.csrf}" data-live-check="${face.liveCheck ? 'on' : 'off'}">
              <h2 id="h-face">Face</h2>
              <noscript><p class="hint">Face check-in needs JavaScript. Use QR or search.</p></noscript>
              <div class="face-stage" data-face-stage hidden>
                <video data-face-video playsinline muted aria-label="Camera preview for face check-in"></video>
              </div>
              <p class="hint" data-face-status role="status">Turn the camera on, then members just look at it. If someone isn’t recognised, search for them by name.</p>
              <div class="btn-row">
                <button class="btn btn-primary" type="button" data-face-start>Turn on face camera</button>
                <button class="btn" type="button" data-face-stop hidden>Stop</button>
              </div>
            </section>` : req.user.role === 'owner' ? html`<p class="hint">Face recognition is off. <a href="/settings#face">Turn it on in Settings</a>.</p>` : ''}
            ${fpOn ? html`<section class="panel" aria-labelledby="h-finger">
              <h2 id="h-finger">Fingerprint</h2>
              <p class="hint" data-fp-status role="status">${mode === 'test' ? 'Test mode: choose whose finger to simulate.' : 'Press the button, then place a finger on the scanner.'}</p>
              <form method="post" action="/checkin/fingerprint" data-desk data-fp-form>${csrfField(req)}
                ${mode === 'test' ? html`<div class="field"><label for="f-simulate">Simulate</label>
                  <select id="f-simulate" name="simulate">
                    ${testFingers.map((t) => html`<option value="${t.member_id}">${displayName(t.name)} (test enrolment)</option>`)}
                    <option value="unknown">A finger that isn’t enrolled</option>
                    <option value="timeout">No finger placed (timeout)</option>
                    <option value="no_device">Scanner unplugged</option>
                  </select></div>` : ''}
                <div class="btn-row"><button class="btn btn-primary" type="submit" data-fp-button>Scan finger</button></div>
              </form>
              <div class="field-check" data-fp-auto-wrap hidden>
                <input type="checkbox" id="f-fp-auto" data-fp-auto>
                <label for="f-fp-auto">Keep the scanner listening</label>
                <p class="hint">Checks each finger as it’s placed, like a standalone machine. Stops if the scanner has a problem.</p>
              </div>
            </section>` : req.user.role === 'owner' ? html`<p class="hint">Fingerprint check-in is off. <a href="/settings#fingerprint">Set it up in Settings</a>.</p>` : ''}
            <section class="panel" aria-labelledby="h-sound" data-sound-panel hidden>
              <h2 id="h-sound">Announcements</h2>
              ${req.settings.announce === 'on' ? html`
                <p class="hint" data-sound-status>Browsers only play sound after someone has used the page. Turn it on once when the desk opens.</p>
                <button class="btn" type="button" data-sound-on aria-pressed="false">Turn on sound</button>` : html`<p class="hint">Spoken announcements are off in Settings.</p>`}
            </section>
          </div>
          <div class="desk-result">
            <section aria-labelledby="h-result" class="panel desk-res">
              <h2 id="h-result" class="visually-hidden">Result</h2>
              <div data-result aria-live="polite" aria-atomic="true">${resultPanel(req, result)}</div>
            </section>
            <section class="panel" aria-labelledby="h-recent">
              <div class="panel-head"><h2 id="h-recent">Today at the desk</h2><a href="/attendance/access-log">Full log</a></div>
              <div data-recent>${recentList()}</div>
            </section>
          </div>
        </div>
        <script src="/static/vendor/jsQR.js" defer></script>
        <script src="/static/desk.js" defer></script>
        ${face.on ? html`<script type="module" src="/static/face.js"></script>` : ''}`,
    });
  }

  function respond(req, reply, result, code = 200) {
    if (wantsJson(req)) {
      const d = result?.outcome ? describe(result, { announceName: req.settings.announce_name === 'on' }) : null;
      return reply.code(code).send({
        outcome: result?.outcome ?? result?.kind ?? null,
        tone: result?.outcome ? OUTCOME_TONE[result.outcome] : null,
        say: d && req.settings.announce === 'on' ? d.say : '',
        html: String(resultPanel(req, result)),
        recent: String(recentList()),
      });
    }
    return deskPage(req, reply, result, code);
  }

  const enter = (req, member, method, extra = {}) => {
    const decision = { ...evaluateEntry(db, member, { settings: req.settings }), method, ...extra };
    return recordAttempt(db, { userId: req.user.id, method, decision, test: Boolean(extra.test) });
  };

  app.get('/checkin', async (req, reply) => deskPage(req, reply, null));

  app.post('/checkin', async (req, reply) => {
    if (req.body.member_id) {
      const m = getMember(db, req.body.member_id);
      if (!m) return respond(req, reply, { kind: 'notice', notice: { kind: 'error', text: 'That member no longer exists.' } }, 404);
      return respond(req, reply, enter(req, m, 'manual'));
    }
    const code = String(req.body.code ?? '').trim();
    if (!code) return respond(req, reply, { kind: 'notice', notice: { kind: 'error', text: 'Scan a QR code or type a name, member ID or phone number.' } }, 422);
    // "SRF:..." is always a QR scan; a bare 22-character token counts only if it matches.
    const byQr = parseQr(code) ? findByQr(db, code) : null;
    if (byQr) return respond(req, reply, enter(req, byQr, 'qr'));
    if (code.startsWith('SRF:')) {
      return respond(req, reply, recordAttempt(db, { userId: req.user.id, method: 'qr', decision: { outcome: 'denied', reason: 'qr_unknown' } }));
    }
    return respond(req, reply, { kind: 'search', q: code, rows: searchMembers(db, code) });
  });

  app.post('/checkin/override', async (req, reply) => {
    const m = getMember(db, req.body.member_id);
    if (!m) return respond(req, reply, { kind: 'notice', notice: { kind: 'error', text: 'That member no longer exists.' } }, 404);
    const method = ['qr', 'fingerprint', 'face', 'manual'].includes(req.body.method) ? req.body.method : 'manual';
    const test = req.body.test === '1' && req.settings.fingerprint_mode === 'test';
    const decision = { ...evaluateEntry(db, m, { settings: req.settings }), method, test };
    if (!decision.canOverride) return respond(req, reply, recordAttempt(db, { userId: req.user.id, method, decision, test }));
    const reason = String(req.body.reason ?? '').trim().slice(0, 200);
    if (reason.length < 3) {
      // Show the same result again with the error on the reason box.
      if (wantsJson(req)) {
        return reply.code(422).send({ outcome: decision.outcome, tone: OUTCOME_TONE[decision.outcome], say: '',
          html: String(html`<div class="result result-${OUTCOME_TONE[decision.outcome]}"><p class="result-title">${describe(decision).title}</p>${overrideForm(req, decision, 'Give a reason of at least 3 characters.')}</div>`),
          recent: String(recentList()) });
      }
      return deskPage(req, reply, { ...decision, canOverride: false, reasonText: 'Override not recorded: give a reason of at least 3 characters.' }, 422);
    }
    return respond(req, reply, recordAttempt(db, { userId: req.user.id, method, decision, test, overrideReason: reason }));
  });

  app.post('/checkin/fingerprint', async (req, reply) => {
    const provider = providerFor(req.settings);
    if (!provider) return respond(req, reply, { kind: 'notice', notice: { kind: 'error', text: FINGER_ERRORS.not_configured } }, 409);
    try {
      return await exclusive(async () => {
        const probe = await provider.capture({ simulate: req.body.simulate });
        const { memberId } = await identify(db, provider, probe.template);
        if (!memberId) {
          return respond(req, reply, recordAttempt(db, { userId: req.user.id, method: 'fingerprint', test: provider.test,
            decision: { outcome: 'denied', reason: 'no_match' } }));
        }
        return respond(req, reply, enter(req, getMember(db, memberId), 'fingerprint', { test: provider.test }));
      });
    } catch (e) {
      if (!(e instanceof FingerprintError)) throw e;
      // A timeout just means nobody put a finger down: not an attempt, not logged.
      if (e.code !== 'capture_timeout' && e.code !== 'busy') recordError(db, { userId: req.user.id, code: e.code, test: provider.test });
      if (wantsJson(req)) {
        return reply.code(e.code === 'capture_timeout' ? 200 : 503).send({
          outcome: e.code === 'capture_timeout' ? 'idle' : 'error', code: e.code, message: e.message, say: '',
          html: String(html`<div class="result result-${e.code === 'capture_timeout' ? 'idle' : 'bad'}">${noticeBox({ kind: e.code === 'capture_timeout' ? 'info' : 'error', text: e.message })}</div>`),
          recent: String(recentList()),
        });
      }
      return deskPage(req, reply, { kind: 'notice', notice: { kind: e.code === 'capture_timeout' ? 'info' : 'error', text: e.message } }, e.code === 'capture_timeout' ? 200 : 503);
    }
  });

  // Face check-in: the browser sends face codes from a few consecutive frames (JSON only).
  app.post('/checkin/face', async (req, reply) => {
    const fs = faceSettings(req.settings);
    if (!fs.on) return reply.code(409).send({ outcome: 'error', message: 'Face recognition is turned off in Settings.', say: '', html: '', recent: String(recentList()) });
    const probes = parseDescriptors(req.body?.descriptors, PROBE_SAMPLES);
    if (!probes) return reply.code(422).send({ outcome: 'error', message: 'The camera reading was incomplete.', say: '', html: '', recent: String(recentList()) });
    const r = identifyFace(db, probes, fs);
    if (!r.memberId) {
      // Logged without the nearest member: a near miss is not evidence of who it was.
      const decision = { outcome: 'denied', reason: 'face_no_match', method: 'face' };
      const result = recordAttempt(db, { userId: req.user.id, method: 'face', decision, detail: `${r.reason}; best ${r.score}` });
      return respond(req, reply, { ...result, reasonText: r.reason === 'no_enrolments' ? 'No faces are enrolled yet.' : null });
    }
    return respond(req, reply, enter(req, getMember(db, r.memberId), 'face'));
  });

  // Scanner health for the desk (JSON only; no personal or biometric data).
  app.get('/checkin/fingerprint/status', async (req, reply) => {
    const provider = providerFor(req.settings);
    if (!provider) return { ok: false, code: 'not_configured', message: FINGER_ERRORS.not_configured };
    try {
      const info = await provider.info();
      return { ok: true, test: provider.test, message: provider.test ? 'Test mode: no scanner in use.' : `Scanner ready${info.model ? ` (${info.make ?? 'Mantra'} ${info.model})` : ''}.` };
    } catch (e) {
      if (!(e instanceof FingerprintError)) throw e;
      return reply.code(503).send({ ok: false, code: e.code, message: e.message });
    }
  });
}
