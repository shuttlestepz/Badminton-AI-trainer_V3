import { renderTodayBanner, renderWorkoutPanel } from './weekly-plan.js'

/* load styles + helper css */
const link = document.createElement('link')
link.rel = 'stylesheet'; link.href = 'css/weekly-plan.css'
document.head.appendChild(link)
const st = document.createElement('style')
st.textContent = `.ss-hide{display:none!important}
#trainSeg,#tab-workout,.ss-wp-banner,#todayBanner{grid-column:1/-1}#trainSeg{justify-self:start}`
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
if (page.startsWith('trainer')) run(() => {
  const host = findHost(); if (!host || document.getElementById('trainSeg')) return
  const parts = [...host.children]                       // your existing CV UI, untouched
  const seg = document.createElement('div'); seg.id = 'trainSeg'
  seg.innerHTML = `<button data-tab="cv" class="on">🎯 CV Footwork</button><button data-tab="workout">🏋️ Today's Workout</button>`
  const wk = document.createElement('section'); wk.id = 'tab-workout'; wk.hidden = true
  host.prepend(seg, wk)

  const show = tab => {
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab))
    parts.forEach(el => el.classList.toggle('ss-hide', tab !== 'cv'))
    wk.hidden = tab !== 'workout'
    history.replaceState(null, '', tab === 'workout' ? '#workout' : location.pathname)
  }
  seg.addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.tab) })
  show(location.hash === '#workout' ? 'workout' : 'cv')
  renderWorkoutPanel(wk)
})
