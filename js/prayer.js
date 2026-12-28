/* prayer.js — solar prayer-time engine + Hijri calendar helpers
   Algorithm: standard astronomical formulas (Meeus low-precision sun position,
   hour-angle solution), the same ones used by PrayTimes/USNO/AlAdhan.
   Verified against USNO for Dubai 2026-12-28: rise 07:03, transit 12:20, set 17:38. */

const RAD = Math.PI / 180;
const sind = (d) => Math.sin(d * RAD);
const cosd = (d) => Math.cos(d * RAD);
const tand = (d) => Math.tan(d * RAD);
const asind = (x) => Math.asin(x) / RAD;
const acosd = (x) => Math.acos(x) / RAD;
const atan2d = (y, x) => Math.atan2(y, x) / RAD;
const fixAngle = (a) => ((a % 360) + 360) % 360;
const fixHour = (a) => ((a % 24) + 24) % 24;

function julian(y, m, d) {
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
}

function sunPos(jd) {
  const D = jd - 2451545.0;
  const g = fixAngle(357.529 + 0.98560028 * D);
  const q = fixAngle(280.459 + 0.98564736 * D);
  const L = fixAngle(q + 1.915 * sind(g) + 0.020 * sind(2 * g));
  const e = 23.439 - 0.00000036 * D;
  const RA = fixHour(atan2d(cosd(e) * sind(L), cosd(L)) / 15);
  return { decl: asind(sind(e) * sind(L)), eqt: q / 15 - RA };
}

const HORIZON = 0.833; // standard refraction + solar radius

/**
 * Compute prayer times as absolute UTC instants.
 * @param {object} o
 * @param {number} o.y,o.m,o.d  local calendar date at the location
 * @param {number} o.lat,o.lng  decimal degrees (north/east positive)
 * @param {number} o.fajrAngle
 * @param {number|null} o.ishaAngle  null when the method uses minutes after Maghrib
 * @param {number} o.ishaMinutes
 * @param {number} o.maghribMinutes
 * @param {number} o.asrFactor  1 = Shafi/standard, 2 = Hanafi
 * @param {object} o.adj  per-prayer minute adjustments {fajr,dhuhr,asr,maghrib,isha,sunrise}
 * @returns {{fajr:Date,sunrise:Date,dhuhr:Date,asr:Date,maghrib:Date,isha:Date}}
 */
export function computeTimes(o) {
  const {
    y, m, d, lat, lng,
    fajrAngle = 18, ishaAngle = 17, ishaMinutes = 0, maghribMinutes = 0,
    asrFactor = 1, adj = {},
  } = o;

  const jd = julian(y, m, d) - lng / (15 * 24);

  const midDay = (time) => fixHour(12 - sunPos(jd + time / 24).eqt);

  const sunAngleTime = (angle, time, ccw) => {
    const { decl } = sunPos(jd + time / 24);
    const v = (-sind(angle) - sind(decl) * sind(lat)) / (cosd(decl) * cosd(lat));
    if (v > 1 || v < -1) return null; // sun never reaches the angle that day
    const t2 = acosd(v) / 15;
    return midDay(time) + (ccw ? -t2 : t2);
  };

  const asrTime = (factor, time) => {
    const { decl } = sunPos(jd + time / 24);
    const angle = -Math.atan(1 / (factor + tand(Math.abs(lat - decl)))) / RAD;
    return sunAngleTime(angle, time, false);
  };

  let t = { fajr: 5, sunrise: 6, dhuhr: 12, asr: 13, maghrib: 18, isha: 18 };
  for (let i = 0; i < 3; i++) {
    t.fajr = sunAngleTime(fajrAngle, t.fajr, true);
    t.sunrise = sunAngleTime(HORIZON, t.sunrise, true);
    t.dhuhr = midDay(t.dhuhr);
    t.asr = asrTime(asrFactor, t.asr);
    t.maghrib = sunAngleTime(HORIZON + (maghribMinutes ? 0 : 0), t.maghrib, false);
    t.isha = ishaAngle != null ? sunAngleTime(ishaAngle, t.isha, false) : null;
  }

  // high-latitude fallback: split the night when the angle is never reached
  if (t.fajr == null || t.isha == null) {
    if (t.sunrise != null && t.maghrib != null) {
      const night = 24 - (t.maghrib - t.sunrise);
      if (t.fajr == null) t.fajr = t.sunrise - night / 7;
      if (t.isha == null) t.isha = t.maghrib + night / 7;
    }
  }

  const base = Date.UTC(y, m - 1, d);
  const H = 3600 * 1000;
  const toDate = (h, key) => {
    if (h == null || Number.isNaN(h)) return null;
    const minutes = adj[key] || 0;
    return new Date(base + (h - lng / 15) * H + minutes * 60 * 1000);
  };

  const ishaH = ishaAngle != null ? t.isha : (t.maghrib + ishaMinutes / 60);
  const maghribH = t.maghrib + maghribMinutes / 60;

  return {
    fajr: toDate(t.fajr, 'fajr'),
    sunrise: toDate(t.sunrise, 'sunrise'),
    dhuhr: toDate(t.dhuhr, 'dhuhr'),
    asr: toDate(t.asr, 'asr'),
    maghrib: toDate(maghribH, 'maghrib'),
    isha: toDate(ishaH, 'isha'),
  };
}

