// UB Tools Studio: the interface. The engine (engine.js) runs the repository's own tools.
import { loadEngine } from './engine.js'
import { citeLine, copyText, shareQuote, quotePicture, shareRowHTML, shareTo } from './share.js'
import { parseRefParam, expandRange, isValidRef, refLink } from './deep-link.js'
import { renderReadAlong } from './readalong.js'
import { loadTopics, findTopics } from './topics.js'
import { THEME_KEY, SIZE_KEY, SIZE_DEFAULT, SIZE_MIN, SIZE_MAX, resolveTheme, oppositeTheme, parseStoredTheme, parseStoredSize, applyTheme, applySize, migrateLegacyBig, themeToggleState, STYLE_KEY, parseStoredStyle, nextStyle, applyStyle, lookToggleState } from './a11y.js'
import { initPWA } from './pwa.js'
import { answer, looksGarbled, speech, listener, englishVoices, whenVoices, chooseVoice } from './ask.js'
import { EDGE_VOICES, EDGE_DEFAULT, edgeOptionValue, edgeAvailable } from './edge-voices.js'
import { askLabels, forwardText, placeLine, toggleLangs } from './ask-format.js'
import { detectLang } from './lang-detect.js'
import { answerIn, buildByRef } from './ask-i18n.js'
import { loadTranslation } from './load-translation.js'
import { READ_LANG_KEY, normalizeReadLang, resolveReadParagraph, whereLine } from './read-lang.js'
import { sendMissed, shouldLogMiss, notHelpfulQuestion } from './feedback.js'
import './embed-quote.js' // sets window.UBQuoteWidget: the checked quote bank, one a day
import { chatIntent, trimChat, STARTERS } from './chat.js'
import { buildVocab, correctQuestion } from './spell.js'
import { COMPANION_KEY, parseSettings, normalizeUrl, isLocalUrl, listModels, chat, understandMessages, parseUnderstanding, welcomeMessages, guardIntro } from './companion.js'

const $ = (id) => document.getElementById(id)
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v) } catch { return d } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* private window */ } },
}
const REF_ONLY = /^\s*(\d{1,3}:\d{1,2}\.\d{1,3})(\s*[,;\s]\s*\d{1,3}:\d{1,2}\.\d{1,3})*\s*$/
const LABELS = {
  'mexico-central-america': 'Mexico and Central America', 'south-america': 'South America and Peru',
  'north-america-red-race': 'North America and the red race', pacific: 'The Pacific and Polynesia', japan: 'Japan',
  china: 'China', tibet: 'Tibet', india: 'India', egypt: 'Egypt', africa: 'Africa', mesopotamia: 'Mesopotamia',
  europe: 'Europe', 'orange-race': 'The orange race', 'blue-race': 'The blue race',
}
const label = (id) => LABELS[id] || id.replace(/^name:/, '').replace(/^"(.+)".*$/, '$1')

// Where "Didn't find it?" sends the question. Derek sets this address.
const FEEDBACK_EMAIL = 'discosteed8@gmail.com'
// Auto-logging endpoint for missed questions (Google Apps Script web app).
// Empty = off (the email button above is the only feedback). Paste the URL
// here after deploying server/feedback-logger/Code.gs, then push.
const FEEDBACK_ENDPOINT = 'https://script.google.com/macros/s/AKfycbzuup7n0SofxW1vRWIL6GVRjDtRSWEJKzSqPMgUf7ht6TqzVbJuXqSin59ta-lM9qE3/exec'
// "Go deeper" links to Urantia Book Network articles: at most one quiet line, only when an article
// cites a paragraph of the answer. OFF until the corrected site is deployed (Derek, 2026-09-28):
// the live site still carries errors fixed on the w1-receipts branch.
const UBN_LINKS_LIVE = false
let UBN = null
fetch(new URL('./ubn-articles.json', import.meta.url)).then((r) => r.json()).then((j) => { UBN = j }).catch(() => {})
function goDeeper(refs) {
  if (!UBN_LINKS_LIVE || !UBN) return ''
  let best = null, n = 0
  for (const a of UBN.articles) {
    const hit = refs.filter((r) => a.refs.includes(r)).length
    if (hit > n) { best = a; n = hit }
  }
  if (!best) return ''
  const cited = refs.filter((r) => best.refs.includes(r))
  return `<p class="deeper">Go deeper: the Urantia Book Network article <a href="${UBN.site}${encodeURIComponent(best.slug)}" target="_blank" rel="noopener">${esc(best.title)}</a> discusses ${cited.slice(0, 3).map(esc).join(', ')}.</p>`
}
let E = null
let mode = 'ask'
let current = null // ref shown in the tablet
let lastList = []  // refs in the result list, for highlighting the open one
const player = { items: [], i: 0, gen: 0, paused: false } // the reading-aloud queue

// ---------- boot ----------
const status = $('status')
const fill = $('groove-fill')
loadEngine((done, total, source) => {
  fill.style.width = `${(done / total) * 100}%`
  status.textContent = `Reading the book from ${source}: ${done} of ${total} documents`
}).then((engine) => {
  E = engine
  status.textContent = `${E.paragraphs.toLocaleString()} paragraphs ready`
  status.classList.add('ready')
  loadTopics().catch(() => {})
  renderReadAlong($('listen-slab'), E, { esc, store, startReading, setView })
  // One voice at a time: when the read-along narration starts, stop any TTS
  // voice (the reverse direction — TTS stopping narration — is in speech.stop()).
  document.addEventListener('readalong:playing', () => speech.stopTTS())
  $('groove').classList.add('done')
  for (const el of [$('q'), $('draft'), $('go')]) el.disabled = false
  $('q').focus()
  const u = new URL(location.href)
  if (u.searchParams.get('q')) { $('q').value = u.searchParams.get('q'); setMode(u.searchParams.get('mode') || 'ask'); submit() }
  // Standalone ?mode= (PWA shortcuts, shared links): switch tabs without a query.
  else if (u.searchParams.get('mode') && tabs.some((t) => t.dataset.mode === u.searchParams.get('mode'))) { setMode(u.searchParams.get('mode')) }
  else handleRefLink()
  showToday()
}).catch((err) => {
  status.textContent = 'The book could not be loaded'
  $('hint').innerHTML = `The book text did not load (${esc(err.message)}). Check your connection and reload. If you run the tools from a copy of the repository, run <code>node fetch-data.js</code> there first.`
})

// ---------- "When you need it": passages for a hard day, chosen and approved by hand ----------
const NEEDS = [
  { label: 'Grief', refs: ['47:3.1', '2:4.1'] },
  { label: 'Worry', refs: ['48:7.21'] },
  { label: 'Loneliness', refs: ['101:10.7'] },
  { label: 'Fear', refs: ['131:1.9'] },
]

// ---------- today's passage: shown on an empty Ask screen ----------
function showToday() {
  const box = $('results')
  if (!E || mode !== 'ask' || box.innerHTML.trim()) return
  const d = new Date() // the reader's own calendar day
  const t = window.UBQuoteWidget?.pick(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())))
  if (!t) return
  box.innerHTML = `<div class="today"><h2>Today's passage</h2><p class="a-text">${esc(t.q)}</p><p class="a-cite"><span class="cite-chip">${esc(t.c)}</span></p><button type="button" class="soft">Read it in the book</button></div>`
  box.querySelector('.today button').addEventListener('click', () => openRef(t.c))
  box.insertAdjacentHTML('beforeend', `<div class="today needs"><h2>When you need it</h2><div class="chips wrap">${NEEDS.map((n, i) => `<button type="button" class="chip" data-need="${i}">${esc(n.label)}</button>`).join('')}</div></div>`)
  box.querySelectorAll('[data-need]').forEach((b) => b.addEventListener('click', () => {
    const n = NEEDS[Number(b.dataset.need)]
    // Shown whole: a passage cut short can lose the very line it was chosen for.
    box.innerHTML = `<div class="summary"><h2>${esc(n.label)}</h2><p>The book's own words.</p></div><ol class="answer supporting">${E.search.getParagraphs(n.refs).map((p) => `<li><p class="a-ref"><span class="cite-chip">${esc(p.ref)}</span></p><p class="a-where">${esc(p.paperTitle)}. ${esc(p.section)}.</p><p class="a-text">${esc(p.text.replace(/<[^>]+>/g, '').replace(/\*/g, ''))}</p><div class="a-actions"><button type="button" class="soft" data-open="${esc(p.ref)}">See it in the book</button></div></li>`).join('')}</ol>`
    box.querySelectorAll('[data-open]').forEach((x) => x.addEventListener('click', () => openRef(x.dataset.open)))
    revealResults()
  }))
}

