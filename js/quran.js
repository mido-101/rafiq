/* quran.js — lazily loads the bundled Uthmani text (Tanzil, CC BY 3.0)
   and exposes page/juz/surah lookups used by the tracker and the reader. */

let data = null;
let loading = null;

/* The text is ~1.4 MB raw. Serve the gzipped copy when the browser can
   decompress it itself (300 KB on the wire), else fall back to plain JSON. */
async function fetchQuranJson() {
  // single-file build: the text is embedded, no fetch needed
  if (typeof window !== 'undefined' && window.__QURAN_DATA__) return window.__QURAN_DATA__;
  if (typeof DecompressionStream !== 'undefined' && typeof Response !== 'undefined') {
    try {
      const r = await fetch('data/quran.json.gz', { cache: 'force-cache' });
      if (r.ok && !r.headers.get('content-encoding')) {
        const stream = r.body.pipeThrough(new DecompressionStream('gzip'));
        return await new Response(stream).json();
      }
    } catch (e) { /* fall through to the plain file */ }
  }
  const r = await fetch('data/quran.json', { cache: 'force-cache' });
  if (!r.ok) throw new Error('quran ' + r.status);
  return r.json();
}

export const TOTAL_PAGES = 604;
export const TOTAL_JUZ = 30;
export const TOTAL_SURAHS = 114;
export const TOTAL_AYAT = 6236;

export function loadQuran() {
  if (data) return Promise.resolve(data);
  if (loading) return loading;
  loading = fetchQuranJson()
    .then((json) => {
      const v = json.verses; // [surah, ayah, text]
      const pageOfVerse = new Uint16Array(v.length);
      const firstVerseOfPage = new Uint16Array(TOTAL_PAGES + 2);
      const firstVerseOfSurah = new Uint16Array(TOTAL_SURAHS + 2);
      const firstVerseOfJuz = new Uint16Array(TOTAL_JUZ + 2);

      const pageStarts = new Map(json.pages.map((p) => [`${p.s}:${p.a}`, p.p]));
      const juzStarts = new Map(json.juzs.map((j) => [`${j.s}:${j.a}`, j.j]));

      let page = 1;
      let juz = 1;
      for (let i = 0; i < v.length; i++) {
        const key = `${v[i][0]}:${v[i][1]}`;
        if (pageStarts.has(key)) page = pageStarts.get(key);
        if (juzStarts.has(key)) juz = juzStarts.get(key);
        pageOfVerse[i] = page;
        if (v[i][1] === 1) {
          firstVerseOfSurah[v[i][0]] = i;
          if (!firstVerseOfPage[page]) firstVerseOfPage[page] = i;
        }
        if (!firstVerseOfPage[page]) firstVerseOfPage[page] = i;
        if (!firstVerseOfJuz[juz]) firstVerseOfJuz[juz] = i;
      }

      // page -> first verse index for every page (fill gaps)
      let last = 0;
      for (let p = 1; p <= TOTAL_PAGES; p++) {
        if (firstVerseOfPage[p]) last = firstVerseOfPage[p];
        else firstVerseOfPage[p] = last;
      }

      data = {
        ...json,
        pageOfVerse,
        firstVerseOfPage,
        firstVerseOfSurah,
        firstVerseOfJuz,
        verseKeyToIndex: new Map(v.map((x, i) => [`${x[0]}:${x[1]}`, i])),
      };
      return data;
    })
    .catch((e) => { loading = null; throw e; });
  return loading;
}

export function isLoaded() { return !!data; }

/** last page of a surah (1-based) */
export function endPageOfSurah(n) {
  const i = data.firstVerseOfSurah[n + 1] ? data.firstVerseOfSurah[n + 1] - 1 : data.verses.length - 1;
  return data.pageOfVerse[i];
}

export function endPageOfJuz(j) {
  const i = data.firstVerseOfJuz[j + 1] ? data.firstVerseOfJuz[j + 1] - 1 : data.verses.length - 1;
  return data.pageOfVerse[i];
}

export function startPageOfSurah(n) {
  return data.pageOfVerse[data.firstVerseOfSurah[n]];
}

export function juzOfPage(p) {
  for (let j = TOTAL_JUZ; j >= 1; j--) {
    const startIdx = data.firstVerseOfJuz[j];
    if (data.pageOfVerse[startIdx] <= p) return j;
  }
  return 1;
}

export function surahOfPage(p) {
  const idx = data.firstVerseOfPage[Math.min(Math.max(p, 1), TOTAL_PAGES)];
  return data.verses[idx][0];
}

export function versesOfPage(p) {
  const start = data.firstVerseOfPage[p];
  const end = p < TOTAL_PAGES ? data.firstVerseOfPage[p + 1] : data.verses.length;
  return data.verses.slice(start, end);
}

export function versesOfSurah(n) {
  const start = data.firstVerseOfSurah[n];
  const end = data.firstVerseOfSurah[n + 1] ?? data.verses.length;
  return data.verses.slice(start, end);
}

export function surahMeta(n) { return data.surahs[n - 1]; }
export function allSurahs() { return data.surahs; }
export function juzStarts() { return data.juzs; }
export function basmala() { return data.basmala; }