export const PRAYER_KEYS = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];
export const FARD_KEYS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

export const PRAYER_AR = {
  fajr: 'الفجر',
  sunrise: 'الشروق',
  dhuhr: 'الظهر',
  asr: 'العصر',
  maghrib: 'المغرب',
  isha: 'العشاء',
};

/* ---------------- time zone helpers ---------------- */

export function tzParts(date, timeZone) {
  try {
    const p = new Intl.DateTimeFormat('en-GB', {
      timeZone, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      weekday: 'short',
    }).formatToParts(date);
    const g = (t) => p.find((x) => x.type === t)?.value;
    return {
      y: +g('year'), m: +g('month'), d: +g('day'),
      H: +g('hour') % 24, M: +g('minute'), S: +g('second'),
      weekday: g('weekday'),
    };
  } catch {
    return {
      y: date.getFullYear(), m: date.getMonth() + 1, d: date.getDate(),
      H: date.getHours(), M: date.getMinutes(), S: date.getSeconds(),
      weekday: date.toLocaleDateString('en-GB', { weekday: 'short' }),
    };
  }
}

export function deviceTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
  catch { return 'UTC'; }
}

export function hhmm(date, timeZone) {
  if (!date) return '—';
  const p = tzParts(date, timeZone);
  // round to the nearest minute, the way published timetables do
  let h = p.H;
  let m = p.M + (p.S >= 30 ? 1 : 0);
  if (m === 60) { m = 0; h = (h + 1) % 24; }
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
}

export function hhmmss(date, timeZone) {
  if (!date) return '—';
  const p = tzParts(date, timeZone);
  return `${String(p.H).padStart(2, '0')}:${String(p.M).padStart(2, '0')}:${String(p.S).padStart(2, '0')}`;
}

export function dayKey(date, timeZone) {
  const p = tzParts(date, timeZone);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/* ---------------- Hijri (Umm al-Qura via Intl, arithmetic fallback) ---------------- */

const HIJRI_MONTHS_AR = [
  'محرم', 'صفر', 'ربيع الأول', 'ربيع الآخر', 'جمادى الأولى', 'جمادى الآخرة',
  'رجب', 'شعبان', 'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة',
];

/** A Date at UTC midnight for the calendar date that `date` falls on in `timeZone`.
    Hijri formatting must run on this, never on the raw instant: at 00:40 in Dubai the
    UTC date is still the previous day, which is what made the Hijri date read a day early. */
export function localDateAt(date, timeZone) {
  const p = tzParts(date, timeZone);
  return new Date(Date.UTC(p.y, p.m - 1, p.d));
}

export function hijriParts(date) {
  // Umm al-Qura calendar as shipped with the browser/OS
  try {
    const p = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
      day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC',
    }).formatToParts(date);
    const g = (t) => p.find((x) => x.type === t)?.value;
    const y = parseInt(g('year'), 10);
    const mo = parseInt(g('month'), 10);
    const dd = parseInt(g('day'), 10);
    if (y && mo && dd) return { y, m: mo, d: dd };
  } catch { /* fall through */ }

  // arithmetic (tabular) fallback
  const jd = Math.floor(date.getTime() / 86400000) + 2440588;
  const l0 = jd - 1948440 + 10632;
  const n = Math.floor((l0 - 1) / 10631);
  let l = l0 - 10631 * n + 354;
  const j = Math.floor((10985 - l) / 5316) * Math.floor((50 * l) / 17719) +
            Math.floor(l / 5670) * Math.floor((43 * l) / 15238);
  l = l - Math.floor((30 - j) / 15) * Math.floor((17719 * j) / 50) -
      Math.floor(j / 16) * Math.floor((15238 * j) / 43) + 29;
  const m = Math.floor((24 * l) / 709);
  const d = l - Math.floor((709 * m) / 24);
  const y = 30 * n + j - 30;
  return { y, m, d };
}

export function hijriLabel(date) {
  const h = hijriParts(date);
  return `${h.d} ${HIJRI_MONTHS_AR[h.m - 1]} ${h.y}هـ`;
}

export function hijriMonthName(m) { return HIJRI_MONTHS_AR[m - 1] || ''; }

/** Find the first day (UTC midnight) of the given Hijri month, searching from `from`. */
export function hijriMonthStart(hy, hm, from = new Date(), maxDays = 400) {
  const start = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  for (let i = -1; i < maxDays; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const h = hijriParts(d);
    if (h.y === hy && h.m === hm && h.d === 1) return d;
  }
  return null;
}

/** Next Ramadan 1st on/after `from`. */
export function nextRamadanStart(from = new Date()) {
  const start = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  for (let i = 0; i < 400; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const h = hijriParts(d);
    if (h.m === 9 && h.d === 1) return d;
  }
  return null;
}

export function daysBetween(a, b) {
  const A = Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate());
  const B = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  return Math.round((B - A) / 86400000);
}
