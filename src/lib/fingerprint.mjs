// Fingerprint providers.
//
// mantra: the Mantra MFS100 Client Service that Mantra supplies for the MFS100
//   scanner (NOT the RD Service, which is for Aadhaar and is not used here).
//   It runs on the gym PC and listens on http://127.0.0.1:8004/mfs100/
//   (https on 8003). This server calls it directly, so templates never pass
//   through the browser. The methods and fields below follow Mantra's own
//   mfs100 JavaScript helper (info, capture, verify; ISO "FMR" templates).
//   They have not yet been tested against the gym's actual device: see
//   docs/fingerprint.md.
//
// test: a clearly labelled stand-in for trying the screens without hardware.
//   Check-ins made in test mode are logged as tests and never count as
//   attendance.

export class FingerprintError extends Error {
  /** @param {'not_configured'|'service_unreachable'|'device_not_found'|'capture_timeout'|'poor_quality'|'device_error'|'busy'} code */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const FINGER_ERRORS = {
  not_configured: 'Fingerprint check-in is turned off. An owner can turn it on in Settings.',
  service_unreachable: 'Can’t reach the Mantra MFS100 Client Service on this PC. Check it is installed and running, then try again. Use QR or search meanwhile.',
  device_not_found: 'The fingerprint scanner isn’t connected. Check the USB cable, then try again. Use QR or search meanwhile.',
  capture_timeout: 'No finger was placed on the scanner in time.',
  poor_quality: 'The fingerprint wasn’t clear enough. Wipe the scanner and the finger, then press firmly and try again.',
  device_error: 'The scanner reported a problem.',
  busy: 'The scanner is already waiting for a finger.',
};

export const FINGERS = [
  ['right_thumb', 'Right thumb'], ['right_index', 'Right index finger'], ['right_middle', 'Right middle finger'],
  ['left_thumb', 'Left thumb'], ['left_index', 'Left index finger'], ['left_middle', 'Left middle finger'],
];
export const FINGER_LABEL = Object.fromEntries(FINGERS);

/**
 * @param {{url: string, quality?: number, timeoutMs?: number, fetchImpl?: typeof fetch}} o
 */
export function mantraProvider({ url, quality = 60, timeoutMs = 10000, fetchImpl = fetch }) {
  const base = url.endsWith('/') ? url : url + '/';

  async function call(method, body, waitMs = 5000) {
    let res;
    try {
      res = await fetchImpl(base + method, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'content-type': 'application/json; charset=utf-8' } : {},
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(waitMs),
      });
    } catch (e) {
      if (e.name === 'TimeoutError') throw new FingerprintError('service_unreachable', 'The Client Service did not answer in time.');
      throw new FingerprintError('service_unreachable', FINGER_ERRORS.service_unreachable);
    }
    if (!res.ok) throw new FingerprintError('service_unreachable', `The Client Service answered with HTTP ${res.status}.`);
    let data;
    try { data = await res.json(); } catch { throw new FingerprintError('device_error', 'The Client Service sent an unreadable answer.'); }
    if (String(data.ErrorCode ?? '0') !== '0') {
      const desc = String(data.ErrorDescription ?? '');
      if (/not\s*(found|connected)|no device/i.test(desc)) throw new FingerprintError('device_not_found', FINGER_ERRORS.device_not_found);
      if (/time\s*out/i.test(desc)) throw new FingerprintError('capture_timeout', FINGER_ERRORS.capture_timeout);
      if (/quality/i.test(desc)) throw new FingerprintError('poor_quality', FINGER_ERRORS.poor_quality);
      // Only the code and Mantra's description are kept; never any capture data.
      throw new FingerprintError('device_error', `${FINGER_ERRORS.device_error} (${String(data.ErrorCode).slice(0, 10)}: ${desc.slice(0, 120)})`);
    }
    return data;
  }

  return {
    name: 'mantra_mfs100',
    test: false,
    async info() {
      const d = await call('info');
      const i = d.DeviceInfo ?? {};
      return { make: i.Make ?? null, model: i.Model ?? null, connected: true };
    },
    async capture() {
      const d = await call('capture', { Quality: quality, TimeOut: timeoutMs }, timeoutMs + 5000);
      const q = Number(d.Quality);
      if (!d.IsoTemplate) throw new FingerprintError('device_error', 'The scanner returned no template.');
      if (Number.isFinite(q) && q < quality) throw new FingerprintError('poor_quality', FINGER_ERRORS.poor_quality);
      // Images (BitmapData, WsqImage, IsoImage, RawData) are deliberately dropped here.
      return { template: String(d.IsoTemplate), quality: Number.isFinite(q) ? q : null };
    },
    async verify(probe, gallery) {
      const d = await call('verify', { ProbTemplate: probe, GalleryTemplate: gallery, BioType: 'FMR' });
      return d.Status === true || d.Status === 'true';
    },
  };
}

/**
 * Test provider. `capture({ simulate })` returns a fake template: 'TEST:<member_id>'
 * for an enrolled test finger, or a random one for "unknown finger".
 */
export function testProvider() {
  return {
    name: 'test',
    test: true,
    async info() { return { make: 'Test mode', model: 'No device', connected: true }; },
    async capture({ simulate } = {}) {
      if (simulate === 'timeout') throw new FingerprintError('capture_timeout', FINGER_ERRORS.capture_timeout);
      if (simulate === 'no_device') throw new FingerprintError('device_not_found', FINGER_ERRORS.device_not_found);
      const template = simulate && simulate !== 'unknown' ? `TEST:${simulate}` : `TEST:unknown-${Math.random().toString(36).slice(2)}`;
      return { template, quality: 100 };
    },
    async verify(probe, gallery) { return probe === gallery; },
  };
}

export function providerFor(settings) {
  const mode = settings.fingerprint_mode;
  if (mode === 'mantra') {
    return mantraProvider({
      url: settings.mfs100_url || 'http://127.0.0.1:8004/mfs100/',
      quality: Number(settings.fingerprint_quality) || 60,
      timeoutMs: Number(settings.fingerprint_timeout_ms) || 10000,
    });
  }
  if (mode === 'test') return testProvider();
  return null;
}

// One capture at a time: the scanner can only serve one request.
let current = null;
export async function exclusive(fn) {
  if (current) throw new FingerprintError('busy', FINGER_ERRORS.busy);
  current = (async () => fn())();
  try { return await current; } finally { current = null; }
}
