/* features.js — install to home screen, prayer notifications, qibla.
   Notifications: the times are computed on the server with the same prayer.js the
   app uses, from the location and method this device sends up. Nothing else. */

const KAABA = { lat: 21.4225, lng: 39.8262 };
const FARD = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];
const ARP = { fajr: 'الفجر', dhuhr: 'الظهر', asr: 'العصر', maghrib: 'المغرب', isha: 'العشاء' };

let ctx = null;
let deferredPrompt = null;
let swReg = null;

/* GitHub Pages has no backend: the notifications card then explains that it is
   coming instead of showing a switch that cannot work. Set by host, so nothing
   has to be rebuilt for the two deployments. */
const API_BASE = new URL('api/', document.baseURI).href;
let backendOk = !location.hostname.endsWith('github.io');

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

export function initFeatures(c) {
  ctx = c;
  initInstall();
  initNotif();
  initQibla();
  refreshFeatures();
}

export function refreshFeatures() {
  renderNotif();
  renderQibla();
}

/* ------------------------------ install ------------------------------ */

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  window.matchMedia('(display-mode: fullscreen)').matches ||
  window.navigator.standalone === true;

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

function initInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    window.__rafiqInstallPrompt = true;
    showInstallCard();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    hideInstallCard();
    ctx.toast('تم تثبيت رفيق على الشاشة الرئيسية');
  });

  const btn = $('#installBtn');
  if (btn) {
    btn.addEventListener('click', async () => {
      if (!deferredPrompt) {
        // iOS: no prompt API, show the steps
        const steps = $('#installSteps');
        if (steps) { steps.hidden = false; }
        return;
      }
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      window.__rafiqInstallChoice = choice && choice.outcome;
      if (choice && choice.outcome === 'accepted') hideInstallCard();
      deferredPrompt = null;
    });
  }

  const dismiss = $('#installDismiss');
  if (dismiss) dismiss.addEventListener('click', () => {
    hideInstallCard();
    try { localStorage.setItem('rafiq.install.dismissed', '1'); } catch { /* ignore */ }
  });

  if (isStandalone()) hideInstallCard();
  else if (isIos()) { showInstallCard(); const s = $('#installSteps'); if (s) s.hidden = false; }
}

function showInstallCard() {
  if (isStandalone()) return;
  try { if (localStorage.getItem('rafiq.install.dismissed') === '1') return; } catch { /* ignore */ }
  const c = $('#installCard');
  if (c) c.hidden = false;
}

function hideInstallCard() {
  const c = $('#installCard');
  if (c) c.hidden = true;
}

/* ------------------------------ notifications ------------------------------ */

const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function b64ToU8(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration() {
  if (swReg) return swReg;
  if (!('serviceWorker' in navigator)) return null;
  swReg = await navigator.serviceWorker.ready;
  return swReg;
}

async function currentSub() {
  const reg = await registration();
  if (!reg) return null;
  return reg.pushManager.getSubscription();
}

function notifState() {
  const s = ctx.getState();
  if (!s.notif) s.notif = { on: false, lead: 10, prayers: { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true } };
  if (!s.notif.prayers) s.notif.prayers = { fajr: true, dhuhr: true, asr: true, maghrib: true, isha: true };
  return s.notif;
}

async function post(path, body) {
  const r = await fetch(API_BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  let j = {};
  try { j = await r.json(); } catch { /* ignore */ }
  if (r.status === 404 || r.status === 405) { backendOk = false; renderNotif(); }
  if (!r.ok) throw new Error(j.error || ('http ' + r.status));
  return j;
}

function payloadBody(sub) {
  const s = ctx.getState();
  const n = notifState();
  return {
    subscription: sub.toJSON ? sub.toJSON() : sub,
    loc: { lat: s.loc.lat, lng: s.loc.lng, tz: s.loc.tz, label: s.loc.label },
    method: s.method,
    asr: s.asr,
    lead: n.lead,
    prayers: FARD.filter((k) => n.prayers[k] !== false),
  };
}

async function enablePush() {
  if (!backendOk) { ctx.toast('التنبيهات هتشتغل قريب'); return false; }
  if (!pushSupported()) {
    ctx.toast('الإشعارات مش مدعومة في المتصفح ده');
    return false;
  }
  if (isIos() && !isStandalone()) {
    ctx.toast('على الآيفون: ثبّت التطبيق على الشاشة الرئيسية الأول، وبعدها شغّل الإشعارات');
    showInstallCard();
    return false;
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    ctx.toast(perm === 'denied' ? 'الإشعارات مرفوضة من إعدادات المتصفح' : 'لم يتم السماح بالإشعارات');
    renderNotif();
    return false;
  }

  const reg = await registration();
  let key = '';
  try {
    const r = await fetch(API_BASE + 'push-key', { headers: { 'cache-control': 'no-cache' } });
    key = (await r.json()).key || '';
  } catch { /* handled below */ }
  if (!key) { ctx.toast('تعذّر تجهيز الإشعارات على الخادم'); return false; }

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: b64ToU8(key),
    });
  }
  await post('subscribe', payloadBody(sub));
  const n = notifState();
  n.on = true;
  ctx.save();
  renderNotif();
  ctx.toast('تم تشغيل تنبيهات الصلاة');
  return true;
}