// ---------- shareable citation links (?ref=) ----------
function handleRefLink() {
  const box = $('results')
  const fail = (msg) => {
    box.innerHTML = `<div class="summary"><h2>Shared passage</h2><p>${esc(msg)}</p></div><p class="empty">The link you opened names a paragraph the Studio cannot show. Check the link, or look the passage up by its number, like 180:2.1.</p>`
  }
  const { refs, ranges, error } = parseRefParam(location.search)
  if (error) { fail(error); return }
  if (!refs.length && !ranges.length) return // no ?ref=: nothing to do
  const bad = [], ok = []
  for (const r of refs) (isValidRef(r, E.byRef) ? ok : bad).push(r)
  const grown = []
  for (const { start, end } of ranges) {
    const ex = isValidRef(start, E.byRef) && isValidRef(end, E.byRef) ? expandRange(start, end, E.order) : []
    if (ex.length) grown.push(...ex)
    else bad.push(`${start}-${end}`)
  }
  if (bad.length) { fail(`"${esc(bad[0])}" is not in this edition of the book.`); return }
  const all = [...new Set([...ok, ...grown])]
  if (!all.length) { fail('This link names no paragraph.'); return }
  renderList(all.map((ref) => ({ ref })), {
    title: all.length === 1 ? `Paragraph ${all[0]}` : `${all.length} paragraphs`,
    sub: 'Opened from a shared link.',
  })
  openRef(all[0])
}

// ---------- top-level views: Read, Listen, Plans, Quiz, Explore, Tools ----------
import { renderExploreView } from './explore.js'
import { renderPlansView } from './plans.js'
import { renderQuizView } from './quiz.js'
import { renderToolsView } from './tools.js'
const VIEWS = ['read', 'listen', 'plans', 'quiz', 'explore', 'tools']
const viewInited = {}
function placeTopThumb() {
  const on = document.querySelector('.topnav [aria-current="true"]')
  const thumb = document.querySelector('.topnav-thumb')
  if (!on || !thumb) return
  thumb.style.width = `${on.offsetWidth}px`
  thumb.style.height = `${on.offsetHeight}px`
  thumb.style.transform = `translate(${on.offsetLeft - 5}px, ${on.offsetTop - 5}px)`
}
function initView(v) {
  if (v === 'explore') renderExploreView($('explore-slab'), { esc, openRef, copyText, setView })
  if (v === 'tools') renderToolsView($('tools-slab'), { esc, setView, openRef })
  if (v === 'plans') renderPlansView($('plans-slab'), E, { esc, store, openRef: (ref) => { setView('read'); openRef(ref) } })
  if (v === 'quiz') {
    renderQuizView($('quiz-slab'), E, { esc, store })
    // Reveal links use the ?ref= format: open them in the Read view without losing quiz state.
    $('quiz-slab').addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="?ref="]')
      if (!a) return
      e.preventDefault()
      const ref = decodeURIComponent(a.getAttribute('href').slice(5))
      setView('read'); openRef(ref)
    })
  }
}
function setView(v) {
  if (!VIEWS.includes(v)) v = 'read'
  stopReading()
  for (const x of VIEWS) {
    $(`view-${x}`).hidden = x !== v
    const b = document.querySelector(`.topnav [data-view="${x}"]`)
    if (b) b.setAttribute('aria-current', String(x === v))
  }
  placeTopThumb()
  if (v === 'read') { placeThumb(); closeTablet() }
  if (E && !viewInited[v]) { viewInited[v] = true; initView(v) }
}
document.querySelectorAll('.topnav [data-view]').forEach((b) =>
  b.addEventListener('click', () => setView(b.dataset.view)))
addEventListener('resize', placeTopThumb)
document.fonts?.ready.then(placeTopThumb)

// ---------- modes ----------
const tabs = [...document.querySelectorAll('.modes button')]
function placeThumb() {
  const on = tabs.find((t) => t.dataset.mode === mode)
  const thumb = document.querySelector('.modes-thumb')
  thumb.style.width = `${on.offsetWidth}px`
  thumb.style.transform = `translateX(${on.offsetLeft - 5}px)`
}
function setMode(m) {
  stopReading()
  mode = m
  for (const t of tabs) { const on = t.dataset.mode === m; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1 }
  $('panel').setAttribute('aria-labelledby', `tab-${m}`)
  const check = m === 'check'
  $('q').hidden = check
  $('draft').hidden = !check
  const ask = m === 'ask'
  $('mic').hidden = !ask || !mic
  $('q-label').textContent = check ? 'Paste a draft' : ask ? 'Ask a question' : m === 'places' ? 'A place or people' : 'Search the book'
  $('q').placeholder = ask ? 'Type a short question' : m === 'places' ? 'A place or people, like Maya, Peru or Easter Island' : 'Words, a phrase, or a reference like 180:2.1'
  $('go').textContent = check ? 'Check draft' : ask ? 'Ask the book' : m === 'places' ? 'Show every paragraph' : 'Search'
  $('hint').textContent = ask
    ? 'This searches the book, it is not a chatbot. Short questions work best. You will see the book\'s own words, with where to find them. Tap a question below to try it.'
    : check
    ? 'Checks each quote against its citation, every claim credited to the book, and whether the draft left paragraphs on its subject unread.'
    : m === 'places'
      ? 'Modern names find the book\'s own: Maya finds Mexico and Central America. Read every paragraph before saying what the book says.'
      : 'Whole words: "vine" finds vine and vines, never "divine". Quote only the full text shown on the right.'
  renderChips()
  placeThumb()
  $('results').innerHTML = ''
  closeTablet()
  showToday()
  ;(check ? $('draft') : $('q')).focus()
}
tabs.forEach((t) => {
  t.addEventListener('click', () => setMode(t.dataset.mode))
  t.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(t)
    const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : -1
    if (j >= 0) { e.preventDefault(); tabs[j].focus(); setMode(tabs[j].dataset.mode) }
  })
})
const mic = listener((text) => { $('q').value = text; submit() }, (on) => $('mic').classList.toggle('listening', on))
$('mic').addEventListener('click', () => { try { mic.start() } catch { mic.stop() } })
whenVoices(() => {
  const list = englishVoices()
  if (!list.length) return
  let saved = null
  try { saved = localStorage.getItem('voice') } catch {}
  const sel = $('voice')
  const localOpts = (edgeFirst) =>
    list.map((v) => `<option value="${esc(v.name)}">${esc(v.name.replace(/^Microsoft /, '').replace(/ Online \(Natural\).*$/, ' (natural)').replace(/ - English.*$/, ''))}</option>`).join('')
  const paint = (edgeVoices) => {
    const edgeOpts = edgeVoices.map((v) => `<option value="${esc(edgeOptionValue(v.id))}">${esc(v.label)} (Edge)</option>`).join('')
    sel.innerHTML = edgeOpts + localOpts()
    const values = [...edgeVoices.map((v) => edgeOptionValue(v.id)), ...list.map((v) => v.name)]
    sel.value = values.includes(saved) ? saved : (edgeVoices.length ? edgeOptionValue(EDGE_DEFAULT) : list[0].name)
  }
  paint([])
  $('voice-wrap').hidden = false
  // The website's Edge neural voices (Andrew, Ava, …) appear at the top of the
  // menu when its TTS endpoint answers; otherwise the menu stays device-only.
  edgeAvailable().then((ok) => { if (ok) paint(EDGE_VOICES) })
})
$('voice').addEventListener('change', (e) => { chooseVoice(e.target.value); speech.say('This is how I will read to you.') })
// --- display accessibility: theme + text size (see a11y.js) ---
const mqDark = matchMedia('(prefers-color-scheme: dark)')
let theme = resolveTheme(store.get(THEME_KEY, null), mqDark.matches)
let size = parseStoredSize(store.get(SIZE_KEY, null))
if (size == null) size = migrateLegacyBig(store.get('big', true)) // old single toggle
const themeBtn = $('theme-toggle')
const lookBtn = $('look-toggle')
let look = parseStoredStyle(JSON.stringify(store.get(STYLE_KEY, null)))
const sizeCycle = $('size-cycle')
const SIZE_LABELS = ['A−', 'A', 'A+', 'A++']
const applyDisplay = () => {
  applyTheme(document, theme); applySize(document, size)
  const st = themeToggleState(theme)
  themeBtn.setAttribute('aria-pressed', String(st.pressed))
  themeBtn.setAttribute('aria-label', st.label)
  themeBtn.innerHTML = st.shortLabel
  applyStyle(document, look)
  const lk = lookToggleState(look)
  lookBtn.setAttribute('aria-pressed', String(lk.pressed))
  lookBtn.setAttribute('aria-label', lk.label)
  lookBtn.innerHTML = lk.shortLabel
  sizeCycle.textContent = SIZE_LABELS[size]
  sizeCycle.setAttribute('aria-label', `Text size: ${['compact', 'default', 'large', 'extra large'][size]}. Tap to change.`)
  placeThumb()
}
themeBtn.addEventListener('click', () => { theme = oppositeTheme(theme); store.set(THEME_KEY, theme); applyDisplay() })
lookBtn.addEventListener('click', () => { look = nextStyle(look); store.set(STYLE_KEY, look); applyDisplay() })
sizeCycle.addEventListener('click', () => { size = size >= SIZE_MAX ? SIZE_MIN : size + 1; store.set(SIZE_KEY, size); applyDisplay() })
// follow the device until the user picks a theme explicitly
mqDark.addEventListener?.('change', (e) => {
  if (parseStoredTheme(store.get(THEME_KEY, null)) == null) { theme = e.matches ? 'dark' : 'light'; applyDisplay() }
})
applyDisplay()
setMode('ask')
tabs.forEach((t) => { t.tabIndex = t.getAttribute('aria-selected') === 'true' ? 0 : -1 })
addEventListener('resize', placeThumb)
document.fonts?.ready.then(placeThumb)
placeThumb()
placeTopThumb()

