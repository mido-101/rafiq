/* app.js — رفيق: state, rendering, interaction */

import {
  computeTimes, PRAYER_AR, FARD_KEYS, hhmm, tzParts, deviceTimeZone, dayKey,
  hijriParts, hijriLabel, hijriMonthName, nextRamadanStart, daysBetween, localDateAt,
} from './prayer.js';
import { METHODS, methodById, CITIES, cityById } from './data.js';
import { DUAS } from './duas.js';
import { initFeatures, refreshFeatures } from './features.js';
import {
  loadQuran, isLoaded, TOTAL_PAGES, TOTAL_JUZ, TOTAL_SURAHS,
  endPageOfSurah, endPageOfJuz, startPageOfSurah, juzOfPage, surahOfPage,
  versesOfSurah, versesOfPage, surahMeta, allSurahs, basmala,
} from './quran.js';

const STORE_KEY = 'rafiq.v1';
const LEGACY_KEYS = ['rafiq.ramadan.v1'];
const ORDER = ['fajr', 'sunrise', 'dhuhr', 'asr', 'maghrib', 'isha'];

/* ------------------------------ state ------------------------------ */

function defaultState() {
  return {
    v: 1,
    loc: { mode: 'default', lat: 25.2048, lng: 55.2708, tz: 'Asia/Dubai', label: 'دبي' },
    method: 'dubai',
    asr: 'shafi',
    target: 4,
    prayers: {},
    quran: { done: 0, log: {} },
    fasts: {},
    notif: { on: false, lead: 10, prayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true } },
  };
}

let state = load();

function load() {
  try {
    let raw = localStorage.getItem(STORE_KEY);
    if (!raw) {
      for (const k of LEGACY_KEYS) { raw = localStorage.getItem(k); if (raw) break; }
    }
    if (!raw) return defaultState();
    const s = JSON.parse(raw);
    return { ...defaultState(), ...s, quran: { ...defaultState().quran, ...(s.quran || {}) } };
  } catch { return defaultState(); }
}

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch { toast('تعذّر حفظ البيانات على هذا الجهاز'); }
}

/* ------------------------------ helpers ------------------------------ */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** "3 ساعات" but "ساعتين" with no digit, the way Arabic counts. */
function numWord(n, one, two, few, many) {
  return n === 2 ? two : `${n} ${arPlural(n, one, two, few, many)}`;
}

function arPlural(n, one, two, few, many) {
  if (n === 0) return one;
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return few;
  return many;
}

function spanText(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const hh = h % 24;
    return `بعد ${numWord(d, 'يوم', 'يومين', 'أيام', 'يومًا')} و${numWord(hh, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}`;
  }
  if (h > 0 && m > 0) return `بعد ${numWord(h, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')} و${numWord(m, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}`;
  if (h > 0) return `بعد ${numWord(h, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}`;
  if (m > 0) return `بعد ${numWord(m, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}`;
  return 'بعد أقل من دقيقة';
}

function clockText(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 2400);
}

/* ------------------------------ prayer times ------------------------------ */

let timesCache = { key: '', value: null };

function timesFor(y, m, d) {
  const meth = methodById(state.method);
  const key = `${state.loc.lat.toFixed(4)},${state.loc.lng.toFixed(4)},${state.method},${state.asr},${y}-${m}-${d}`;
  if (timesCache.key === key) return timesCache.value;
  const value = computeTimes({
    y, m, d,
    lat: state.loc.lat,
    lng: state.loc.lng,
    fajrAngle: meth.fajrAngle,
    ishaAngle: meth.ishaAngle,
    ishaMinutes: meth.ishaMinutes || 0,
    maghribMinutes: 0,
    asrFactor: state.asr === 'hanafi' ? 2 : 1,
    adj: meth.adj || {},
  });
  timesCache = { key, value };
  return value;
}

function nowParts() { return tzParts(new Date(), state.loc.tz); }

function todayTimes() {
  const p = nowParts();
  return timesFor(p.y, p.m, p.d);
}

