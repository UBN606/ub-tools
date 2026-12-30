// load-translation.js — fetch an official Urantia Book translation at runtime.
//
// The Foundation's translations never live in this repo (rights). Instead the
// reader's browser downloads the official ZIP from urantia.org, extracts the
// single .txt inside it with no dependencies, parses it with parse-i18n.js, and
// caches the parsed papers in IndexedDB. The official file is not redistributed:
// it comes straight from the official source (or a relay of it) to the reader.
// When that fails, a different copy is used and labelled (see BACKUP_LANGS).
//
// Note (2026-10-01): urantia.org does not send CORS headers, so a direct
// browser fetch is blocked. The loader tries, in order: an optional
// same-origin copy (./i18n/, for local/dev — never committed), the official
// URL, then public CORS proxies for the same official file. If the Foundation
// ever adds Access-Control-Allow-Origin to their downloads, the direct fetch
// just starts working — that plus their permission is the clean production
// path.
import { parseTranslation } from './parse-i18n.js'

export const TRANSLATION_URLS = {
  es: 'https://www.urantia.org/sites/default/files/book/es/uf-spa-419-1993-1.9-txt.zip',
  fr: 'https://www.urantia.org/sites/default/files/book/fr/uf-fre-001-1960-3.5-txt.zip',
  ko: 'https://www.urantia.org/sites/default/files/book/ko/uf-kor-001-2000-1.4-txt.zip',
  pl: 'https://www.urantia.org/sites/default/files/book/pl/uf-pol-001-2010-1.5-txt.zip',
}
// Optional same-origin copies for local/dev use (never committed to the repo —
// see .gitignore). Tried before the network so the feature works fully offline
// when the official zips sit next to the app.
export const LOCAL_URLS = {
  es: './i18n/ub-i18n-es.zip',
  fr: './i18n/ub-i18n-fr.zip',
  ko: './i18n/ub-i18n-ko.zip',
  pl: './i18n/ub-i18n-pl.zip',
}
const CORS_PROXIES = [
  (url) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  (url) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
]

const LANG_NAMES = { es: 'Spanish', fr: 'French', ko: 'Korean', pl: 'Polish' }
const LOAD_ERROR = (lang) =>
  `Couldn't load the ${LANG_NAMES[lang] || ''} text — check your connection and try again.`.replace('  ', ' ')

// Backup source: Urantiapedia, where the app's English text already comes from. Browsers can
// load it directly, so it still works when the relays are down. Its wording is NOT the official
// files' (compared 2026-12-30, same words: French 98% of paragraphs, Polish 76%, Spanish 2%),
// so the papers are marked .backup and the app tells the reader. The official file is preferred
// and replaces a stored backup as soon as it can be downloaded.
export const BACKUP_LANGS = ['es', 'fr', 'pl']
export const backupUrl = (lang, paper) =>
  `https://raw.githubusercontent.com/JanHerca/urantiapedia/master/input/json/book-${lang}/Doc${String(paper).padStart(3, '0')}.json`

// Footnote numbers, markup and star separators are not part of the text.
const plainText = (t) => String(t || '')
  .replace(/<sup[^>]*>.*?<\/sup>/gs, '').replace(/<br[^>]*>/g, ' ').replace(/<[^>]+>/g, '')
  .replace(/footnote\{[^}]*\}/g, '').replace(/\{\d+\}/g, '').replace(/\$/g, '')
  .replace(/&deg;/g, '\u00b0').replace(/&frac14;/g, '\u00bc').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/\*/g, '').replace(/\s+/g, ' ').trim()

// One Urantiapedia paper in the shape parse-i18n.js produces.
export function fromBackup(doc) {
  return {
    paper_index: doc.paper_index,
    paper_title: plainText(doc.paper_title).replace(/^Documento \d+\.\s*/, ''),
    author: plainText(doc.author),
    sections: doc.sections.map((s) => ({
      section_index: s.section_index,
      section_ref: s.section_ref,
      section_title: plainText(s.section_title),
      paragraphs: (s.pars || []).map((p) => ({ ref: p.par_ref, pageref: p.par_pageref, text: plainText(p.par_content) })).filter((p) => p.text),
    })),
  }
}

// ---------- pure zip helpers (no dependencies) ----------
// These zips each hold exactly one deflated .txt file. We read the local file
// header by hand and inflate the raw deflate stream with DecompressionStream.

export function readFirstFile(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 30 || dv.getUint32(0, true) !== 0x04034b50) throw new Error('not a zip file')
  const method = dv.getUint16(8, true)
  const flags = dv.getUint16(6, true)
  let compSize = dv.getUint32(18, true)
  const fnLen = dv.getUint16(26, true)
  const extraLen = dv.getUint16(28, true)
  const start = 30 + fnLen + extraLen
  if ((flags & 0x08) || compSize === 0) {
    // A data descriptor follows the file data, so the true sizes live in the
    // central directory (this is how the official zips are written).
    let eocd = -1
    for (let i = bytes.length - 22; i >= 0; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
    }
    if (eocd < 0) throw new Error('zip directory not found')
    const cdOff = dv.getUint32(eocd + 16, true)
    const cd = new DataView(bytes.buffer, bytes.byteOffset + cdOff, 46)
    if (cd.getUint32(0, true) !== 0x02014b50) throw new Error('zip directory corrupt')
    const cdFnLen = cd.getUint16(28, true)
    const cdName = new Uint8Array(bytes.buffer, bytes.byteOffset + cdOff + 46, cdFnLen)
    const name = bytes.subarray(30, 30 + fnLen)
    const same = cdName.length === name.length && cdName.every((v, i) => v === name[i])
    if (!same) throw new Error('zip directory mismatch')
    compSize = cd.getUint32(20, true)
  }
  if (start + compSize > bytes.length) throw new Error('zip is truncated')
  return { method, data: bytes.subarray(start, start + compSize) }
}