function renderChips() {
  const box = $('chips')
  if (mode === 'ask') {
    box.innerHTML = STARTERS.map((q) => `<button type="button" class="chip">${esc(q)}</button>`).join('')
    box.classList.add('wrap')
    box.hidden = false
    box.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => { $('q').value = c.textContent; submit() }))
    return
  }
  box.classList.remove('wrap')
  if (mode !== 'places') { box.hidden = true; box.innerHTML = ''; return }
  const ids = ['mexico-central-america', 'south-america', 'pacific', 'japan', 'india', 'egypt', 'europe', 'orange-race', 'blue-race']
  box.innerHTML = ids.map((id) => `<button type="button" class="chip" data-id="${id}">${esc(LABELS[id])}</button>`).join('')
  box.hidden = false
  box.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => { $('q').value = c.textContent; runPlaces(c.dataset.id, c.textContent) }))
}

// ---------- submit ----------
$('ask').addEventListener('submit', (e) => { e.preventDefault(); submit() })
$('draft').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit() } })
// After a tap on Ask or Search, bring the results onto the screen: on a phone with large
// text they start below the fold, and a screen that doesn't change reads as "it didn't work".
let pendingScroll = false
function revealResults() {
  if (!pendingScroll) return
  pendingScroll = false
  const box = $('results')
  if (!box.firstElementChild) return
  // 'instant' overrides the stylesheet's smooth scrolling: a smooth scroll is cut short by
  // a tap or another scroll while it runs, and then the answer still sits below the fold.
  box.scrollIntoView({ behavior: 'instant', block: 'start' })
}
function submit() {
  if (!E) return
  pendingScroll = true
  dispatch()
  revealResults()
}
function dispatch() {
  if (mode === 'check') return runCheck($('draft').value)
  const q = $('q').value.trim()
  if (!q) return
  if (mode === 'places') return runPlaces(q)
  if (mode === 'ask' && !REF_ONLY.test(q)) {
    const lang = detectLang(q)
    if (lang === 'en' && companionWants(q)) return runCompanionAsk(q)
    return runAsk(q, 5, lang)
  }
  if (REF_ONLY.test(q)) {
    const refs = q.match(/\d{1,3}:\d{1,2}\.\d{1,3}/g)
    renderList(refs.map((r) => ({ ref: r })), { title: refs.length === 1 ? 'Reference' : `${refs.length} references`, sub: '' })
    return openRef(refs[0])
  }
  runSearch(q)
}

// ---------- reading aloud: one player, always visible while reading ----------
// A queue of paragraphs, read one at a time. The player at the bottom shows which one is being
// read ("Reading 2 of 5"), with Previous, Pause, Stop and Next; the paragraph itself is lit up.
function lightUp() {
  document.querySelectorAll('.now-reading').forEach((el) => el.classList.remove('now-reading'))
  const it = player.items[player.i]
  if (!it) return
  it.el?.classList.add('now-reading')
  it.el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
  $('p-label').textContent = player.items.length > 1 ? `Reading ${player.i + 1} of ${player.items.length}` : 'Reading'
  $('p-ref').textContent = it.ref
  $('p-prev').disabled = player.i === 0
  $('p-next').disabled = player.i >= player.items.length - 1
  $('p-pause').textContent = 'Pause'
  player.paused = false
}
function playAt(i) {
  const gen = ++player.gen
  player.i = i
  lightUp()
  $('player').hidden = false
  const it = player.items[i]
  speech.say(it.text, () => {
    if (gen !== player.gen) return // stopped or skipped: this reading is over
    if (player.i < player.items.length - 1) playAt(player.i + 1)
    else stopReading()
  })
}
function startReading(items, i = 0) { speech.stop(); player.items = items; playAt(i) }
function stopReading() {
  player.gen++
  speech.stop()
  player.items = []
  $('player').hidden = true
  document.querySelectorAll('.now-reading').forEach((el) => el.classList.remove('now-reading'))
}
$('p-stop').addEventListener('click', stopReading)
$('p-prev').addEventListener('click', () => { if (player.i > 0) { player.gen++; speech.stop(); playAt(player.i - 1) } })
$('p-next').addEventListener('click', () => { if (player.i < player.items.length - 1) { player.gen++; speech.stop(); playAt(player.i + 1) } })
$('p-pause').addEventListener('click', () => {
  if (player.paused) { speech.resume(); player.paused = false; $('p-pause').textContent = 'Pause' }
  else { speech.pause(); player.paused = true; $('p-pause').textContent = 'Resume' }
})
addEventListener('keydown', (e) => { if (e.key === 'Escape' && player.items.length) stopReading() })
addEventListener('pagehide', stopReading)
document.addEventListener('visibilitychange', () => { if (document.hidden) stopReading() })

// ---------- ask ----------
function runAsk(q, max = 5, lang = 'en', { exact = false, asked = null } = {}) {
  if (lang !== 'en') return runAskI18n(q, max, lang)
  stopReading()
  const L = askLabels(lang)
  if (!exact) {
    const intent = chatIntent(q)
    // "Tell me more" continues the last answer with more of the book's passages.
    if (intent && intent.kind === 'more' && lastAsk) return continueLastAsk()
    if (intent) return renderChat(intent, q)
  }
  // The search runs on the question inside a chatty message ("Hello, could you tell me
  // what the book says about angels? Thank you" -> "what the book says about angels?").
  const t = exact ? { question: q, trimmed: false } : trimChat(q)
  let r = answer(E, t.question, { max })
  let searched = { ...t, exact }
  // The companion reworded the reader's message ("what about his brothers?"): say how.
  if (asked) Object.assign(searched, { asked, understood: q })
  // A word the book never uses is often a misspelling of one it does ("ascencion"):
  // search for the book's word instead, and say so.
  if (!exact) {
    const unknown = (r.quiet || []).filter((x) => x.total === 0).map((x) => x.word)
    const fix = unknown.length ? correctQuestion(t.question, unknown, bookVocab()) : { fixes: [] }
    if (fix.fixes.length) {
      const fixed = answer(E, fix.question, { max })
      if (fixed.refs.length) { r = fixed; searched = { ...searched, question: fix.question, trimmed: true, fixes: fix.fixes } }
    }
  }
  renderAnswer({ q, max, lang, L, r, getPars: (refs) => E.search.getParagraphs(refs), showTopics: true, showSilence: true, showDeeper: true, searched })
  lastAsk = q
  lastLabel = searched.fixes?.length ? searched.question : q
  lastMax = max
  lastTop = r.refs[0] || null
  lastRefs = r.refs
}

// Every word the book uses, for spelling repair. Built once, on first need.
let vocab = null
function bookVocab() {
  if (!vocab) vocab = buildVocab(Array.from(E.byRef.values(), (p) => p.text))
  return vocab
}

// "Tell me more": the last answer again, with five more passages, and a line saying so.
function continueLastAsk() {
  const q = lastAsk
  $('q').value = q
  runAsk(q, lastMax + 5)
  const note = document.createElement('p')
  note.className = 'searched'
  note.textContent = `More from the book on: ${lastLabel || q}`
  $('results').prepend(note)
}