function tomorrowTimes() {
  const p = nowParts();
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d) + 86400000);
  return timesFor(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function nextPrayer() {
  const now = Date.now();
  const t = todayTimes();
  for (const k of ORDER) {
    if (t[k] && t[k].getTime() > now) return { key: k, at: t[k], prev: previousBefore(t, k) };
  }
  const tm = tomorrowTimes();
  return { key: 'fajr', at: tm.fajr, prev: t.isha, tomorrow: true };
}

function previousBefore(t, key) {
  const i = ORDER.indexOf(key);
  for (let j = i - 1; j >= 0; j--) if (t[ORDER[j]]) return t[ORDER[j]];
  return null;
}

/* ------------------------------ today view ------------------------------ */

function renderHeader() {
  const now = new Date();
  $('#hijriDate').textContent = hijriLabel(localDateAt(now, state.loc.tz));
  const p = nowParts();
  const months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const wd = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const wdIdx = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
  $('#gregDate').textContent = `${wd[wdIdx]} ${p.d} ${months[p.m - 1]} ${p.y}`;
  $('#locLabel').textContent = state.loc.label || 'تحديد الموقع';
}

const RING_R = 104;
const RING_C = 2 * Math.PI * RING_R;

/** The day as one arc from Fajr to Isha, with a mark at each prayer. */
function renderDayRing(np, t, now) {
  const fill = $('#dayRingFill');
  const marks = $('#dayRingMarks');
  if (!fill || !marks) return;
  const fajr = t.fajr;
  const isha = t.isha;
  if (!fajr || !isha) { fill.style.strokeDasharray = `0 ${RING_C}`; return; }

  const span = isha.getTime() - fajr.getTime();
  const frac = Math.min(1, Math.max(0, (now - fajr.getTime()) / span));
  fill.style.strokeDasharray = `${(frac * RING_C).toFixed(1)} ${RING_C.toFixed(1)}`;

  marks.innerHTML = ORDER.map((k) => {
    if (!t[k]) return '';
    const f = Math.min(1, Math.max(0, (t[k].getTime() - fajr.getTime()) / span));
    const th = f * 2 * Math.PI;
    const x = 120 + RING_R * Math.sin(th);
    const y = 120 - RING_R * Math.cos(th);
    const cls = np.key === k ? 'dayring__mark dayring__mark--now'
      : now >= t[k].getTime() ? 'dayring__mark dayring__mark--past' : 'dayring__mark';
    const r = np.key === k ? 3.8 : 2.6;
    return `<circle class="${cls}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}"/>`;
  }).join('');

  const foot = $('#dayFoot');
  if (foot) {
    foot.innerHTML = `<span>${Math.round(frac * 100)}% من يوم الصلاة</span><span aria-hidden="true">·</span><span dir="ltr">${hhmm(fajr, state.loc.tz)} — ${hhmm(isha, state.loc.tz)}</span>`;
  }
}

function renderToday() {
  const np = nextPrayer();
  const now = Date.now();

  $('#nextLabel').textContent = np.tomorrow ? 'فجر الغد' : 'الصلاة القادمة';
  $('#nextName').textContent = PRAYER_AR[np.key];
  $('#nextTime').textContent = hhmm(np.at, state.loc.tz);
  $('#nextCountdown').textContent = np.at ? spanText(np.at.getTime() - now) : '—';

  renderDayRing(np, todayTimes(), now);

  // The iftar card exists only in Ramadan; Sha'ban gets one quiet line, nothing after that
  const t = todayTimes();
  const ram = ramadanInfo();

  const iftarCard = $('#iftarCard');
  if (iftarCard) {
    iftarCard.hidden = !ram.inRamadan;
    if (ram.inRamadan) renderIftar(now, t);
  }

  const shaabanCard = $('#shaabanCard');
  if (shaabanCard) {
    const shaaban = !ram.inRamadan && ram.hm === 8 && ram.daysTo != null;
    shaabanCard.hidden = !shaaban;
    if (shaaban) {
      $('#shaabanNote').textContent =
        `بعد ${numWord(ram.daysTo, 'يوم', 'يومين', 'أيام', 'يومًا')} • الإمساك ${hhmm(t.fajr, state.loc.tz)} والإفطار ${hhmm(t.maghrib, state.loc.tz)}`;
    }
  }

  // prayer list
  const p = nowParts();
  const key = dayKey(new Date(), state.loc.tz);
  const rec = state.prayers[key] || {};
  const list = $('#todayPrayers');
  list.innerHTML = FARD_KEYS.map((k) => {
    const on = !!rec[k];
    const isNext = np.key === k;
    return `<li class="${isNext ? 'is-next' : ''}">
      <button class="pl__tick ${on ? 'is-on' : ''}" data-prayer="${k}" type="button" aria-label="${PRAYER_AR[k]}" aria-pressed="${on}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>
      </button>
      <span class="pl__name">${PRAYER_AR[k]}</span>
      <span class="pl__state">${on ? 'تم' : ''}</span>
      <span class="pl__time" dir="ltr">${hhmm(t[k], state.loc.tz)}</span>
    </li>`;
  }).join('');
  const done = FARD_KEYS.filter((k) => rec[k]).length;
  $('#prayedCount').textContent = `${done} من 5`;

  // quran ring
  const todayPages = state.quran.log[dayKey(new Date(), state.loc.tz)] || 0;
  const target = state.target || 4;
  $('#quranTodayLabel').textContent = `${numWord(todayPages, 'صفحة', 'صفحتان', 'صفحات', 'صفحة')}`;
  $('#dailyTargetLabel').textContent = target;
  const ratio = Math.min(1, todayPages / target);
  const c2 = 2 * Math.PI * 52;
  $('#todayRing').style.strokeDasharray = `${ratio * c2} ${c2}`;
  $('#todayRing').style.stroke = ratio > 0 ? '' : 'none';
  $('#todayRingNum').textContent = todayPages;
  $('#quranWhere').textContent = `أنت في الصفحة ${Math.min(state.quran.done + 1, TOTAL_PAGES)} من ${TOTAL_PAGES}`;

  renderQuote();
}

/** Suhoor to iftar, with the share of the fast that has passed. */
function renderIftar(now, t) {
  const fajr = t.fajr, maghrib = t.maghrib;
  $('#fastLabel').textContent = 'الإمساك';
  $('#iftarLabel').textContent = 'الإفطار';
  $('#fastTime').textContent = hhmm(fajr, state.loc.tz);
  $('#iftarTime').textContent = hhmm(maghrib, state.loc.tz);

  let note = '';
  let pct = 0;
  if (fajr && maghrib) {
    const f = fajr.getTime(), g = maghrib.getTime();
    if (now < f) {
      note = `الإمساك ${spanText(f - now)}`;
    } else if (now < g) {
      pct = ((now - f) / (g - f)) * 100;
      note = `الإفطار ${spanText(g - now)}`;
    } else {
      pct = 100;
      const tf = tomorrowTimes().fajr;
      note = tf ? `انتهى صيام اليوم، والإمساك ${spanText(tf.getTime() - now)}` : 'انتهى صيام اليوم';
    }
  }
  const sunriseTxt = t.sunrise ? ` • الشروق ${hhmm(t.sunrise, state.loc.tz)}` : '';
  $('#fastNote').textContent = note + sunriseTxt;

  const ring = $('#fastRing');
  const c = 2 * Math.PI * 19;
  ring.style.strokeDasharray = `${(pct / 100) * c} ${c}`;
  ring.style.stroke = pct > 0 ? '' : 'none';
  $('#fastPct').textContent = Math.round(pct) + '%';
}

let quoteRendered = false;
function renderQuote() {
  if (quoteRendered || !isLoaded()) return;
  const refs = [[2, 183], [2, 185], [2, 186], [2, 187], [17, 78], [20, 14], [73, 20], [2, 45], [3, 133]];
  const dayIdx = Math.floor(Date.now() / 86400000) % refs.length;
  const [s, a] = refs[dayIdx];
  const verses = versesOfSurah(s);
  const verse = verses.find((v) => v[1] === a);
  if (!verse) return;
  $('#quoteText').textContent = verse[2];
  $('#quoteRef').textContent = `سورة ${surahMeta(s).ar}، الآية ${a}`;
  quoteRendered = true;
}

/* ------------------------------ ramadan season ------------------------------ */

function ramadanInfo() {
  const today = localDateAt(new Date(), state.loc.tz);
  const h = hijriParts(today);
  if (h.m === 9) {
    let len = 30;
    for (let i = 1; i <= 31; i++) {
      const dt = new Date(today.getTime() + i * 86400000);
      const hh = hijriParts(dt);
      if (hh.m === 10 && hh.d === 1) { len = h.d + i - 1; break; }
    }
    return {
      inRamadan: true, day: h.d, length: len, remaining: len - h.d,
      hy: h.y, hm: h.m, start: new Date(today.getTime() - (h.d - 1) * 86400000), daysTo: 0,
    };
  }
  const start = nextRamadanStart(today);
  return {
    inRamadan: false, day: 0, length: 30, remaining: 0,
    hy: h.y, hm: h.m, start, daysTo: start ? daysBetween(today, start) : null,
  };
}

/* ------------------------------ fasting (year round) ------------------------------ */

const GREG_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const WEEKDAYS_SHORT = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];