async function disablePush() {
  const sub = await currentSub();
  if (sub) {
    try { await post('unsubscribe', { subscription: sub.toJSON() }); } catch { /* still unsubscribe locally */ }
    try { await sub.unsubscribe(); } catch { /* ignore */ }
  }
  const n = notifState();
  n.on = false;
  ctx.save();
  renderNotif();
  ctx.toast('تم إيقاف التنبيهات');
}

async function syncPush() {
  const sub = await currentSub();
  if (!sub) return;
  try { await post('subscribe', payloadBody(sub)); } catch { /* offline: retry next open */ }
}

function initNotif() {
  const toggle = $('#notifToggle');
  if (toggle) {
    toggle.addEventListener('click', async () => {
      const n = notifState();
      toggle.disabled = true;
      try {
        if (n.on) await disablePush(); else await enablePush();
      } catch (e) {
        ctx.toast('تعذّر تشغيل الإشعارات: ' + (e.message || ''));
      } finally {
        toggle.disabled = false;
        renderNotif();
      }
    });
  }

  const seg = $('#leadSeg');
  if (seg) {
    seg.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-lead]');
      if (!b) return;
      const n = notifState();
      n.lead = Number(b.dataset.lead);
      ctx.save();
      renderNotif();
      if (n.on) syncPush();
    });
  }

  const prayers = $('#notifPrayers');
  if (prayers) {
    prayers.addEventListener('click', async (e) => {
      const b = e.target.closest('button[data-prayer]');
      if (!b) return;
      const n = notifState();
      const k = b.dataset.prayer;
      n.prayers[k] = n.prayers[k] === false;
      ctx.save();
      renderNotif();
      if (n.on) syncPush();
    });
  }

  const test = $('#notifTest');
  if (test) {
    test.addEventListener('click', async () => {
      const sub = await currentSub();
      if (!sub) { ctx.toast('شغّل التنبيهات الأول'); return; }
      test.disabled = true;
      try {
        await post('push-test', { endpoint: sub.endpoint });
        ctx.toast('اتبعث تنبيه تجريبي');
      } catch (e) {
        ctx.toast('فشل الإرسال: ' + (e.message || ''));
      } finally {
        test.disabled = false;
      }
    });
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      const d = e.data || {};
      if (d.type === 'push-received') {
        window.__rafiqPushLog = window.__rafiqPushLog || [];
        window.__rafiqPushLog.push({ title: d.title, body: d.body, at: d.at });
        ctx.toast(d.title || 'تنبيه');
      }
    });
  }

  // reflect reality: permission may be revoked in browser settings, sub may expire
  currentSub().then((sub) => {
    const n = notifState();
    const actuallyOn = !!sub && Notification.permission === 'granted';
    if (n.on !== actuallyOn) { n.on = actuallyOn; ctx.save(); renderNotif(); }
  }).catch(() => {});
}

