// Check-in desk enhancements. Without this file every form still works by
// posting the page normally; this adds background posting, spoken
// announcements, camera QR scanning and an always-listening fingerprint mode.
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const result = $('[data-result]');
  const recent = $('[data-recent]');
  const scanInput = $('[data-scan-input]');
  if (!result) return;

  // ----- Sound ------------------------------------------------------------------------
  const soundBtn = $('[data-sound-on]');
  const soundStatus = $('[data-sound-status]');
  let soundOn = localStorage.getItem('srf-desk-sound') !== 'off';
  let audio = null;
  const panel = $('[data-sound-panel]');
  if (panel) panel.hidden = false;

  function setSound(on) {
    soundOn = on;
    localStorage.setItem('srf-desk-sound', on ? 'on' : 'off');
    if (soundBtn) {
      soundBtn.setAttribute('aria-pressed', String(on));
      soundBtn.textContent = on ? 'Sound is on (turn off)' : 'Turn on sound';
    }
    if (soundStatus) soundStatus.textContent = on ? 'Results are spoken aloud through this PC’s speakers.' : 'Sound is off. Results are shown on screen only.';
  }
  if (soundBtn) {
    setSound(soundOn);
    soundBtn.addEventListener('click', () => {
      const on = soundBtn.getAttribute('aria-pressed') !== 'true';
      setSound(on);
      if (on) { unlockAudio(); speak('Sound on', null); }
    });
  }
  function unlockAudio() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
    } catch { audio = null; }
  }
  // Any key or click on the page counts as using it, which lets the browser play sound.
  ['keydown', 'pointerdown'].forEach((t) => document.addEventListener(t, unlockAudio, { once: true }));

  function beep(tone) {
    if (!audio || !tone) return;
    const notes = { ok: [660, 880], warn: [520, 390], bad: [220, 220] }[tone];
    if (!notes) return;
    notes.forEach((f, i) => {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = tone === 'bad' ? 'square' : 'sine';
      o.frequency.value = f;
      const t0 = audio.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
      o.connect(g).connect(audio.destination);
      o.start(t0);
      o.stop(t0 + 0.17);
    });
  }

  function pickVoice() {
    const voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    return voices.find((v) => v.lang === 'en-IN') || voices.find((v) => /^en/i.test(v.lang)) || null;
  }
  function speak(text, tone) {
    if (!soundOn) return;
    beep(tone);
    if (!text || !window.speechSynthesis) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.lang = v ? v.lang : 'en-IN';
    u.rate = 1;
    setTimeout(() => speechSynthesis.speak(u), tone ? 350 : 0);
  }
  if (window.speechSynthesis) speechSynthesis.getVoices();

  // ----- Background posting -----------------------------------------------------------
  let pending = false;
  async function post(form) {
    const res = await fetch(form.action, {
      method: 'POST',
      headers: { 'X-Requested-With': 'fetch', Accept: 'application/json' },
      body: new URLSearchParams(new FormData(form)),
      credentials: 'same-origin',
    });
    const type = res.headers.get('content-type') || '';
    if (!type.includes('application/json')) {
      // Signed out, or an unexpected page: let the browser show it.
      window.location.assign(res.redirected ? res.url : '/checkin');
      throw new Error('navigated');
    }
    return res.json();
  }

  function show(data, { focusScan = true } = {}) {
    result.innerHTML = data.html;
    if (recent && data.recent) recent.innerHTML = data.recent;
    if (data.outcome && data.outcome !== 'idle') speak(data.say, data.tone);
    const err = $('[aria-invalid="true"]', result);
    const pick = $('[data-pick] button', result);
    if (err) err.focus();
    else if (pick) pick.focus();
    else if (focusScan && scanInput) scanInput.focus();
  }

  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-desk]');
    if (!form || form.hasAttribute('data-fp-form')) return;
    e.preventDefault();
    if (pending) return;
    pending = true;
    try {
      const data = await post(form);
      if (form.hasAttribute('data-scan-form')) scanInput.value = '';
      show(data);
    } catch (err) {
      if (err.message !== 'navigated') showError('Couldn’t reach the gym app. Check that it is still running, then try again.');
    } finally {
      pending = false;
    }
  });

  function showError(text) {
    result.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'notice notice-error';
    box.setAttribute('role', 'alert');
    box.textContent = text;
    result.appendChild(box);
  }

  // ----- Fingerprint ------------------------------------------------------------------
  const fpForm = $('[data-fp-form]');
  const fpStatus = $('[data-fp-status]');
  const fpButton = $('[data-fp-button]');
  const autoWrap = $('[data-fp-auto-wrap]');
  const auto = $('[data-fp-auto]');
  let listening = false;

  if (fpForm) {
    if (autoWrap) autoWrap.hidden = false;
    fetch('/checkin/fingerprint/status', { headers: { Accept: 'application/json' } })
      .then((r) => r.json()).then((s) => { if (fpStatus && s.message) fpStatus.textContent = s.message; })
      .catch(() => {});

    const scanOnce = async () => {
      fpButton.disabled = true;
      fpStatus.textContent = 'Place a finger on the scanner…';
      try {
        const data = await post(fpForm);
        if (data.outcome === 'idle') {
          fpStatus.textContent = listening ? 'Listening for a finger…' : 'No finger was placed. Press “Scan finger” to try again.';
          return 'idle';
        }
        show(data, { focusScan: false });
        if (data.outcome === 'error') {
          fpStatus.textContent = data.message || 'Scanner problem.';
          return 'error';
        }
        fpStatus.textContent = listening ? 'Listening for a finger…' : 'Done. Press “Scan finger” for the next member.';
        return 'done';
      } catch (err) {
        if (err.message !== 'navigated') showError('Couldn’t reach the gym app. Check that it is still running, then try again.');
        return 'error';
      } finally {
        fpButton.disabled = false;
      }
    };

    fpForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!listening) await scanOnce();
    });

    if (auto) {
      auto.addEventListener('change', async () => {
        listening = auto.checked;
        fpButton.hidden = listening;
        while (listening) {
          const r = await scanOnce();
          if (r === 'error') { listening = false; auto.checked = false; fpButton.hidden = false; break; }
          // Give the member time to lift their finger before listening again.
          await new Promise((ok) => setTimeout(ok, r === 'done' ? 2500 : 300));
        }
        if (!auto.checked) fpStatus.textContent = 'Press the button, then place a finger on the scanner.';
      });
    }
  }

  // ----- Camera QR --------------------------------------------------------------------
  const camOpen = $('[data-camera-open]');
  const cam = $('[data-camera]');
  const video = $('[data-camera-video]');
  const camStatus = $('[data-camera-status]');
  const camClose = $('[data-camera-close]');
  let stream = null;
  let lastCode = '';
  let lastAt = 0;

  if (camOpen && navigator.mediaDevices?.getUserMedia && window.jsQR) {
    camOpen.hidden = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const stop = () => {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
      cam.hidden = true;
      camOpen.hidden = false;
      camOpen.focus();
    };
    const tick = () => {
      if (!stream) return;
      if (video.readyState >= 2) {
        const w = video.videoWidth, h = video.videoHeight;
        canvas.width = w; canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        const found = window.jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        const now = Date.now();
        if (found && found.data && !(found.data === lastCode && now - lastAt < 5000)) {
          lastCode = found.data; lastAt = now;
          camStatus.textContent = 'Code found. Checking…';
          scanInput.value = found.data;
          $('[data-scan-form]').requestSubmit();
          setTimeout(() => { if (stream) camStatus.textContent = 'Hold the QR code in front of the camera.'; }, 2000);
        }
      }
      setTimeout(tick, 200);
    };
    camOpen.addEventListener('click', async () => {
      cam.hidden = false;
      camOpen.hidden = true;
      camStatus.textContent = 'Starting camera…';
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        video.srcObject = stream;
        await video.play();
        camStatus.textContent = 'Hold the QR code in front of the camera.';
        camClose.focus();
        tick();
      } catch {
        camStatus.textContent = 'The camera couldn’t start. Allow camera access for this site, or use the USB scanner or search.';
        stream = null;
      }
    });
    camClose.addEventListener('click', stop);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stream) stop(); });
  }

  // ----- Shared with face.js ----------------------------------------------------------
  // "Search by name instead" after a face isn't recognised: the manual fallback.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-focus-search]');
    if (!a || !scanInput) return;
    e.preventDefault();
    scanInput.focus();
    scanInput.select();
  });
  window.srfDesk = { show, showError, busy: () => pending };
})();