function utcToday() {
  const p = nowParts();
  return new Date(Date.UTC(p.y, p.m - 1, p.d));
}

function keyOf(d) { return d.toISOString().slice(0, 10); }

/** Ramadan days are logged as Ramadan; every other day is a voluntary fast. */
function fastTypeOf(d) { return hijriParts(d).m === 9 ? 'ramadan' : 'voluntary'; }

/** Mondays, Thursdays, and the white days (13-15 of the Hijri month). */
function isSunnahDay(d) {
  const wd = d.getUTCDay();
  const h = hijriParts(d);
  return wd === 1 || wd === 4 || h.d === 13 || h.d === 14 || h.d === 15;
}

function nextSunnahDay(from) {
  for (let i = 1; i <= 70; i++) {
    const d = new Date(from.getTime() + i * 86400000);
    if (isSunnahDay(d)) return d;
  }
  return null;
}

function fastTotals() {
  let ramadan = 0, voluntary = 0;
  Object.keys(state.fasts).forEach((k) => {
    if (!state.fasts[k]) return;
    if (fastTypeOf(new Date(k + 'T00:00:00Z')) === 'ramadan') ramadan += 1;
    else voluntary += 1;
  });
  return { ramadan, voluntary, total: ramadan + voluntary };
}

let fastCursor = null;

function shiftMonth(delta) {
  const p = nowParts();
  if (!fastCursor) fastCursor = { y: p.y, m: p.m };
  let { y, m } = fastCursor;
  m += delta;
  if (m < 1) { m = 12; y -= 1; }
  if (m > 12) { m = 1; y += 1; }
  fastCursor = { y, m };
  renderCalendar();
}

function renderCalendar() {
  const p = nowParts();
  if (!fastCursor) fastCursor = { y: p.y, m: p.m };
  const { y, m } = fastCursor;
  const today = utcToday();
  $('#fastMonthLabel').textContent = `${GREG_MONTHS[m - 1]} ${y}`;

  const first = new Date(Date.UTC(y, m - 1, 1));
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = first.getUTCDay();

  let html = WEEKDAYS_SHORT.map((w) => `<span class="cal__wd">${w}</span>`).join('');
  for (let i = 0; i < lead; i++) html += '<span class="cal__pad"></span>';

  for (let d = 1; d <= daysIn; d++) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const k = keyOf(dt);
    const logged = !!state.fasts[k];
    const type = fastTypeOf(dt);
    const future = dt.getTime() > today.getTime();
    const cls = ['cal__d'];
    if (type === 'ramadan') cls.push('is-ramadan');
    if (isSunnahDay(dt)) cls.push('is-sunnah');
    if (logged) cls.push('is-on', type === 'ramadan' ? 'is-on-ram' : 'is-on-vol');
    if (dt.getTime() === today.getTime()) cls.push('is-today');
    html += `<button class="${cls.join(' ')}" data-fast="${k}" type="button" aria-pressed="${logged}" aria-label="${d} ${GREG_MONTHS[m - 1]}"${future ? ' disabled' : ''}>${d}</button>`;
  }

  $('#fastCal').innerHTML = html;
  $('#fastNext').disabled = y > p.y || (y === p.y && m >= p.m);
  const tot = fastTotals();
  $('#fastTotals').textContent = `${tot.ramadan} رمضان • ${tot.voluntary} تطوّع`;
}