// Messages that aren't questions for the book get a kind, plain reply instead of
// passages that only happen to share a word ("Thank you so much" used to show 167:5.1).
let lastAsk = null
let lastLabel = null // the question as searched (spelling repaired), for buttons and notes
let lastMax = 5
let lastTop = null
let lastRefs = []
const starterButtons = () => `<div class="chips chat-chips wrap">${STARTERS.map((s) => `<button type="button" class="chip" data-ask="${esc(s)}">${esc(s)}</button>`).join('')}</div>`
const openButton = (ref, text) => `<button type="button" class="soft" data-open="${esc(ref)}">${esc(text)}</button>`
function renderChat(intent, q) {
  const box = $('results')
  if (intent.kind === 'paper') {
    const refs = E.order.filter((ref) => ref.startsWith(`${intent.paper}:`))
    const first = refs.length ? E.byRef.get(refs[0]) : null
    if (first) {
      renderList(refs.map((ref) => ({ ref })), {
        title: `Paper ${intent.paper}: ${esc(first.paperTitle)}`,
        sub: 'Ask never writes about the book, so it can\'t summarize. Here is the paper itself, in the book\'s own words. Tap any paragraph to read it.',
      })
      revealResults()
      return
    }
  }
  const back = lastAsk && (intent.kind === 'followup' || intent.kind === 'more')
    ? `<button type="button" class="soft" data-more>More on: ${esc(lastLabel || lastAsk)}</button>${lastTop ? openButton(lastTop, `Read ${lastTop} with the paragraphs around it`) : ''}`
    : ''
  const msg = {
    greeting: `<p><strong>Hello!</strong> This is a search of The Urantia Book, not a person to chat with. Type a short question and it shows you the book's own words, with where to find them.</p><p>Try one of these:</p>${starterButtons()}`,
    thanks: `<p><strong>You're welcome!</strong> Ask another question whenever you like, or try one of these:</p>${starterButtons()}`,
    followup: lastAsk
      ? `<p><strong>Ask lets the book speak for itself, so it won't put it in other words.</strong> But it can show you more, or the passage in its setting:</p><div class="chat-actions">${back}</div>`
      : `<p><strong>Ask searches the book for each question</strong>, so it needs the subject in the question, like <em>What happens after we die?</em></p><p>Try one of these:</p>${starterButtons()}`,
    more: `<p><strong>Ask a question first</strong>, then say <em>tell me more</em> to see more of what the book says.</p><p>Try one of these:</p>${starterButtons()}`,
    author: `<p><strong>Ask can only show what the book says, in its own words.</strong> The papers are signed by those who presented them, for example at the end of Paper 2.</p><div class="chat-actions">${openButton('92:4.9', 'Where the book speaks of the papers (92:4.9)')}${openButton('2:7.13', 'A signature line (2:7.13)')}</div>`,
    true: `<p><strong>Ask can show you what the book says, with where to find it, but it can't judge whether the book is true.</strong> That is for each reader to weigh.</p><div class="chat-actions">${openButton('92:4.9', 'Where the book speaks of the papers (92:4.9)')}</div><p>Or ask about a subject:</p>${starterButtons()}`,
  }[intent.kind]
  box.innerHTML = `<div class="empty chat-reply">${msg}<p class="chat-exact"><button type="button" class="linkish" data-exact>Search the book for my exact words instead</button></p></div>`
  box.querySelectorAll('[data-ask]').forEach((b) => b.addEventListener('click', () => { $('q').value = b.dataset.ask; pendingScroll = true; runAsk(b.dataset.ask) }))
  box.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openRef(b.dataset.open)))
  box.querySelector('[data-more]')?.addEventListener('click', () => { pendingScroll = true; continueLastAsk() })
  box.querySelector('[data-exact]').addEventListener('click', () => { pendingScroll = true; runAsk(q, 5, 'en', { exact: true }) })
  revealResults()
}

// A question asked in Spanish, French, or Korean gets an answer in that language.
// The official translation (or, failing that, the backup) is loaded at runtime (a same-origin copy for local
// use if present, otherwise the official urantia.org file), parsed in the
// browser, and cached in IndexedDB; Ask then runs against the translation.
const ASK_LOADING = {
  es: 'Cargando el texto en espa\u00f1ol\u2026',
  fr: 'Chargement du texte fran\u00e7ais\u2026',
  ko: '\ud55c\uad6d\uc5b4 \ud14d\uc2a4\ud2b8\ub97c \ubd88\ub7ec\uc624\ub294 \uc911\u2026',
  pl: 'Wczytywanie polskiego tekstu\u2026',
}
// Translations come through free relay services that are sometimes down. Say so plainly and
// offer another try. (Searching the English book for a question in another language turns
// up unrelated passages, so none are shown.) Each: [message, "Try again"].
const TRANSLATION_DOWN = {
  es: ['No se pudo cargar el texto en espa\u00f1ol en este momento. Int\u00e9ntelo de nuevo m\u00e1s tarde, o haga su pregunta en ingl\u00e9s.', 'Reintentar'],
  fr: ['Impossible de charger le texte fran\u00e7ais pour le moment. R\u00e9essayez plus tard, ou posez votre question en anglais.', 'R\u00e9essayer'],
  ko: ['\uc9c0\uae08\uc740 \ud55c\uad6d\uc5b4 \ud14d\uc2a4\ud2b8\ub97c \ubd88\ub7ec\uc62c \uc218 \uc5c6\uc2b5\ub2c8\ub2e4. \ub098\uc911\uc5d0 \ub2e4\uc2dc \uc2dc\ub3c4\ud558\uac70\ub098 \uc601\uc5b4\ub85c \uc9c8\ubb38\ud574 \uc8fc\uc138\uc694.', '\ub2e4\uc2dc \uc2dc\ub3c4'],
  pl: ['Nie uda\u0142o si\u0119 teraz wczyta\u0107 polskiego tekstu. Spr\u00f3buj ponownie p\u00f3\u017aniej lub zadaj pytanie po angielsku.', 'Spr\u00f3buj ponownie'],
}
// Shown when the text came from the backup source (see load-translation.js).
const BACKUP_NOTE = {
  es: 'Texto de Urantiapedia: la redacci\u00f3n es distinta de la edici\u00f3n oficial.',
  fr: 'Texte d\u2019Urantiapedia : la formulation peut diff\u00e9rer de l\u2019\u00e9dition officielle.',
  pl: 'Tekst z Urantiapedii: sformu\u0142owania mog\u0105 r\u00f3\u017cni\u0107 si\u0119 od wydania oficjalnego.',
}
const backupNote = (lang) => `${BACKUP_NOTE[lang]} (Urantiapedia text, not the official edition\u2019s wording.)`
async function runAskI18n(q, max, lang) {
  stopReading()
  const L = askLabels(lang)
  const box = $('results')
  box.innerHTML = `<p class="answer-loading">${esc(ASK_LOADING[lang] || 'Loading\u2026')}</p>`
  const loading = box.firstElementChild
  let papers = null
  try {
    papers = await loadTranslation(lang, { authorProvider: englishAuthorFor })
  } catch { /* handled below */ }
  if (!loading.isConnected) return // the reader has moved on to something else
  if (!papers) {
    const [message, again] = TRANSLATION_DOWN[lang]
    // An English question (the reader tapped a language button) can go back to its answer.
    const english = detectLang(q) === 'en' ? '<button type="button" class="soft" data-english>Show the English answer</button>' : ''
    box.innerHTML = `<div class="empty chat-reply"><p lang="${lang}">${esc(message)}</p><p>(The translation could not load. Try again later, or ask in English.)</p><div class="chat-actions"><button type="button" class="soft" data-again>${esc(again)}</button>${english}</div></div>`
    box.querySelector('[data-again]').addEventListener('click', () => runAskI18n(q, max, lang))
    box.querySelector('[data-english]')?.addEventListener('click', () => runAsk(q, max, 'en', { exact: true }))
    revealResults()
    return
  }
  const byRef = buildByRef(papers)
  const getPars = (refs) => refs.map((ref) => {
    const p = byRef.get(ref)
    if (!p) return { ref, error: 'Reference not found' }
    return { ref: p.ref, page: p.pageref, paper: p.paper, paperTitle: p.paperTitle, section: p.sectionTitle || '', author: p.author, text: p.text }
  })
  const r = answerIn(lang, papers, q, { max })
  const source = papers.backup ? backupNote(lang) : ''
  renderAnswer({ q, max, lang, L, r, getPars, showTopics: false, showSilence: false, showDeeper: false, source })
}

// The Spanish text doesn't name its authors; the parser backfills them from the
// English book (already loaded), mapped to Spanish. Built once, on first need.
let authorByPaper = null
function englishAuthorFor(pidx) {
  if (!authorByPaper) {
    authorByPaper = new Map()
    for (const ref of E.order) {
      const n = Number(ref.slice(0, ref.indexOf(':')))
      if (!authorByPaper.has(n)) {
        const p = E.byRef.get(ref)
        authorByPaper.set(n, (p && p.author) || '')
      }
    }
  }
  return authorByPaper.get(pidx) || ''
}

