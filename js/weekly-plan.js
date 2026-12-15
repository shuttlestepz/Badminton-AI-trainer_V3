import DB from './database.js'
import { getApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js'
import { getFirestore, doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js'

const db = getFirestore(getApp())

/* ── Dates (same logic as plans.js) ── */
const pad = n => String(n).padStart(2, '0')
export const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export function weekKey(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)) // Monday
  return dateKey(x)
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/* ── Auth helper: waits until the user is ready ── */
export function waitForUser(ms = 6000) {
  return new Promise(res => {
    const t0 = Date.now()
    ;(function poll() {
      let u = null
      try { u = DB.getCurrentUser() } catch (e) {}
      if (u || Date.now() - t0 > ms) return res(u || null)
      setTimeout(poll, 200)
    })()
  })
}

const ref = uid => doc(db, 'users', uid, 'meta', 'weekly_plan')
const cacheKey = uid => `ss_weekly_plan_${uid}`
const cache = (uid, data) => { try { localStorage.setItem(cacheKey(uid), JSON.stringify(data)) } catch (e) {} }

/* ── 🔒 Lock the plan for the week ──
   plan = the object returned by WorkoutEngine.generatePlan(...)
   Returns { locked:true, active } or { locked:false, existing } if a plan is already locked. */
export async function lockWeeklyPlan(plan, { replace = false } = {}) {
  const user = await waitForUser()
  if (!user) throw new Error('Not signed in')
  if (!replace) {
    const existing = await getActivePlan(user.uid)
    if (existing) return { locked: false, existing }
  }
  const active = {
    plan: JSON.parse(JSON.stringify(plan)), // strips undefined for Firestore
    weekKey: weekKey(),
    lockedAt: Date.now(),
    done: {}
  }
  cache(user.uid, active)
  await setDoc(ref(user.uid), active)
  return { locked: true, active }
}

/* ── Load this week's locked plan (null if none / expired) ── */
export async function getActivePlan(uidArg) {
  const uid = uidArg || (await waitForUser())?.uid
  if (!uid) return null
  let data = null
  try {
    const snap = await getDoc(ref(uid))
    if (snap.exists()) data = snap.data()
  } catch (e) { console.warn('[weekly_plan] read failed, using cache', e.message) }
  if (!data) { try { data = JSON.parse(localStorage.getItem(cacheKey(uid)) || 'null') } catch (e) {} }
  if (!data || data.weekKey !== weekKey()) return null // new week = plan expired
  cache(uid, data)
  return data
}

/* ── Today's workout from the locked plan ── */
export function getTodayWorkout(active) {
  if (!active?.plan) return null
  const slot = active.plan.schedule?.[(new Date().getDay() + 6) % 7]
  const day = slot?.type === 'train' ? active.plan.weeklyPlan.find(d => d.day === slot.day) : null
  if (!day) return { rest: true, exercises: [] }
  const key = dateKey()
  const done = active.done?.[key] || {}
  return {
    rest: false, key, dayNo: day.day, focus: day.focus, durationMin: day.durationMin,
    exercises: day.exercises, done,
    completed: day.exercises.every((_, i) => done[i])
  }
}

export async function toggleExercise(active, index, value) {
  const user = await waitForUser()
  const key = dateKey()
  active.done = active.done || {}
  active.done[key] = active.done[key] || {}
  active.done[key][index] = value
  cache(user.uid, active)
  await setDoc(ref(user.uid), { done: { [key]: { [index]: value } } }, { merge: true })
}

/* ── 🔔 Dashboard banner ── */
const banner = (icon, title, sub, href, cta, cls = '') => `
  <div class="ss-wp-banner ${cls}">
    <span class="ss-wp-ico">${icon}</span>
    <div class="ss-wp-txt"><b>${title}</b><small>${sub}</small></div>
    <a class="ss-wp-cta" href="${href}">${cta}</a>
  </div>`

export async function renderTodayBanner(mount) {
  const active = await getActivePlan()
  const t = getTodayWorkout(active)
  if (!active) mount.innerHTML = banner('📅', 'No plan locked for this week', 'Create your weekly plan to get daily reminders!', 'plans.html', 'Create plan')
  else if (t.rest) mount.innerHTML = banner('😴', 'Rest day today', 'Walk, stretch, sleep well. Tomorrow we go again! 💪', 'trainer.html', 'Open Train', 'is-rest')
  else if (t.completed) mount.innerHTML = banner('✅', "Today's workout done!", 'Crushing it! Keep the streak alive 🔥', 'trainer.html#workout', 'View', 'is-done')
  else mount.innerHTML = banner('⏳', "Today's workout is pending", `${esc(t.focus)} · ~${t.durationMin} min. Go to the Train tab to complete it 🏋️`, 'trainer.html#workout', 'Go to Train')
}

/* ── 🎯 Train tab: CV Footwork | Today's Workout ── */
export function initTrainTabs() {
  const btns = document.querySelectorAll('#trainSeg button')
  const show = tab => {
    btns.forEach(b => b.classList.toggle('on', b.dataset.tab === tab))
    document.getElementById('tab-cv').hidden = tab !== 'cv'
    document.getElementById('tab-workout').hidden = tab !== 'workout'
  }
  btns.forEach(b => b.addEventListener('click', () => {
    show(b.dataset.tab)
    history.replaceState(null, '', b.dataset.tab === 'workout' ? '#workout' : location.pathname)
  }))
  show(location.hash === '#workout' ? 'workout' : 'cv')
}

export async function renderWorkoutPanel(mount, { onComplete } = {}) {
  const active = await getActivePlan()
  if (!active) { mount.innerHTML = `<div class="ss-wp-empty">📅 No plan locked this week.<br><br><a class="ss-wp-cta" href="plans.html">Create your plan</a></div>`; return }
  if (getTodayWorkout(active).rest) { mount.innerHTML = `<div class="ss-wp-empty">😴 Rest day today. Walk 20–30 min, stretch, hydrate 💧</div>`; return }

  const paint = () => {
    const t = getTodayWorkout(active)
    const n = t.exercises.filter((_, i) => t.done[i]).length
    const pct = Math.round((n / t.exercises.length) * 100)
    let lastPhase = ''
    const rows = t.exercises.map((e, i) => {
      const head = e.phase !== lastPhase ? `<li class="ss-wp-phase">${e.phase === 'Warm-up' ? '🔥' : e.phase === 'Main' ? '💥' : '🧘'} ${esc(e.phase)}</li>` : ''
      lastPhase = e.phase
      return head + `
        <li class="${t.done[i] ? 'done' : ''}">
          <label><input type="checkbox" data-i="${i}" ${t.done[i] ? 'checked' : ''}>
            <span>${esc(e.name)}</span><small>${e.sets > 1 ? e.sets + ' × ' : ''}${esc(e.reps)}</small></label>
        </li>`
    }).join('')
    mount.innerHTML = `
      <div class="ss-wp-head"><h3>🏋️ Day ${t.dayNo} · ${esc(t.focus)}</h3><span>${n}/${t.exercises.length} done</span></div>
      <div class="ss-wp-bar"><i style="width:${pct}%"></i></div>
      <ul class="ss-wp-list">${rows}</ul>
      ${t.completed ? '<div class="ss-wp-win">🎉 Workout complete! Beast mode! 🔥</div>' : ''}`
    mount.querySelectorAll('input[type=checkbox]').forEach(cb => cb.addEventListener('change', async () => {
      await toggleExercise(active, +cb.dataset.i, cb.checked)
      paint()
      if (getTodayWorkout(active).completed && onComplete) onComplete(active)
    }))
  }
  paint()
}
/* Called from plans.html when you tick an exercise there, so the Dashboard banner and Train tab stay in sync */
export async function mirrorTick(dayNo, exName, on) {
  const active = await getActivePlan()
  const t = getTodayWorkout(active)
  if (!t || t.rest || t.dayNo !== dayNo) return
  const i = t.exercises.findIndex(e => e.name === exName)
  if (i < 0) return
  await toggleExercise(active, i, on)
}