function renderFasting() {
  const ram = ramadanInfo();
  const today = utcToday();
  const t = todayTimes();

  if (ram.inRamadan) {
    $('#fastStatusLabel').textContent = 'رمضان';
    $('#fastStatusDay').textContent = `اليوم ${ram.day} من ${ram.length}`;
    $('#fastStatusMeta').innerHTML = `${esc(hijriMonthName(9))} ${ram.hy}هـ<br>بقي ${numWord(ram.remaining, 'يوم', 'يومان', 'أيام', 'يومًا')}`;
    $('#fastStatusNote').textContent = `الإمساك ${hhmm(t.fajr, state.loc.tz)} • الإفطار ${hhmm(t.maghrib, state.loc.tz)} • العشاء ${hhmm(t.isha, state.loc.tz)}`;
  } else {
    const tot = fastTotals();
    $('#fastStatusLabel').textContent = 'الصيام';
    $('#fastStatusDay').textContent = numWord(tot.total, 'يوم', 'يومان', 'أيام', 'يومًا');
    $('#fastStatusMeta').innerHTML = `رمضان: ${tot.ramadan} يوم<br>تطوّع: ${tot.voluntary} يوم`;
    let note = 'المسنون: الاثنين والخميس، والأيام البيض (١٣–١٥ من الشهر الهجري).';
    const nxt = nextSunnahDay(today);
    if (nxt) {
      const q = tzParts(nxt, 'UTC');
      note += ` أقربها ${WEEKDAYS_AR[nxt.getUTCDay()]} ${q.d} ${GREG_MONTHS[q.m - 1]}.`;
    }
    $('#fastStatusNote').textContent = note;
  }

  const qadrCard = $('#qadrCard');
  if (qadrCard) {
    qadrCard.hidden = !ram.inRamadan;
    if (ram.inRamadan) {
      $('#qadrNote').textContent = `ليلة القدر في العشر الأواخر: من ليلة ${ram.length - 9} إلى ليلة ${ram.length}. أرجى لياليها ٢٧.`;
    }
  }

  renderCalendar();
}

/* ------------------------------ duas ------------------------------ */

let duaGroup = 'all';

function renderDuas() {
  const list = DUAS.filter((d) => duaGroup === 'all' || (d.g || 'general') === duaGroup);
  $('#duaList').innerHTML = list.map((d) => `
    <div class="dua" data-dua="${esc(d.id)}">
      <button class="dua__btn" type="button" aria-expanded="false">
        <span class="dua__title">${esc(d.title)}</span>
        <svg class="dua__chev" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M7 10l5 5 5-5z"/></svg>
      </button>
      <div class="dua__body">
        <div class="dua__ar">${esc(d.ar)}</div>
        ${d.tr ? `<div class="dua__tr">${esc(d.tr)}</div>` : ''}
        <div class="dua__mean">${esc(d.mean)}</div>
        <div class="dua__src">${esc(d.src)}</div>
      </div>
    </div>`).join('');
  const c = $('#duaCount');
  if (c) c.textContent = `${list.length} أدعية`;
}

/* ------------------------------ prayer view ------------------------------ */

function renderPrayer() {
  const t = todayTimes();
  const np = nextPrayer();
  $('#timesList').innerHTML = ORDER.map((k) => `
    <li class="${np.key === k ? 'is-next' : ''}">
      <span class="times__name">${PRAYER_AR[k]}${k === 'sunrise' ? '<span class="times__sub">نهاية وقت الفجر</span>' : ''}</span>
      <span class="times__val">${hhmm(t[k], state.loc.tz)}</span>
    </li>`).join('');

  const meth = methodById(state.method);
  $('#methodNote').textContent = `الطريقة: ${meth.ar} • العصر: ${state.asr === 'hanafi' ? 'الحنفي' : 'الجمهور'} • ${state.loc.label}`;

  const key = dayKey(new Date(), state.loc.tz);
  const rec = state.prayers[key] || {};
  $('#prayerTrack').innerHTML = FARD_KEYS.map((k) => `
    <button class="track__btn ${rec[k] ? 'is-on' : ''}" data-prayer="${k}" type="button" aria-pressed="${!!rec[k]}">
      <span class="track__dot"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg></span>
      <span class="track__lbl">${PRAYER_AR[k]}</span>
    </button>`).join('');

  const streak = calcStreak();
  $('#streakBadge').textContent = `${numWord(streak, 'يوم', 'يومان', 'أيام', 'يومًا')}`;
  const total = Object.values(state.prayers).filter((r) => FARD_KEYS.every((k) => r[k])).length;
  $('#trackNote').textContent = `أيام كاملة: ${total}. السلسلة الحالية: ${streak}.`;

  // heatmap: last 30 days
  const cells = [];
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (let i = 29; i >= 0; i--) {
    const d = new Date(todayUtc.getTime() - i * 86400000);
    const k = d.toISOString().slice(0, 10);
    const r = state.prayers[k] || {};
    const n = FARD_KEYS.filter((x) => r[x]).length;
    cells.push(`<div class="heat__cell heat__cell--${n}" title="${k}: ${n}/5"></div>`);
  }
  $('#prayerHeat').innerHTML = cells.join('');
  refreshFeatures();
}