function renderNotif() {
  const status = $('#notifStatus');
  const toggle = $('#notifToggle');
  const opts = $('#notifOpts');
  if (!status || !toggle) return;

  const n = notifState();
  const supported = pushSupported();
  const perm = supported ? Notification.permission : 'unsupported';

  if (!backendOk) {
    status.textContent = 'التنبيهات جاهزة في التطبيق وهتشتغل قريب. لحد ساعتها، المواقيت على الشاشة هي نفسها اللي هتوصلك.';
    toggle.hidden = true;
    if (opts) opts.hidden = true;
    return;
  }
  toggle.hidden = false;

  toggle.textContent = n.on ? 'إيقاف التنبيهات' : 'تشغيل التنبيهات';
  toggle.classList.toggle('btn--primary', !n.on);
  toggle.classList.toggle('btn--ghost', n.on);
  if (opts) opts.hidden = !n.on;

  if (!supported) status.textContent = 'المتصفح ده مش بيدعم الإشعارات.';
  else if (perm === 'denied') status.textContent = 'الإشعارات مرفوضة من إعدادات المتصفح. افتح إعدادات الموقع واسمح بها.';
  else if (n.on) status.textContent = `شغّالة على الجهاز ده — قبل كل صلاة بـ ${n.lead === 0 ? 'وقتها' : n.lead + ' دقائق'}.`;
  else status.textContent = 'من غير تنبيهات، التطبيق بيتنسى. شغّلها مرة واحدة وخلاص.';

  if (seg_ok()) {
    $$('#leadSeg button').forEach((b) => {
      const on = Number(b.dataset.lead) === n.lead;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  $$('#notifPrayers button').forEach((b) => {
    const on = n.prayers[b.dataset.prayer] !== false;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function seg_ok() { return !!$('#leadSeg'); }

/* ------------------------------ qibla ------------------------------ */

export function qiblaBearing(lat, lng) {
  const toRad = Math.PI / 180;
  const p1 = lat * toRad;
  const p2 = KAABA.lat * toRad;
  const dl = (KAABA.lng - lng) * toRad;
  const y = Math.sin(dl);
  const x = Math.cos(p1) * Math.tan(p2) - Math.sin(p1) * Math.cos(dl);
  const b = Math.atan2(y, x) / toRad;
  return (b + 360) % 360;
}

export function kaabaDistanceKm(lat, lng) {
  const toRad = Math.PI / 180;
  const R = 6371;
  const dLat = (KAABA.lat - lat) * toRad;
  const dLng = (KAABA.lng - lng) * toRad;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat * toRad) * Math.cos(KAABA.lat * toRad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

let compassOn = false;
let heading = null;

function renderQibla() {
  const el = $('#qiblaBearing');
  if (!el || !ctx) return;
  const s = ctx.getState();
  const b = qiblaBearing(s.loc.lat, s.loc.lng);
  el.textContent = `من الشمال ${Math.round(b)}°`;
  const txt = $('#qiblaText');
  if (txt) txt.textContent = `اتجاه الكعبة من ${s.loc.label || 'موقعك'} على بعد ${kaabaDistanceKm(s.loc.lat, s.loc.lng).toLocaleString('ar-EG')} كم.`;
  applyNeedle(b);
  window.__rafiqQibla = { bearing: Math.round(b * 10) / 10, distanceKm: kaabaDistanceKm(s.loc.lat, s.loc.lng) };
}

function applyNeedle(bearing) {
  const needle = $('#qiblaNeedle');
  const dial = $('#qiblaDial');
  if (!needle) return;
  const rot = heading == null ? bearing : (bearing - heading);
  needle.style.transform = `rotate(${rot}deg)`;
  if (dial) dial.classList.toggle('is-live', heading != null);
}

function onOrient(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
  else if (typeof e.alpha === 'number') h = (360 - e.alpha) % 360;
  if (h == null) return;
  heading = h;
  const s = ctx.getState();
  applyNeedle(qiblaBearing(s.loc.lat, s.loc.lng));
  const txt = $('#qiblaText');
  if (txt) txt.textContent = `بوصلة الجهاز: ${Math.round(h)}° • اتجاه الكعبة ${Math.round(qiblaBearing(s.loc.lat, s.loc.lng))}°`;
}

async function startCompass() {
  if (typeof DeviceOrientationEvent === 'undefined') {
    ctx.toast('الجهاز ده مافيهوش بوصلة');
    return;
  }
  try {
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      const p = await DeviceOrientationEvent.requestPermission();
      if (p !== 'granted') { ctx.toast('لم يتم السماح بالبوصلة'); return; }
    }
  } catch { /* ignore */ }
  window.addEventListener('deviceorientationabsolute', onOrient, true);
  window.addEventListener('deviceorientation', onOrient, true);
  compassOn = true;
  const btn = $('#qiblaCompass');
  if (btn) btn.textContent = 'البوصلة شغّالة';
  if (heading == null) ctx.toast('لو القراءة مش بتتغير، لفّ الجهاز شوية');
}

function initQibla() {
  const btn = $('#qiblaCompass');
  if (btn) btn.addEventListener('click', startCompass);
  renderQibla();
}
