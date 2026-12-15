import { renderTodayBanner, renderWorkoutPanel } from './weekly-plan.js'

/* load styles + helper css */
const link = document.createElement('link')
link.rel = 'stylesheet'; link.href = 'css/weekly-plan.css'
document.head.appendChild(link)

const st = document.createElement('style')
st.textContent = `.ss-hide{display:none!important}
.ss-wp-banner,#todayBanner{grid-column:1/-1}
#trainSeg{position:fixed;top:84px;left:50%;transform:translateX(-50%);z-index:90;margin:0;white-space:nowrap}
#tab-workout{position:relative;z-index:2;max-width:780px;width:calc(100% - 32px);margin:150px auto 60px}`
document.head.appendChild(st)

const page = (location.pathname.split('/').pop() || 'index.html').toLowerCase()
const run = fn => document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn) : fn()

function findHost() {
  const m = document.querySelector('main')
  if (m) return m
  let best = null, len = 0
  for (const el of document.body.children) {
    if (el.matches('script,style,link,.pn-wrap,.pn-bg,.global-bg,#toast,.modal')) continue
    const n = el.textContent.length
    if (n > len) { best = el; len = n }
  }
  return best
}

/* 🔔 DASHBOARD: "Today's workout is pending" banner */
if (page.startsWith('dashboard')) run(() => {
  const host = findHost(); if (!host) return
  const box = document.createElement('div'); box.id = 'todayBanner'
  host.prepend(box)
  renderTodayBanner(box)
})

/* 🎯 TRAIN: two parts, CV Footwork | Today's Workout */
const KEEP = 'script,style,link,noscript,.pn-wrap,.pn-bg,.global-bg,#trainSeg,#tab-workout,#toast,.modal'

if (page.startsWith('trainer')) run(() => {
  if (document.getElementById('trainSeg')) return

  const seg = document.createElement('div'); seg.id = 'trainSeg'
  seg.innerHTML = `<button data-tab="cv" class="on">🎯 CV Footwork</button><button data-tab="workout">🏋️ Today's Workout</button>`
  document.body.appendChild(seg)

  const wk = document.createElement('section'); wk.id = 'tab-workout'; wk.hidden = true
  document.body.appendChild(wk)

  const show = tab => {
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab))
    wk.hidden = tab !== 'workout'
    // CV screen = everything else on the page. Hide it only while the workout tab is open.
    ;[...document.body.children].forEach(el => {
      if (!el.matches(KEEP)) el.classList.toggle('ss-hide', tab === 'workout')
    })
    history.replaceState(null, '', tab === 'workout' ? '#workout' : location.pathname)
  }
  seg.addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.tab) })
  show(location.hash === '#workout' ? 'workout' : 'cv')
  renderWorkoutPanel(wk)
})