// One rendering path for every Ask language: the clearest passage featured as
// the answer, supporting quotes below, every quote with its exact citation,
// and a language toggle so the reader can switch.
function renderAnswer({ q, max, lang, L, r, getPars, showTopics, showSilence, showDeeper, searched, source = '' }) {
  const box = $('results')
  const plain = (t) => t.replace(/<[^>]+>/g, '')
  const logged = FEEDBACK_ENDPOINT && shouldLogMiss(r)
  const missedNote = logged
    ? `<p>The book may not speak to this directly. Your question was saved so we can improve the search.</p>`
    : `<p>Didn't find what you were looking for?</p>`
  const missedBtn = logged ? 'Add detail by email' : (FEEDBACK_EMAIL ? 'Tell us your question' : 'Copy your question to send us')
  const missed = `<div class="missed">${missedNote}<button type="button" class="soft" id="missed">${missedBtn}</button></div>`
  if (!r.refs.length) {
    const note = looksGarbled(q, r) ? L.garbled : L.empty
    box.innerHTML = `<p class="empty">${esc(note)}</p>${missed}`; wireMissed(q, logged); revealResults(); return
  }
  const pars = getPars(r.refs).filter((p) => !p.error)
  if (!pars.length) { box.innerHTML = `<p class="empty">${esc(L.empty)}</p>${missed}`; wireMissed(q, !!FEEDBACK_ENDPOINT); revealResults(); return }
  // Shows what the search actually used, so readers learn that short questions work,
  // and can always run their own words instead.
  const typed = (searched?.fixes || []).map((f) => `<em>${esc(f.from)}</em>`).join(', ')
  const searchedLine = searched?.asked
    ? `<p class="searched">Your companion understood: <strong>${esc(searched.understood)}</strong> <button type="button" class="linkish" id="search-exact">Use my exact words instead</button></p>`
    : searched?.fixes?.length
    ? `<p class="searched">Showing results for: <strong>${esc(searched.question)}</strong> (you typed ${typed}) <button type="button" class="linkish" id="search-exact">Use my exact words instead</button></p>`
    : searched?.trimmed ? `<p class="searched">Searched the book for: <strong>${esc(searched.question)}</strong> <button type="button" class="linkish" id="search-exact">Use my exact words instead</button></p>` : ''
  const silence = showSilence && r.quiet.length ? `<div class="silence"><strong>The book says little about this directly.</strong> ${r.quiet.map((x) => x.total === 0 ? `It never uses the word "${esc(x.word)}".` : `It uses the word "${esc(x.word)}" only ${x.total === 1 ? 'once' : `${x.total} times`}: ${x.refs.map((ref) => `<button type="button" class="linkish" data-open="${esc(ref)}">${esc(ref)}</button>`).join(', ')}.`).join(' ')} Below are the passages closest to your question. They may not answer it.</div>` : ''
  const topicsFound = showTopics ? findTopics(r.words, r.mapped) : []
  const index = topicsFound.length ? `<div class="index-hint">${topicsFound.map((t, k) => `<button type="button" class="soft" data-topic="${k}">The book's index: ${esc(t.label)} (${t.refs.length} passages)</button>`).join('')}</div>` : ''
  // Forward-ready: the clearest passage is presented as the answer, the rest as
  // supporting quotes, every quote carrying its exact paragraph citation.
  const actions = (i, p) => `<div class="a-actions">${speech.ok ? `<button type="button" class="soft" data-say="${i}">Listen</button>` : ''}<button type="button" class="soft" data-open="${esc(p.ref)}">See it in the book</button><button type="button" class="soft" data-study="${i}">Add to study list</button><button type="button" class="soft" data-link="${esc(refLink(p.ref))}">Copy link</button></div>${shareRowHTML()}<p class="a-note" aria-live="polite"></p>`
  const featuredCard = (p) => `<li class="featured"><p class="a-eyebrow">${esc(L.theAnswer)}</p><p class="a-text">${esc(plain(p.text))}</p><p class="a-cite"><span class="cite-chip">${esc(p.ref)}</span><span class="a-where">${esc(placeLine(p.paperTitle, p.section))}</span></p>${actions(0, p)}</li>`
  const supportingCard = (p, i) => `<li><p class="a-ref"><span class="cite-chip">${esc(p.ref)}</span></p><p class="a-where">${esc(placeLine(p.paperTitle, p.section))}</p><p class="a-text">${esc(plain(p.text))}</p><p class="a-why">${esc(L.foundWhy)} ${[...(r.why.get(p.ref) || [])].map(esc).join(', ')}</p>${actions(i, p)}</li>`
  const langRow = `<div class="lang-row"><span class="lang-label">${esc(L.alsoIn)}</span>${toggleLangs(lang).map((t) => `<button type="button" class="soft lang-pick" data-lang="${t.code}">${esc(t.label)}</button>`).join('')}</div>`
  box.innerHTML = `<div class="answer-head"><h2>${esc(L.head)}</h2><div class="head-actions">${speech.ok ? '<button type="button" class="soft strong" id="read-all">Listen to the answer</button>' : ''}<button type="button" class="soft" id="print">Print the answer</button><button type="button" class="soft" id="copy-all">${esc(L.copyAnswer)}</button></div></div>
${langRow}${source ? `<p class="source-note">${esc(source)}</p>` : ''}
<p class="print-question">Question: ${esc(q)}</p>${searchedLine}${silence}${index}
<ol class="answer">${featuredCard(pars[0])}</ol>
${pars.length > 1 ? `<h3 class="more-head">${esc(L.more)}</h3><ol class="answer supporting">${pars.slice(1).map((p, k) => supportingCard(p, k + 1)).join('')}</ol>` : ''}
${r.more.length ? `<button type="button" class="soft more" id="more">Show more passages</button>` : ''}
${showDeeper ? goDeeper(pars.map((p) => p.ref)) : ''}
${FEEDBACK_ENDPOINT && !logged && lang === 'en' ? `<div class="rate"><p>Did this answer your question?</p><button type="button" class="soft" data-rate="yes">Yes</button><button type="button" class="soft" data-rate="no">No</button><p class="a-note" id="rate-note" aria-live="polite">Tapping No saves your question, with no name or account, so we can improve the search.</p></div>` : ''}
${missed}
<p class="print-foot">From ${esc(L.book)}, as found by UBN Tools: https://ubn606.github.io/ub-tools/app/ . URANTIA BOOK NETWORK, urantiabooknetwork.com</p>`
  $('search-exact')?.addEventListener('click', () => { pendingScroll = true; runAsk(searched?.asked || q, max, lang, { exact: true }) })
  $('more')?.addEventListener('click', () => { runAsk(q, max + 10, lang, { exact: !!searched?.exact, asked: searched?.asked }); $('results').querySelectorAll('.answer li')[max]?.scrollIntoView({ block: 'start' }) })
  box.querySelectorAll('.lang-pick').forEach((b) => b.addEventListener('click', () => runAsk(q, max, b.dataset.lang)))
  box.querySelectorAll('[data-topic]').forEach((b) => b.addEventListener('click', () => { const t = topicsFound[Number(b.dataset.topic)]; renderList(t.refs.map((ref) => ({ ref })), { title: `The book's index: ${esc(t.label)}`, sub: `${t.refs.length} passages the index lists. Tap one to read it.` }) }))
  wireMissed(q, logged)
  const rateButtons = [...box.querySelectorAll('[data-rate]')]
  rateButtons.forEach((b) => b.addEventListener('click', () => {
    rateButtons.forEach((x) => { x.disabled = true })
    const no = b.dataset.rate === 'no'
    if (no) sendMissed(FEEDBACK_ENDPOINT, notHelpfulQuestion(q, r.refs))
    $('rate-note').textContent = no ? 'Thank you. Your question was saved so we can improve the search.' : 'Thank you.'
  }))
  const cards = [...box.querySelectorAll('.answer li')]
  const items = pars.map((p, i) => ({ ref: p.ref, el: cards[i], text: `${plain(p.text)} Paper ${p.ref.replace(':', ', section ').replace('.', ', paragraph ')}.` }))
  box.querySelectorAll('[data-say]').forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.say); startReading([items[i]]) }))
  box.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openRef(b.dataset.open)))
  $('read-all')?.addEventListener('click', () => startReading(items))
  const quotes = pars.map((p) => ({ ref: p.ref, text: plain(p.text) }))
  const note = (i, msg) => { const n = cards[i].querySelector('.a-note'); n.textContent = msg; setTimeout(() => { if (n.textContent === msg) n.textContent = '' }, 4000) }
  cards.forEach((card, i) => card.querySelectorAll('.share-btn').forEach((btn) => btn.addEventListener('click', () =>
    shareTo(btn.dataset.to, quotes[i], q, (msg) => note(i, msg), () => printOnly(card)))))
  box.querySelectorAll('[data-study]').forEach((b) => b.addEventListener('click', () => { const i = Number(b.dataset.study); study.add(quotes[i]); note(i, 'Added to your study list.') }))
  box.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', async (e) => {
    const btn = e.currentTarget
    btn.textContent = (await copyText(btn.dataset.link)) ? 'Link copied' : 'Copy blocked'
    setTimeout(() => { btn.textContent = 'Copy link' }, 2500)
  }))
  $('print').addEventListener('click', () => { stopReading(); print() })
  $('copy-all').addEventListener('click', async (e) => { const btn = e.currentTarget; const ok = await copyText(forwardText(lang, q, quotes) + (source ? `\n${source}` : '')); btn.textContent = ok ? L.copied : 'Copy blocked'; setTimeout(() => { $('copy-all') && ($('copy-all').textContent = L.copyAnswer) }, 2500) })
  revealResults()
}