function calcStreak() {
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const full = (k) => {
    const r = state.prayers[k];
    return r && FARD_KEYS.every((x) => r[x]);
  };
  let streak = 0;
  let startOffset = 0;
  const todayKey = todayUtc.toISOString().slice(0, 10);
  if (!full(todayKey)) startOffset = 1; // today not complete yet: count from yesterday
  for (let i = startOffset; i < 400; i++) {
    const d = new Date(todayUtc.getTime() - i * 86400000);
    const k = d.toISOString().slice(0, 10);
    if (full(k)) streak++;
    else break;
  }
  return streak;
}

/* ------------------------------ quran view ------------------------------ */

function renderQuran() {
  const done = Math.min(state.quran.done, TOTAL_PAGES);
  const pct = (done / TOTAL_PAGES) * 100;
  $('#quranPctLabel').textContent = `${pct < 1 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%`;
  const c = 2 * Math.PI * 52;
  $('#quranRing').style.strokeDasharray = `${(pct / 100) * c} ${c}`;
  $('#quranRing').style.stroke = pct > 0 ? '' : 'none';
  $('#quranRingNum').textContent = pct < 1 && pct > 0 ? pct.toFixed(1) : Math.round(pct);
  $('#quranBar').style.width = pct.toFixed(1) + '%';
  $('#quranRemaining').textContent = done >= TOTAL_PAGES
    ? 'أتممت المصحف كاملًا، تقبّل الله.'
    : `بقي ${TOTAL_PAGES - done} صفحة، أي ${(Math.round(((TOTAL_PAGES - done) / TOTAL_PAGES) * 30 * 10) / 10)} جزء تقريبًا.`;

  if (isLoaded()) {
    const cur = Math.min(done + 1, TOTAL_PAGES);
    $('#statPage').textContent = cur;
    $('#statJuz').textContent = juzOfPage(cur);
    $('#statSurah').textContent = surahOfPage(cur);
    const where = `الصفحة ${cur} • الجزء ${juzOfPage(cur)} • سورة ${surahMeta(surahOfPage(cur)).ar}`;
    $('#quranWhere').textContent = where;
  } else {
    $('#statPage').textContent = Math.min(done + 1, TOTAL_PAGES);
    $('#statJuz').textContent = '—';
    $('#statSurah').textContent = '—';
  }
}

let logMode = 'pages';
let logValue = 4;

function renderLogControls() {
  $('#logVal').textContent = logValue;
  const hint = {
    pages: 'عدد الصفحات التي قرأتها اليوم.',
    toPage: 'سجّل وصولك إلى صفحة معيّنة في المصحف.',
    surah: 'اختر السورة التي أتممت قراءتها.',
    juz: 'اختر الجزء الذي أتممت قراءته.',
  }[logMode];
  $('#logHint').textContent = hint;
}

function submitLog() {
  const key = dayKey(new Date(), state.loc.tz);
  const prevDone = state.quran.done;
  let added = 0;

  if (logMode === 'pages') {
    added = Math.max(0, Math.min(logValue, TOTAL_PAGES - prevDone));
    state.quran.done = Math.min(TOTAL_PAGES, prevDone + added);
  } else if (logMode === 'toPage') {
    const targetPage = Math.max(1, Math.min(logValue, TOTAL_PAGES));
    added = Math.max(0, targetPage - prevDone);
    state.quran.done = Math.max(prevDone, targetPage);
  } else if (logMode === 'surah') {
    if (!isLoaded()) { toast('جارٍ تحميل بيانات المصحف'); return; }
    const target = endPageOfSurah(logValue);
    added = Math.max(0, target - prevDone);
    state.quran.done = Math.max(prevDone, target);
  } else if (logMode === 'juz') {
    if (!isLoaded()) { toast('جارٍ تحميل بيانات المصحف'); return; }
    const target = endPageOfJuz(logValue);
    added = Math.max(0, target - prevDone);
    state.quran.done = Math.max(prevDone, target);
  }

  if (added > 0) {
    state.quran.log[key] = (state.quran.log[key] || 0) + added;
    save();
    renderQuran();
    renderToday();
    toast(`تم تسجيل ${numWord(added, 'صفحة', 'صفحتين', 'صفحات', 'صفحة')}`);
  } else {
    toast('لم يتغيّر التقدّم');
  }
}

function fillSelectors() {
  if (!isLoaded()) return;
  const ss = $('#surahSelect');
  if (!ss.options.length) {
    ss.innerHTML = allSurahs().map((s) => `<option value="${s.n}">${s.n}. ${esc(s.ar)} (${s.ayas} آية)</option>`).join('');
  }
  const ps = $('#pageSelect');
  if (!ps.options.length) {
    ps.innerHTML = Array.from({ length: TOTAL_PAGES }, (_, i) => `<option value="${i + 1}">صفحة ${i + 1}</option>`).join('');
  }
}

