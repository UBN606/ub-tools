#!/usr/bin/env node
// Temporary check: open the released Mac app, online as a reader would, and ask it
// a question in each language. Prints one RESULT line per check.
//   node scripts/mac-language-check.mjs <app binary> <profile dir> <screenshot dir>
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const [bin, profile, shots] = process.argv.slice(2)
const PORT = 9444
const START = 'https://ubn606.github.io/ub-tools/app/'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failed = 0
const result = (ok, name, detail = '') => { console.log(`RESULT ${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); if (!ok) failed++ }
fs.mkdirSync(shots, { recursive: true })

async function launch() {
  const env = { ...process.env, UB_USER_DATA: profile }
  delete env.UB_SITE_SOURCE // live website when online, as for a reader
  const child = spawn(bin, [`--remote-debugging-port=${PORT}`], { stdio: 'ignore', env })
  let page = null
  for (let i = 0; i < 90 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page' && t.url.startsWith(START)) } catch { /* not up yet */ }
    if (!page) await sleep(1000)
  }
  if (!page) throw new Error('the app window never opened')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j) })
  let id = 0
  const waiting = new Map()
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); waiting.delete(m.id) })
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
  const run = async (fn, ...args) => {
    const m = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true })
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || 'page error')
    return m.result?.result?.value
  }
  const quit = async () => {
    const exited = new Promise((r) => child.once('exit', r))
    ws.close(); child.kill()
    await Promise.race([exited, sleep(10000)])
  }
  // Keep test questions out of the missed-questions sheet.
  await send('Network.enable')
  await send('Network.setBlockedURLs', { urls: ['*script.google.com*'] })
  // The window reports its address before the page has replaced the blank one it starts with.
  const loaded = async () => {
    for (let i = 0; i < 240; i++) {
      const ok = await run((start) => !window.__old && location.href.startsWith(start) && document.readyState === 'complete', START).catch(() => false)
      if (ok) return
      await sleep(500)
    }
    throw new Error('the Studio page never finished loading')
  }
  const reload = async () => {
    await run(() => { window.__old = true })
    await send('Page.reload')
    await loaded()
  }
  await loaded()
  return { send, run, quit, reload }
}

// Wait until the whole book is in and the Ask box works.
const bookReady = async () => {
  for (let i = 0; i < 720; i++) {
    if (document.querySelector('.needs') && document.querySelector('#q')) { performance.setResourceTimingBufferSize(3000); return true }
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

const ask = async (question) => {
  const $ = (s) => document.querySelector(s)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  $('#tab-search').click(); $('#tab-ask').click()
  $('#q').value = question
  $('#results').innerHTML = ''
  const started = Date.now()
  $('#go').click()
  while (Date.now() - started < 150000 && !$('#results .answer li') && !$('#results [data-again]')) await wait(100)
  const seconds = (Date.now() - started) / 1000
  await wait(600)
  $('#results').scrollIntoView()
  return {
    seconds,
    passages: document.querySelectorAll('#results .answer li').length,
    heading: $('#results .answer-head h2')?.textContent || $('#results').innerText.slice(0, 80),
    ref: $('#results .cite-chip')?.textContent || '',
    dots: [...document.querySelectorAll('#results .a-where')].filter((e) => /\.\s*\.\s*$/.test(e.textContent)).length,
    place: $('#results .a-where')?.textContent || '',
    note: $('#results .source-note')?.textContent || '',
    files: performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /urantia\.org|allorigins|codetabs|book-(es|fr|pl)\//.test(n)).slice(-1),
  }
}

const readPanel = async (lang) => {
  const $ = (s) => document.querySelector(s)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  if ($('#tablet').hidden) { $('#results .answer li [data-open]').click(); await wait(800) }
  $(`#t-lang-row [data-lang="${lang}"]`).click()
  for (let i = 0; i < 600 && /^Loading/.test($('#t-text').textContent); i++) await wait(250)
  await wait(500)
  return { ref: $('#t-ref').textContent, where: $('#t-where').textContent, note: $('#t-note').textContent }
}

async function shot(app, name) {
  const m = await app.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 })
  if (m.result?.data) fs.writeFileSync(path.join(shots, `${name}.jpg`), Buffer.from(m.result.data, 'base64'))
}

const QUESTIONS = [
  ['English', 'What is the soul?', 'What the book says'],
  ['Spanish', '¿Qué es el alma?', 'Lo que dice el libro'],
  ['French', "Qu'est-ce que la foi ?", 'Ce que dit le livre'],
  ['Polish', 'Czym jest dusza?', 'Co mówi książka'],
]

async function askAll(app, label, list) {
  for (const [language, question, heading] of list) {
    const a = await app.run(ask, question)
    const wording = language === 'English' ? '' : a.note ? 'BACKUP wording' : 'official wording'
    result(a.passages > 0 && a.heading === heading, `${label}${language}: "${question}"`,
      `${a.passages} passages, first ${a.ref}, ${a.seconds.toFixed(1)}s ${wording} ${a.files.join(' ')}`)
    if (!label) result(a.dots === 0, `no stray dot: ${language}`, a.place)
    await shot(app, `${label ? 'again-' : ''}${language.toLowerCase()}`)
  }
}

let app = null
try {
  app = await launch()
  // A new reader's first-run help would cover the page.
  await app.run(() => localStorage.setItem('seen-help', '1'))
  await app.reload()
  result(await app.run(bookReady), 'app opens and the whole book loads', await app.run(() => `${location.href} ${JSON.stringify(window.ubDesktop)}`))
  await askAll(app, '', QUESTIONS)
  for (const [lang, name] of [['es', 'Spanish'], ['pl', 'Polish']]) {
    const t = await app.run(readPanel, lang)
    result(Boolean(t.where) && !t.where.startsWith('Paper '), `reading panel in ${name}`, `${t.ref} | ${t.where} ${t.note}`)
  }
  await shot(app, 'reading-panel')
  await app.quit()
  app = await launch()
  result(await app.run(bookReady), 'app reopens after quitting')
  await askAll(app, 'after reopening, ', QUESTIONS.slice(1))
} catch (e) {
  result(false, 'check ran to the end', e.message)
}
await app?.quit()
console.log(failed ? `RESULT ${failed} check(s) failed` : 'RESULT all checks passed')
process.exit(failed ? 1 : 0)