function showShareMenu(card, m) {
  card.querySelector('.share-menu')?.remove()
  const d = document.createElement('div')
  d.className = 'share-menu'
  d.innerHTML = `<button type="button" class="soft" data-m="copy">Copy text</button><a class="soft" href="${esc(m.email)}">Email</a><a class="soft" href="${esc(m.facebook)}" target="_blank" rel="noopener">Facebook</a><button type="button" class="soft" data-m="close">Close</button><p class="a-note">For Facebook, copy the text first, then paste it into your post.</p>`
  card.appendChild(d)
  d.querySelector('[data-m="copy"]').addEventListener('click', async (e) => { const btn = e.currentTarget; btn.textContent = (await m.copy()) ? 'Copied' : 'Copy blocked' })
  d.querySelector('[data-m="close"]').addEventListener('click', () => d.remove())
}

function printOnly(el) {
  stopReading()
  el.classList.add('print-this'); document.body.classList.add('print-this-only')
  print()
  el.classList.remove('print-this'); document.body.classList.remove('print-this-only')
}

// ---------- highlight to share: select words in the book and a bar pops up ----------
const selBar = document.createElement('div')
selBar.className = 'sel-bar'; selBar.hidden = true
selBar.innerHTML = `<button type="button" data-to="copy">Copy</button><button type="button" data-to="facebook">Facebook</button><button type="button" data-to="email">Email</button>${matchMedia('(pointer: coarse)').matches ? '<button type="button" data-to="text">Text</button>' : ''}<span class="sel-note" aria-live="polite"></span>`
document.body.appendChild(selBar)
let selQuote = null
function checkSelection() {
  const sel = getSelection()
  const text = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, ' ').trim() : ''
  const node = sel?.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)
  const holder = node?.closest?.('.a-text, #t-text, .row .txt')
  if (!text || text.split(' ').length < 3 || !holder) { selBar.hidden = true; selQuote = null; return }
  const ref = holder.id === 't-text' ? $('t-ref').textContent.trim() : holder.closest('li')?.querySelector('.a-ref, .ref')?.textContent?.trim()
  if (!ref) { selBar.hidden = true; return }
  selQuote = { ref, text }
  const r = sel.getRangeAt(0).getBoundingClientRect()
  selBar.hidden = false; selBar.querySelector('.sel-note').textContent = ''
  const top = r.top + scrollY - selBar.offsetHeight - 12
  selBar.style.top = `${top < scrollY + 8 ? r.bottom + scrollY + 12 : top}px`
  selBar.style.left = `${Math.max(8, Math.min(innerWidth - selBar.offsetWidth - 8, r.left + r.width / 2 - selBar.offsetWidth / 2))}px`
}
let selTimer = null
document.addEventListener('selectionchange', () => { clearTimeout(selTimer); selTimer = setTimeout(checkSelection, 250) })
selBar.addEventListener('mousedown', (e) => e.preventDefault())
selBar.querySelectorAll('[data-to]').forEach((b) => b.addEventListener('click', () => {
  if (selQuote) shareTo(b.dataset.to, selQuote, $('q').value.trim() || selQuote.ref, (msg) => { selBar.querySelector('.sel-note').textContent = msg })
}))

// ---------- How to use ----------
function openHelp() { const d = $('help'); d.showModal(); d.scrollTop = 0; $('help-title').focus() }
$('help-open').addEventListener('click', () => { stopReading(); openHelp() })
$('help-close').addEventListener('click', () => { speech.stop(); $('help').close() })
$('help').addEventListener('close', () => speech.stop())
$('help-listen').addEventListener('click', () => speech.say([...document.querySelectorAll('.help-steps li')].map((li) => li.textContent).join(' ')))
try { if (!localStorage.getItem('seen-help')) { localStorage.setItem('seen-help', '1'); addEventListener('load', () => openHelp()) } } catch {}

// ---------- companion: an optional AI model on the reader's own computer (companion.js) ----------
// Off unless the reader turns it on. It rewords the question for the search and says a
// friendly word first; the passages are still the book's own, found by the same search.
let companion = parseSettings(store.get(COMPANION_KEY, null))
const companionHistory = [] // [{ asked, searched }], for "what about him?"
let companionTurn = 0
const companionWho = '<p class="companion-who">Companion <span>(an AI on your computer, not the book)</span></p>'
function companionWants(q) {
  if (!companion.on || !isLocalUrl(companion.url)) return false
  const intent = chatIntent(q)
  if (!intent) return true
  // "What about him?" and "Why?" need the earlier questions, which the companion keeps.
  // Greetings, thanks, "tell me more" and paper numbers keep their quick local replies.
  return intent.kind === 'followup' && companionHistory.length > 0 && /\b(what about|why|how so)\b/i.test(q)
}
async function runCompanionAsk(q) {
  const turn = ++companionTurn
  stopReading()
  const box = $('results')
  box.innerHTML = '<p class="answer-loading">Your companion is reading your question…</p>'
  let u, problem = ''
  try {
    u = parseUnderstanding(await chat(companion, understandMessages(q, companionHistory), { maxTokens: 160 }), q)
  } catch (e) {
    u = { question: q, reply: '', fallback: true }
    problem = (e && e.message) || 'no answer'
  }
  if (turn !== companionTurn) return
  if (!u.question) return renderCompanionReply(q, u.reply)
  const reworded = !u.fallback && u.question.toLowerCase() !== q.toLowerCase()
  lastRefs = [] // set again only if this search shows passages
  runAsk(u.question, 5, 'en', reworded ? { asked: q } : {})
  companionHistory.push({ asked: q, searched: u.question })
  if (companionHistory.length > 6) companionHistory.shift()
  revealResults()
  if (problem) {
    const note = document.createElement('p')
    note.className = 'searched'
    note.innerHTML = `The companion didn't answer (${esc(problem)}), so this is the plain search. <button type="button" class="linkish">Companion settings</button>`
    note.querySelector('button').addEventListener('click', openCompanion)
    box.prepend(note)
    return
  }
  const pars = lastRefs.length ? E.search.getParagraphs(lastRefs.slice(0, 3)).filter((p) => !p.error) : []
  if (!pars.length) return
  const say = document.createElement('div')
  say.className = 'companion-say'
  say.innerHTML = `${companionWho}<p class="companion-text">…</p>`
  box.prepend(say)
  try {
    const t = guardIntro(await chat(companion, welcomeMessages(u.question, pars), { maxTokens: 120 }), pars)
    if (turn !== companionTurn || !say.isConnected) return
    if (t) say.querySelector('.companion-text').textContent = t
    else say.remove()
  } catch { say.remove() }
}
function renderCompanionReply(q, reply) {
  const box = $('results')
  box.innerHTML = `<div class="empty chat-reply"><div class="companion-say">${companionWho}<p class="companion-text">${esc(reply)}</p></div><p>Try one of these:</p>${starterButtons()}<p class="chat-exact"><button type="button" class="linkish" data-exact>Search the book for my exact words instead</button></p></div>`
  box.querySelectorAll('[data-ask]').forEach((b) => b.addEventListener('click', () => { $('q').value = b.dataset.ask; pendingScroll = true; dispatch() }))
  box.querySelector('[data-exact]').addEventListener('click', () => { pendingScroll = true; runAsk(q, 5, 'en', { exact: true }) })
  revealResults()
}
function openCompanion() {
  $('comp-url').value = companion.url
  const sel = $('comp-model')
  if (!sel.options.length && companion.model) sel.innerHTML = `<option>${esc(companion.model)}</option>`
  $('comp-on').checked = companion.on
  $('comp-note').textContent = ''
  const d = $('companion'); d.showModal(); d.scrollTop = 0; $('companion-title').focus()
}
function saveCompanion() {
  companion = parseSettings({ on: $('comp-on').checked, url: $('comp-url').value, model: $('comp-model').value })
  store.set(COMPANION_KEY, companion)
  $('companion-open').classList.toggle('on', companion.on)
}
// Settings. The button shows once the reader opens the Studio with ?companion, or has it on.
// (Skipped if a cached older page has no companion controls: one missing button must not
// stop the rest of the Studio from starting.)
if ($('companion-open')) {
  $('companion-open').hidden = !(companion.on || new URL(location.href).searchParams.has('companion'))
  $('companion-open').addEventListener('click', () => { stopReading(); openCompanion() })
  $('comp-close').addEventListener('click', () => $('companion').close())
  $('companion-open').classList.toggle('on', companion.on)
  $('comp-connect').addEventListener('click', async () => {
    const note = $('comp-note')
    const url = normalizeUrl($('comp-url').value)
    $('comp-url').value = url
    if (!isLocalUrl(url)) { note.textContent = 'Use an address on this computer, like http://127.0.0.1:1234/v1, so your questions stay here.'; return }
    note.textContent = 'Connecting…'
    try {
      const models = await listModels(url)
      if (!models.length) { note.textContent = 'Connected, but no model is loaded. Load a chat model in LM Studio, then press Connect again.'; return }
      const keep = companion.model && models.includes(companion.model) ? companion.model : models[0]
      $('comp-model').innerHTML = models.map((m) => `<option${m === keep ? ' selected' : ''}>${esc(m)}</option>`).join('')
      saveCompanion()
      note.textContent = `Connected. ${models.length === 1 ? 'One model' : `${models.length} models`} found. Pick one, then turn the companion on.`
    } catch (e) {
      note.textContent = `Couldn't reach a model server at ${url}. In LM Studio, open the Developer tab, load a model, start the server, and turn on Enable CORS in its settings. If your browser asks to let this page reach apps on this device, choose Allow.`
    }
  })
  $('comp-model').addEventListener('change', saveCompanion)
  $('comp-url').addEventListener('change', saveCompanion)
  $('comp-on').addEventListener('change', () => {
    saveCompanion()
    $('comp-note').textContent = companion.on
      ? (companion.model ? 'The companion is on. Ask a question to try it.' : 'The companion is on. Press Connect to pick a model.')
      : 'The companion is off. Ask works as before.'
  })
}