let readerMode = 'surah';
let readerInit = false;

function renderReader() {
  const box = $('#reader');
  if (!isLoaded()) { box.innerHTML = '<p class="muted">جارٍ تحميل النص…</p>'; return; }
  box.innerHTML = '';
  if (readerMode === 'surah') {
    const n = +$('#surahSelect').value || 1;
    const meta = surahMeta(n);
    const head = document.createElement('div');
    head.className = 'reader__head';
    head.innerHTML = `<span class="reader__title">سورة ${esc(meta.ar)}</span><span class="reader__meta">${meta.ayas} آية • ${esc(meta.type)}</span>`;
    box.appendChild(head);
    if (n !== 1 && n !== 9) {
      const b = document.createElement('p');
      b.className = 'reader__basmala';
      b.textContent = basmala();
      box.appendChild(b);
    }
    const frag = document.createElement('div');
    frag.innerHTML = versesOfSurah(n).map((v) =>
      `<span class="reader__ayah">${esc(v[2])}<span class="reader__num">${v[1]}</span> </span>`).join('');
    box.appendChild(frag);
  } else {
    const p = +$('#pageSelect').value || 1;
    const head = document.createElement('div');
    head.className = 'reader__head';
    head.innerHTML = `<span class="reader__title">صفحة ${p}</span><span class="reader__meta">الجزء ${juzOfPage(p)}</span>`;
    box.appendChild(head);
    const frag = document.createElement('div');
    frag.innerHTML = versesOfPage(p).map((v) =>
      `<span class="reader__ayah">${esc(v[2])}<span class="reader__num">${v[0]}:${v[1]}</span> </span>`).join('');
    box.appendChild(frag);
  }
  box.scrollTop = 0;
}

/* ------------------------------ settings ------------------------------ */

function renderSettings() {
  const ms = $('#methodSelect');
  if (!ms.options.length) {
    ms.innerHTML = METHODS.map((m) => `<option value="${m.id}">${esc(m.ar)}</option>`).join('');
  }
  ms.value = state.method;
  $('#asrSelect').value = state.asr;
  $('#targetVal').textContent = state.target;
  const days = Math.ceil(TOTAL_PAGES / state.target);
  const khatmas = (30 * state.target / TOTAL_PAGES).toFixed(1);
  const t = state.target;
  $('#targetNote').textContent = `بهدف ${numWord(t, 'صفحة', 'صفحتين', 'صفحات', 'صفحة')} يوميًا: ختمة كاملة في ${days} يومًا، أي ${khatmas} ختمة في ثلاثين يومًا.`;
  $('#methodExplain').textContent = methodById(state.method).note;
  $('#locStatus').innerHTML = `الموقع الحالي: ${esc(state.loc.label)} <span dir="ltr">(${state.loc.lat.toFixed(3)}, ${state.loc.lng.toFixed(3)})</span> • ${esc(state.loc.tz)}`;

  const cs = $('#citySelect');
  if (!cs.options.length) {
    cs.innerHTML = '<option value="">اختر مدينة…</option>' +
      CITIES.map((c) => `<option value="${c.id}">${esc(c.ar)} — ${esc(c.en)}</option>`).join('');
  }
  $('#buildStamp').textContent = `الإصدار 3.0 • ${new Date().toISOString().slice(0, 10)}`;
  refreshFeatures();
}

/* ------------------------------ tabs ------------------------------ */

const VIEWS = ['today', 'prayer', 'quran', 'fasting', 'duas', 'settings'];
let currentView = 'today';

