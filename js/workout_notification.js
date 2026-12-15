import { renderTodayBanner, renderWorkoutPanel } from './weekly-plan.js'

/* load styles + helper css */
const link = document.createElement('link')
link.rel = 'stylesheet'; link.href = 'css/weekly-plan.css'
document.head.appendChild(link)

const st = document.createElement('style')
st.textContent = `.ss-hide{display:none!important}
.ss-wp-banner,#todayBanner{grid-column:1/-1}

/* 🎯 floating pill under the navbar */
#trainSeg{position:fixed;top:84px;left:50%;transform:translateX(-50%);z-index:70;margin:0;white-space:nowrap}

/* push the Configure Session screen below the pill */
.trainer-body #screen-setup{padding-top:150px!important}

/* 🏋️ workout layer (scrolls on its own) */
#tab-workout{position:fixed;inset:0;z-index:55;overflow-y:auto;padding:140px 16px 50px!important;
  background:none!important;border:0!important;border-radius:0!important;backdrop-filter:none!important}
#ss-wk-card{max-width:760px;margin:0 auto;padding:22px;border-radius:24px;color:#F2F5F2;
  background:rgba(11,16,13,.62);border:1px solid rgba(57,224,122,.22);
  backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);box-shadow:0 0 40px rgba(57,224,122,.10)}`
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
  if (document.getElementById('trainSeg')) return
  const root  = document.querySelector('.trainer-root')   // your whole CV trainer (setup, camera, results)
  const setup = document.getElementById('screen-setup')
  if (!root) return

  const seg = document.createElement('div'); seg.id = 'trainSeg'
  seg.innerHTML = `<button data-tab="cv" class="on">🎯 CV Footwork</button><button data-tab="workout">🏋️ Today's Workout</button>`
  document.body.appendChild(seg)

  const wk = document.createElement('section'); wk.id = 'tab-workout'; wk.hidden = true
  const card = document.createElement('div'); card.id = 'ss-wk-card'
  wk.appendChild(card)
  document.body.appendChild(wk)

  let current = 'cv'
  const show = tab => {
    current = tab
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab))
    wk.hidden = tab !== 'workout'
    root.classList.toggle('ss-hide', tab === 'workout')   // hide ONLY the CV trainer
    history.replaceState(null, '', tab === 'workout' ? '#workout' : location.pathname)
  }
  seg.addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.tab) })

  /* pill only shows on the setup screen (hides during a live session / results) */
  const sync = () => {
    const onSetup = !setup || setup.classList.contains('active')
    seg.classList.toggle('ss-hide', !onSetup)
    if (!onSetup && current === 'workout') show('cv')
  }
  if (setup) new MutationObserver(sync).observe(setup, { attributes: true, attributeFilter: ['class'] })
  sync()

  show(location.hash === '#workout' ? 'workout' : 'cv')
  renderWorkoutPanel(card)
})