// ---------- didn't find it ----------
function wireMissed(q, log) {
  if (log) sendMissed(FEEDBACK_ENDPOINT, q) // automatic, only for real gaps (shouldLogMiss); never blocks the UI
  $('missed')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget
    const body = `My question: ${q}\n\nWhat I hoped to find:\n`
    if (FEEDBACK_EMAIL) { location.href = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent('UBN Tools: a question it did not answer')}&body=${encodeURIComponent(body)}`; return }
    btn.textContent = (await copyText(`UBN Tools did not find: ${q}`)) ? 'Copied. Paste it in an email to the Urantia Book Network.' : 'Copy was blocked.'
  })
}

// ---------- study list: collect passages, print or share them together ----------
const study = {
  items: (() => { try { return JSON.parse(localStorage.getItem('study') || '[]') } catch { return [] } })(),
  save() { try { localStorage.setItem('study', JSON.stringify(this.items)) } catch {} ; $('study-count').textContent = this.items.length },
  add(p) { if (!this.items.some((x) => x.ref === p.ref)) this.items.push({ ref: p.ref, text: p.text }); this.save() },
  remove(ref) { this.items = this.items.filter((x) => x.ref !== ref); this.save(); renderStudy() },
}
study.save()
function renderStudy() {
  $('study-empty').hidden = study.items.length > 0
  $('study-items').innerHTML = study.items.map((x) => `<li><p class="a-ref">${esc(x.ref)}</p><p class="a-text">${esc(x.text)}</p><button type="button" class="soft" data-remove="${esc(x.ref)}">Remove</button></li>`).join('')
  $('study-items').querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => study.remove(b.dataset.remove)))
}
const studyText = () => study.items.map(citeLine).join('\n\n')
$('study-open').addEventListener('click', () => { stopReading(); renderStudy(); const d = $('study'); d.showModal(); d.scrollTop = 0; $('study-title').focus() })
$('study-close').addEventListener('click', () => $('study').close())
$('study-copy').addEventListener('click', async () => { $('study-note').textContent = (await copyText(studyText())) ? 'Copied, with every citation.' : 'Copy was blocked.' })
$('study-email').addEventListener('click', () => { location.href = `mailto:?subject=${encodeURIComponent('Passages from The Urantia Book')}&body=${encodeURIComponent(studyText())}` })
$('study-clear').addEventListener('click', () => { if (confirm('Remove every passage from your study list?')) { study.items = []; study.save(); renderStudy() } })
$('study-print').addEventListener('click', () => { document.body.classList.add('print-study'); print(); document.body.classList.remove('print-study') })

// ---------- search ----------
function highlight(text, res) {
  let out = esc(text)
  for (const re of res || []) {
    const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')
    out = out.replace(r, (m) => `<mark>${m}</mark>`)
  }
  return out
}
function runSearch(q) {
  const r = E.search.searchUB({ query: q, limit: 60 })
  const items = r.results.map((x) => ({ ref: x.ref, text: x.text, res: [r.phraseRe, ...r.termRes] }))
  renderList(items, {
    title: r.total ? `${r.total.toLocaleString()} paragraph${r.total === 1 ? '' : 's'}` : 'Nothing found',
    sub: r.total > items.length ? `Showing the first ${items.length}, exact phrase first` : r.total ? 'Exact phrase first' : '',
    empty: `No paragraph uses <strong>${esc(q)}</strong> as a whole word. Try the book's own term, or a shorter phrase.`,
  })
}

// ---------- places ----------
function runPlaces(q, shown = q) {
  const groups = E.recall.resolve(q)
  const pars = E.recall.paragraphsFor(groups)
  const key = `read:${groups.map((g) => g.id).join('+')}`
  const read = new Set(store.get(key, []))
  const items = pars.map((p) => ({ ref: p.ref, text: E.recall.excerpt(p.text, groups), read }))
  const known = !groups[0].id.startsWith('"')
  renderList(items, {
    title: `${pars.length} paragraph${pars.length === 1 ? '' : 's'} on ${esc(known ? groups.map((g) => label(g.id)).join(' and ') : shown)}`,
    sub: `${known ? 'The book\'s own names searched' : 'Not in the places list; searched as a whole word'}. Papers 57 to 61 (geology) skipped.`,
    progressKey: key, read,
    empty: `The book has no paragraph on <strong>${esc(shown)}</strong> under that name. Try the name the book uses.`,
  })
}

// ---------- check a draft ----------
function runCheck(text) {
  if (!text.trim()) { $('results').innerHTML = '<p class="empty">Paste a draft first. Quotes need a citation after them, like "..." (180:2.1).</p>'; return }
  const v = E.verify.verifyText(text)
  const quoteProblems = v.results.filter((r) => r.status !== 'PASS')
  const claims = E.claims.checkDraft(text)
  const rec = E.recall.checkText(text)
  const total = quoteProblems.length + v.dashes.length + claims.length + rec.unread.length
  const box = $('results')
  let html = `<div class="verdict"><div class="seal ${total ? 'fix' : 'ok'}" aria-hidden="true">${total ? total : 'OK'}</div><div><h2>${total ? `${total} thing${total === 1 ? '' : 's'} to fix` : 'Ready to publish'}</h2><p>${v.results.length} quote${v.results.length === 1 ? '' : 's'} checked, ${claims.length} claim finding${claims.length === 1 ? '' : 's'}, ${rec.required} paragraph${rec.required === 1 ? '' : 's'} on the draft's subject.</p></div></div>`

  html += '<h3 class="section-title">Quotes</h3>'
  if (!v.results.length) html += '<p class="why">No quotation followed by a (Paper:Section.Paragraph) citation was found.</p>'
  else if (!quoteProblems.length) html += `<p class="why">All ${v.results.length} quotes match the book word for word.</p>`
  else html += `<ul class="list">${quoteProblems.map((r) => `<li class="row finding"><span class="kind">${esc(r.status)}</span><p class="said">"${esc(r.body.slice(0, 220))}${r.body.length > 220 ? '...' : ''}" (${esc(r.citation)})</p><p class="detail">${esc(r.detail || '')}${r.changes?.length ? ` Changes: ${r.changes.slice(0, 4).map((c) => `you wrote "${esc(c.quoteSays)}", the book says "${esc(c.bookSays)}"`).join('; ')}.` : ''} ${r.refs?.length ? `<button type="button" class="linkish" data-ref="${esc(r.refs[0])}">Open ${esc(r.refs[0])}</button>` : ''}</p></li>`).join('')}</ul>`

  html += '<h3 class="section-title">Claims about the book</h3>'
  html += claims.length
    ? `<ul class="list">${claims.map((f) => `<li class="row finding"><span class="kind">${esc(f.kind.replace(/^C\d /, '').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()))}, line ${f.line}</span><p class="said">${esc(f.text.slice(0, 260))}${f.text.length > 260 ? '...' : ''}</p><p class="detail">${esc(f.detail)}</p></li>`).join('')}</ul>`
    : '<p class="why">Every sentence that credits the book is cited, and its figures are in the cited paragraphs.</p>'

  if (v.dashes.length) html += `<h3 class="section-title">Dashes in your own words</h3><ul class="list">${v.dashes.map((d) => `<li class="row finding"><span class="kind">Line ${d.line}</span><p class="detail">${esc(d.text.slice(0, 200))}</p></li>`).join('')}</ul>`

  html += '<h3 class="section-title">Unread on this subject</h3>'
  if (!rec.why.size) html += '<p class="why">No listed place is the subject of this draft or under a limiting claim.</p>'
  else {
    html += `<p class="why">${[...rec.why].map(([id, w]) => `${esc(label(id))}: ${esc(w)}`).join('<br>')}</p>`
    html += rec.unread.length
      ? `<ul class="list">${rec.unread.map((p) => `<li class="row"><button type="button" data-ref="${esc(p.ref)}"><span class="ref">${esc(p.ref)}</span><span><span class="txt">${esc(E.recall.excerpt(p.text, p.groups.flatMap((id) => E.recall.resolve(id.startsWith('name:') ? id.slice(5) : id))))}</span></span></button></li>`).join('')}</ul>`
      : `<p class="why">All ${rec.required} paragraphs are cited in the draft.</p>`
  }
  box.innerHTML = html
  box.querySelectorAll('[data-ref]').forEach((b) => b.addEventListener('click', () => openRef(b.dataset.ref)))
  lastList = rec.unread.map((p) => p.ref)
}