function showView(name) {
  if (!VIEWS.includes(name)) name = 'today';
  currentView = name;
  VIEWS.forEach((v) => {
    const el = $('#view-' + v);
    if (el) el.hidden = v !== name;
    const tab = $('#tab-' + v);
    if (tab) {
      tab.classList.toggle('is-on', v === name);
      tab.setAttribute('aria-selected', String(v === name));
    }
  });
  const shown = $('#view-' + name);
  if (shown) {
    shown.classList.remove('is-entering');
    void shown.offsetWidth;
    shown.classList.add('is-entering');
  }
  if (name === 'prayer') renderPrayer();
  if (name === 'quran') {
    renderQuran(); fillSelectors();
    if (!readerInit && isLoaded()) {
      const cur = Math.min(state.quran.done + 1, TOTAL_PAGES);
      $('#surahSelect').value = String(surahOfPage(cur));
      $('#pageSelect').value = String(cur);
      readerInit = true;
    }
    renderReader(); renderLogControls();
  }
  if (name === 'fasting') renderFasting();
  if (name === 'duas') renderDuas();
  if (name === 'settings') renderSettings();
  if (name === 'today') renderToday();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

/* ------------------------------ events ------------------------------ */

function togglePrayer(key) {
  const btn = document.querySelector(`.pl__tick[data-prayer="${key}"]`);
  if (btn) { btn.classList.add('is-pop'); setTimeout(() => btn.classList.remove('is-pop'), 300); }
  const k = dayKey(new Date(), state.loc.tz);
  const rec = state.prayers[k] || {};
  rec[key] = !rec[key];
  if (!rec[key]) delete rec[key];
  state.prayers[k] = rec;
  save();
  renderToday();
  if (currentView === 'prayer') renderPrayer();
}

function bindEvents() {
  $('#tab-today').onclick = () => showView('today');
  $('#tab-prayer').onclick = () => showView('prayer');
  $('#tab-quran').onclick = () => showView('quran');
  $('#tab-fasting').onclick = () => showView('fasting');
  $('#tab-duas').onclick = () => showView('duas');
  $('#tab-settings').onclick = () => showView('settings');

  $('#main').addEventListener('click', (e) => {
    const tick = e.target.closest('[data-prayer]');
    if (tick) { togglePrayer(tick.dataset.prayer); return; }

    const fast = e.target.closest('[data-fast]');
    if (fast) {
      const k = fast.dataset.fast;
      if (state.fasts[k]) delete state.fasts[k];
      else state.fasts[k] = fastTypeOf(new Date(k + 'T00:00:00Z'));
      save();
      renderFasting();
      return;
    }

    const dua = e.target.closest('.dua__btn');
    if (dua) {
      const box = dua.closest('.dua');
      const open = box.classList.toggle('is-open');
      dua.setAttribute('aria-expanded', String(open));
      return;
    }
  });

  $('#fastPrev').onclick = () => shiftMonth(-1);
  $('#fastNext').onclick = () => shiftMonth(1);
  $$('#duaFilter .seg__btn').forEach((b) => {
    b.onclick = () => {
      duaGroup = b.dataset.duag;
      $$('#duaFilter .seg__btn').forEach((x) => x.classList.toggle('is-on', x === b));
      renderDuas();
    };
  });

  $('#locChip').onclick = () => showView('settings');
  $('#openSettingsFromPrayer').onclick = () => showView('settings');
  $('#quickLog').onclick = () => { showView('quran'); setTimeout(() => $('#logSubmit').focus(), 50); };

  // log controls
  $$('#logMode .seg__btn').forEach((b) => {
    b.onclick = () => {
      logMode = b.dataset.mode;
      $$('#logMode .seg__btn').forEach((x) => x.classList.toggle('is-on', x === b));
      if (logMode === 'pages') logValue = state.target || 4;
      if (logMode === 'toPage') logValue = Math.min(state.quran.done + 1, TOTAL_PAGES);
      if (logMode === 'surah') logValue = isLoaded() ? surahOfPage(Math.min(state.quran.done + 1, TOTAL_PAGES)) : 1;
      if (logMode === 'juz') logValue = isLoaded() ? juzOfPage(Math.min(state.quran.done + 1, TOTAL_PAGES)) : 1;
      renderLogControls();
    };
  });
  $('#logPlus').onclick = () => {
    const max = logMode === 'pages' ? TOTAL_PAGES : logMode === 'toPage' ? TOTAL_PAGES : logMode === 'surah' ? TOTAL_SURAHS : TOTAL_JUZ;
    logValue = Math.min(max, logValue + 1);
    renderLogControls();
  };
  $('#logMinus').onclick = () => { logValue = Math.max(1, logValue - 1); renderLogControls(); };
  $('#logSubmit').onclick = submitLog;

  // reader
  $$('#readerMode .seg__btn').forEach((b) => {
    b.onclick = () => {
      readerMode = b.dataset.rmode;
      $$('#readerMode .seg__btn').forEach((x) => x.classList.toggle('is-on', x === b));
      $('#surahSelect').hidden = readerMode !== 'surah';
      $('#pageSelect').hidden = readerMode !== 'page';
      renderReader();
    };
  });
  $('#surahSelect').onchange = renderReader;
  $('#pageSelect').onchange = renderReader;
  $('#readerPrev').onclick = () => {
    const sel = readerMode === 'surah' ? $('#surahSelect') : $('#pageSelect');
    sel.value = Math.max(1, (+sel.value || 1) - 1);
    renderReader();
  };
  $('#readerNext').onclick = () => {
    const sel = readerMode === 'surah' ? $('#surahSelect') : $('#pageSelect');
    const max = readerMode === 'surah' ? TOTAL_SURAHS : TOTAL_PAGES;
    sel.value = Math.min(max, (+sel.value || 1) + 1);
    renderReader();
  };
  $('#readerMark').onclick = () => {
    if (!isLoaded()) return;
    const p = readerMode === 'page' ? +$('#pageSelect').value : startPageOfSurah(+$('#surahSelect').value);
    state.quran.done = Math.max(0, Math.min(TOTAL_PAGES, p - 1));
    save();
    renderQuran();
    toast(`أصبحت في الصفحة ${p}`);
  };

  // settings: location
  $('#useGeo').onclick = requestGeo;
  $('#pickCityBtn').onclick = () => { $('#cityWrap').hidden = !$('#cityWrap').hidden; };
  $('#citySelect').onchange = (e) => {
    const c = cityById(e.target.value);
    if (!c) return;
    state.loc = { mode: 'city', lat: c.lat, lng: c.lng, tz: c.tz, label: c.ar };
    if (c.method) state.method = c.method; // sensible default for that country
    save(); timesCache = { key: '', value: null };
    renderAll();
    toast(`تم ضبط الموقع: ${c.ar}`);
  };
  $('#customWrap').hidden = false;
  $('#saveCustom').hidden = false;
  $('#saveCustom').onclick = () => {
    const lat = parseFloat($('#customLat').value);
    const lng = parseFloat($('#customLng').value);
    const tz = $('#customTz').value.trim() || deviceTimeZone();
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) { toast('أدخل إحداثيات صحيحة'); return; }
    state.loc = { mode: 'custom', lat, lng, tz, label: 'موقع مخصّص' };
    save(); timesCache = { key: '', value: null };
    renderAll();
    toast('تم حفظ الإحداثيات');
  };

  $('#methodSelect').onchange = (e) => {
    state.method = e.target.value;
    save(); timesCache = { key: '', value: null };
    renderAll();
  };
  $('#asrSelect').onchange = (e) => {
    state.asr = e.target.value;
    save(); timesCache = { key: '', value: null };
    renderAll();
  };

  $('#targetPlus').onclick = () => { state.target = Math.min(40, state.target + 1); save(); renderSettings(); renderToday(); };
  $('#targetMinus').onclick = () => { state.target = Math.max(1, state.target - 1); save(); renderSettings(); renderToday(); };

  $('#exportBtn').onclick = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `rafiq-ramadan-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $('#resetBtn').onclick = () => {
    if (!confirm('سيتم حذف كل ما سجّلته على هذا الجهاز. هل تريد المتابعة؟')) return;
    state = defaultState();
    save();
    timesCache = { key: '', value: null };
    renderAll();
    toast('تم حذف البيانات');
  };
}

function requestGeo() {
  if (!navigator.geolocation) { toast('جهازك لا يدعم تحديد الموقع، اختر مدينة'); return; }
  $('#locStatus').textContent = 'جارٍ تحديد موقعك…';
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.loc = {
        mode: 'geo',
        lat: +pos.coords.latitude.toFixed(4),
        lng: +pos.coords.longitude.toFixed(4),
        tz: deviceTimeZone(),
        label: 'موقعي الحالي',
      };
      save();
      timesCache = { key: '', value: null };
      renderAll();
      toast('تم تحديد موقعك');
    },
    (err) => {
      const msg = err.code === 1 ? 'لم تسمح بالوصول إلى موقعك، اختر مدينتك من القائمة' : 'تعذّر تحديد الموقع، اختر مدينتك من القائمة';
      $('#locStatus').textContent = msg;
      $('#cityWrap').hidden = false;
      toast(msg);
    },
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
  );
}

/* ------------------------------ render loop ------------------------------ */

function renderAll() {
  renderHeader();
  renderToday();
  if (currentView === 'prayer') renderPrayer();
  if (currentView === 'quran') renderQuran();
  if (currentView === 'fasting') renderFasting();
  if (currentView === 'duas') renderDuas();
  if (currentView === 'settings') renderSettings();
}

function tick() {
  const np = nextPrayer();
  const now = Date.now();
  if (np.at) {
    $('#nextCountdown').textContent = spanText(np.at.getTime() - now);
    renderDayRing(np, todayTimes(), now);
  }
  // refresh the iftar countdown only while that card is on screen
  const iftarCard = $('#iftarCard');
  if (currentView === 'today' && iftarCard && !iftarCard.hidden) {
    renderIftar(now, todayTimes());
  }
}

/* ------------------------------ boot ------------------------------ */

/* The free host injects a fixed badge (an iframe) at the bottom of the viewport.
   Measure how much of the screen it actually covers and reserve exactly that, so
   the tab bar, the toast and the end of every scroll sit above it. */
function fitHostBadge() {
  const frame = document.getElementById('nl-badge-frame') ||
    document.querySelector('iframe[id*="badge"], iframe[src*="/.netlify/"]');
  if (!frame) return false;
  const r = frame.getBoundingClientRect();
  if (!r.height || r.width === 0) return false;
  const covered = Math.max(0, Math.round(window.innerHeight - r.top));
  if (covered <= 0) return false;
  document.documentElement.style.setProperty('--host-badge-h', covered + 'px');
  document.body.classList.add('has-host-badge');
  return true;
}

function watchHostBadge() {
  if (!document.querySelector('script[data-nf-variant]') && !document.getElementById('nl-badge-frame')) return;
  if (fitHostBadge()) return;
  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (fitHostBadge() || tries > 20) clearInterval(timer);
  }, 250);
  window.addEventListener('resize', () => { fitHostBadge(); }, { passive: true });
  window.addEventListener('orientationchange', () => { setTimeout(fitHostBadge, 200); }, { passive: true });
}

function boot() {
  watchHostBadge();
  bindEvents();
  initFeatures({ getState: () => state, save, toast });
  renderHeader();
  renderToday();
  showView('today');
  setInterval(tick, 1000);
  // roll over to a new day
  setInterval(() => {
    const k = dayKey(new Date(), state.loc.tz);
    if (boot.day !== k) { boot.day = k; timesCache = { key: '', value: null }; renderAll(); }
  }, 30000);
  boot.day = dayKey(new Date(), state.loc.tz);

  // lazily pull the Quran text in the background
  loadQuran().then(() => {
    fillSelectors();
    renderQuote();
    if (currentView === 'quran') { renderQuran(); renderReader(); renderLogControls(); }
    if (currentView === 'today') renderToday();
  }).catch(() => {
    const r = $('#reader');
    if (r) r.innerHTML = '<p class="muted">تعذّر تحميل نص المصحف. التتبّع يعمل، ويمكن إعادة المحاولة بإعادة تحميل الصفحة.</p>';
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' })
      .then((reg) => { reg.update().catch(() => {}); })
      .catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', boot);