export async function inflateRawDeflate(data) {
  // Zip entries are raw DEFLATE streams: 'deflate-raw' is the spec-correct
  // format ('deflate' means zlib-wrapped in some engines, including node).
  const input = new Blob([data]).stream()
  let stream = null
  for (const format of ['deflate-raw', 'deflate']) {
    try {
      stream = input.pipeThrough(new DecompressionStream(format))
      break
    } catch { /* this engine lacks the format; try the next */ }
  }
  if (!stream) throw new Error('no inflate support')
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function extractSingleTxt(bytes) {
  const { method, data } = readFirstFile(bytes)
  const raw = method === 8 ? await inflateRawDeflate(data)
    : method === 0 ? data
    : (() => { throw new Error('unsupported zip compression') })()
  return new TextDecoder('utf-8').decode(raw)
}

// ---------- storage (IndexedDB, injectable for tests) ----------
const DB = 'ub-studio'
const STORE = 'translations'

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no IndexedDB'))
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'))
  })
}

async function idbTx(mode, fn) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = fn(tx.objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('IndexedDB failed'))
  })
}

const defaultStorage = {
  get: (k) => idbTx('readonly', (s) => s.get(k)).catch(() => null),
  set: (k, v) => idbTx('readwrite', (s) => s.put(v, k)).catch(() => null),
}

// In-memory cache so a session never parses twice.
const memCache = new Map()
export const clearTranslationCache = () => memCache.clear()

async function fetchBytes(fetchFn, url) {
  // A source that never answers must not leave the reader waiting for good.
  const res = await fetchFn(url, { signal: globalThis.AbortSignal?.timeout?.(30000) })
  if (!res || !res.ok) throw new Error(`fetch failed: ${url}`)
  const buf = await res.arrayBuffer()
  return new Uint8Array(buf)
}

// The official file from the first source that delivers all 197 papers, or null.
async function fetchOfficial(fetchFn, lang, parseFn, authorProvider) {
  const url = TRANSLATION_URLS[lang]
  const attempts = [LOCAL_URLS[lang], url, ...CORS_PROXIES.map((p) => p(url))].filter(Boolean)
  for (const attempt of attempts) {
    let buf
    try { buf = await fetchBytes(fetchFn, attempt) }
    catch { continue } // try the next source
    try {
      const out = parseFn(await extractSingleTxt(buf), lang, authorProvider ? { englishAuthor: authorProvider } : {})
      const papers = Array.isArray(out) ? out : (out && out.docs)
      if (papers && papers.length === 197) return papers
    } catch { /* a relay's error page, not the book */ }
  }
  return null
}

// All 197 backup papers, or null if any one is missing.
async function fetchBackup(fetchFn, lang) {
  if (!BACKUP_LANGS.includes(lang)) return null
  const papers = new Array(197)
  let next = 0, failed = false
  const worker = async () => {
    while (!failed && next < 197) {
      const i = next++
      try { papers[i] = fromBackup(JSON.parse(new TextDecoder().decode(await fetchBytes(fetchFn, backupUrl(lang, i))))) }
      catch { failed = true }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return failed ? null : papers
}

// The promise's value, or null if it takes longer than ms.
const within = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), ms)
  promise.then((value) => { clearTimeout(timer); resolve(value) })
})

// Load (and cache) the parsed papers for a translation language.
// storage/fetchFn/parseFn are injectable so node --test can drive this.
// authorProvider(paperIndex) -> English author name: the Spanish text doesn't
// name its authors, so the parser backfills them from the English book.
// officialWait: how long the reader waits for the official file before the backup is fetched too.
export async function loadTranslation(lang, { storage, fetchFn = fetch, parseFn = parseTranslation, authorProvider, officialWait = 8000 } = {}) {
  if (!TRANSLATION_URLS[lang]) throw new Error('unknown language: ' + lang)
  if (memCache.has(lang)) return memCache.get(lang)
  const store = storage || defaultStorage
  const key = `ub-i18n-${lang}`
  const keep = async (record) => {
    try { await store.set(key, { ...record, savedAt: Date.now() }) } catch { /* cache is a nicety */ }
  }
  let saved = null
  try { saved = await store.get(key) } catch { /* fall through to fetch */ }
  if (saved?.papers?.length !== 197) saved = null

  let gotOfficial = false
  const loadOfficial = async () => {
    const papers = await fetchOfficial(fetchFn, lang, parseFn, authorProvider)
    if (papers) { gotOfficial = true; await keep({ papers }) }
    return papers
  }
  let papers = saved?.papers
  if (saved?.backup) {
    papers.backup = true
    loadOfficial() // not awaited: a later visit gets the official wording
  } else if (!saved) {
    const official = loadOfficial()
    papers = await within(official, officialWait)
    if (!papers) {
      const backup = await fetchBackup(fetchFn, lang)
      if (backup && !gotOfficial) {
        backup.backup = true
        papers = backup
        await keep({ papers, backup: true })
      }
    }
    if (!papers) papers = await official
  }
  if (!papers) throw new Error(LOAD_ERROR(lang))
  memCache.set(lang, papers)
  return papers
}