// ---------- list ----------
function renderList(items, { title, sub, empty, progressKey, read }) {
  lastList = items.map((i) => i.ref)
  const box = $('results')
  if (!items.length) { box.innerHTML = `<div class="summary"><h2>${title}</h2></div><p class="empty">${empty}</p>`; return }
  const progress = progressKey ? `<span class="progress" id="progress"></span>` : ''
  box.innerHTML = `<div class="summary"><h2>${title}</h2><p>${esc(sub || '')}</p>${progress}</div><ul class="list">${items.map((i) => {
    const p = E.byRef.get(i.ref)
    const text = i.text ?? p?.text ?? ''
    const where = p ? `${esc(p.paperTitle)}${p.sectionTitle ? `, ${esc(p.sectionTitle)}` : ''}` : ''
    const tick = read ? `<input type="checkbox" class="read-toggle tick" data-ref="${esc(i.ref)}" aria-label="Mark ${esc(i.ref)} as read" ${read.has(i.ref) ? 'checked' : ''}>` : ''
    return `<li class="row"><button type="button" data-open="${esc(i.ref)}"><span class="ref">${esc(i.ref)}</span><span><span class="where">${where}</span><span class="txt">${highlight(text, i.res)}</span></span></button><button type="button" class="soft copy-link" data-link="${esc(refLink(i.ref))}" aria-label="Copy link to ${esc(i.ref)}">Copy link</button>${tick}</li>`
  }).join('')}</ul>`
  box.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openRef(b.dataset.open)))
  box.querySelectorAll('.copy-link').forEach((b) => b.addEventListener('click', async (e) => {
    const btn = e.currentTarget
    btn.textContent = (await copyText(btn.dataset.link)) ? 'Link copied' : 'Copy blocked'
    setTimeout(() => { btn.textContent = 'Copy link' }, 2500)
  }))
  if (read) {
    const update = () => {
      const n = items.filter((i) => read.has(i.ref)).length
      const frac = items.length ? n / items.length : 0
      const c = 2 * Math.PI * 11
      $('progress').innerHTML = `<svg class="ring" viewBox="0 0 30 30" aria-hidden="true"><circle cx="15" cy="15" r="11" fill="none" stroke="#DAD6D0" stroke-width="4"/><circle cx="15" cy="15" r="11" fill="none" stroke="#46618A" stroke-width="4" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}" transform="rotate(-90 15 15)"/></svg>${n} of ${items.length} read`
    }
    box.querySelectorAll('.read-toggle').forEach((t) => t.addEventListener('change', () => {
      t.checked ? read.add(t.dataset.ref) : read.delete(t.dataset.ref)
      store.set(progressKey, [...read]); update()
    }))
    update()
  }
}

// ---------- the tablet ----------
// The Read tablet can show official translations (Derek, 2026-10-02):
// same refs, same prev/next, the browser downloads the text from urantia.org
// on first use and caches it in IndexedDB. Nothing translated lives in the repo.
let readLang = normalizeReadLang(store.get(READ_LANG_KEY, 'en'))
const i18nByRef = { es: null, pl: null }
const i18nLoading = { es: null, pl: null }
const I18N_NAMES = { es: 'Spanish', pl: 'Polish' }
let openRefSeq = 0
async function ensureI18n(lang) {
  if (i18nByRef[lang]) return i18nByRef[lang]
  if (!i18nLoading[lang]) {
    i18nLoading[lang] = loadTranslation(lang, { authorProvider: englishAuthorFor })
      .then((papers) => { i18nByRef[lang] = Object.assign(buildByRef(papers), { backup: !!papers.backup }); return i18nByRef[lang] })
      .catch((e) => { i18nLoading[lang] = null; throw e })
  }
  return i18nLoading[lang]
}
function paintLangRow() {
  document.querySelectorAll('#t-lang-row .lang-pick').forEach((b) => {
    const active = b.dataset.lang === readLang
    b.setAttribute('aria-current', String(active))
    b.disabled = active
  })
}
async function setReadLang(lang) {
  readLang = normalizeReadLang(lang)
  store.set(READ_LANG_KEY, readLang)
  paintLangRow()
  if (current) await openRef(current)
}
async function openRef(ref) {
  const seq = ++openRefSeq
  const exact = E.search.getParagraphs([ref])[0]
  current = ref
  store.set('last-read-ref', ref)
  $('panel').classList.add('work', 'reading')
  $('tablet').hidden = false
  const inner = document.querySelector('.tablet-inner')
  inner.style.animation = 'none'; void inner.offsetWidth; inner.style.animation = ''
  $('t-note').textContent = ''
  paintLangRow()
  let resolved = resolveReadParagraph(ref, readLang, exact, i18nByRef[readLang])
  if ((readLang === 'es' || readLang === 'pl') && !i18nByRef[readLang]) {
    $('t-ref').textContent = ref
    $('t-where').textContent = ''
    $('t-text').textContent = `Loading the ${I18N_NAMES[readLang]} text\u2026`
    try {
      await ensureI18n(readLang)
    } catch (e) {
      tNote(`Couldn't load the ${I18N_NAMES[readLang]} text \u2014 check your connection and try again.`)
    }
    if (seq !== openRefSeq || current !== ref) return
    resolved = resolveReadParagraph(ref, readLang, exact, i18nByRef[readLang])
    if (resolved.fallback && !resolved.par.error) tNote(`${I18N_NAMES[readLang]} text not found for this paragraph \u2014 showing English.`)
  }
  if (i18nByRef[readLang]?.backup && !resolved.fallback) tNote(backupNote(readLang))
  const par = resolved.par
  if (par.error) {
    $('t-ref').textContent = ref
    $('t-where').textContent = ''
    $('t-text').textContent = `${par.error}. References look like Paper:Section.Paragraph, for example 180:2.1.`
  } else {
    $('t-ref').textContent = par.ref
    $('t-where').textContent = whereLine(resolved)
    $('t-text').innerHTML = esc(par.text).replace(/&lt;(\/?)(em|i|b|strong)&gt;/g, '<$1$2>')
  }
  const i = E.order.indexOf(ref)
  $('t-prev').disabled = i <= 0
  $('t-next').disabled = i < 0 || i >= E.order.length - 1
  document.querySelectorAll('[data-open]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.open === ref)))
  if (matchMedia('(max-width: 860px)').matches) $('tablet-close').focus()
}
function closeTablet() {
  current = null
  $('tablet').hidden = true
  $('panel').classList.remove('reading')
  document.querySelectorAll('[data-open]').forEach((b) => b.setAttribute('aria-current', 'false'))
}
document.querySelectorAll('#t-lang-row .lang-pick').forEach((b) =>
  b.addEventListener('click', () => setReadLang(b.dataset.lang)))
$('tablet-close').addEventListener('click', closeTablet)
$('tablet').addEventListener('click', (e) => { if (e.target === $('tablet')) closeTablet() })
addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) closeTablet() })
$('t-prev').addEventListener('click', () => { const i = E.order.indexOf(current); if (i > 0) openRef(E.order[i - 1]) })
$('t-next').addEventListener('click', () => { const i = E.order.indexOf(current); if (i >= 0 && i < E.order.length - 1) openRef(E.order[i + 1]) })
const currentQuote = () => { const x = E.search.getParagraphs([current])[0]; return x.error ? null : { ref: x.ref, text: x.text.replace(/<[^>]+>/g, '') } }
const tNote = (msg) => { $('t-note').textContent = msg }
$('t-share').innerHTML = shareRowHTML() + '<button type="button" class="soft study-add" id="t-copylink">Copy link to this paragraph</button><button type="button" class="soft study-add" id="t-study">Add to study list</button><button type="button" class="soft study-add" id="t-parallel">Compare with the Bible</button>'
$('t-parallel').addEventListener('click', () => {
  if (!current) return
  window.open(`../parallel/app/index.html?ref=${encodeURIComponent(current)}`, '_blank', 'noopener')
})
$('t-copylink').addEventListener('click', async () => {
  tNote(current && (await copyText(refLink(current))) ? 'Link copied. Paste it anywhere to share this paragraph.' : 'Copy was blocked.')
})
$('t-study').addEventListener('click', () => { const p = currentQuote(); if (p) { study.add(p); tNote('Added to your study list.') } })
$('t-share').querySelectorAll('.share-btn').forEach((btn) => btn.addEventListener('click', () => {
  const p = currentQuote(); if (!p) return
  shareTo(btn.dataset.to, p, $('q').value.trim() || p.ref, tNote, () => { stopReading(); document.body.classList.add('print-one'); print(); document.body.classList.remove('print-one') })
}))
addEventListener('afterprint', () => document.body.classList.remove('print-one'))

// PWA: installable + offline shell + self-applying updates + install nudge.
// Only on http(s); file:// has no service worker. All logic in pwa.js.
initPWA()
