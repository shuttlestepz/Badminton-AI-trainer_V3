import { db } from './firebase.js';
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const DAYS = ['sun','mon','tue','wed','thu','fri','sat'];
const pad = n => String(n).padStart(2, '0');
export const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;

export function weekStartKey(d = new Date()) {
  const x = new Date(d); x.setHours(0,0,0,0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // Monday start
  return dateKey(x);
}

const cacheKey = uid => `ss_weekly_plan_${uid}`;
const ref = uid => doc(db, 'weeklyPlans', uid);
const cache = (uid, plan) => { try { localStorage.setItem(cacheKey(uid), JSON.stringify(plan)); } catch {} };

/* days = { mon:{title, rest:false, exercises:[{name, sets, reps}]}, tue:{...}, ... sun:{...} } */
export async function lockWeeklyPlan(uid, days, meta = {}) {
  const plan = { weekStart: weekStartKey(), lockedAt: Date.now(), days, done: {}, ...meta };
  cache(uid, plan);
  await setDoc(ref(uid), plan);
  return plan;
}

export async function getActivePlan(uid) {
  let plan = null;
  try { const s = await getDoc(ref(uid)); if (s.exists()) plan = s.data(); }
  catch (e) { console.warn('weekly plan fetch failed, using cache', e); }
  if (!plan) { try { plan = JSON.parse(localStorage.getItem(cacheKey(uid)) || 'null'); } catch {} }
  if (!plan || plan.weekStart !== weekStartKey()) return null; // expired or none
  cache(uid, plan);
  return plan;
}

export function getTodayWorkout(plan) {
  if (!plan) return null;
  const day = plan.days?.[DAYS[new Date().getDay()]];
  if (!day || day.rest || !day.exercises?.length) return { rest: true, exercises: [] };
  const key = dateKey();
  const done = plan.done?.[key] || {};
  return { ...day, rest: false, key, done, completed: day.exercises.every((_, i) => done[i]) };
}

export async function toggleExercise(uid, plan, index, value) {
  const key = dateKey();
  plan.done = plan.done || {};
  plan.done[key] = plan.done[key] || {};
  plan.done[key][index] = value;
  cache(uid, plan);
  await setDoc(ref(uid), { done: { [key]: { [index]: value } } }, { merge: true });
}

/* ---------- 🔔 Dashboard banner ---------- */
const banner = (icon, title, sub, href, cta, cls = '') => `
  <div class="ss-wp-banner ${cls}">
    <span class="ss-wp-ico">${icon}</span>
    <div class="ss-wp-txt"><b>${title}</b><small>${sub}</small></div>
    <a class="ss-wp-cta" href="${href}">${cta}</a>
  </div>`;

export async function renderTodayBanner(mount, uid) {
  const plan = await getActivePlan(uid);
  const t = getTodayWorkout(plan);
  if (!plan) mount.innerHTML = banner('📅', 'No plan locked for this week', 'Create your weekly plan to get daily reminders!', 'plans.html', 'Create plan');
  else if (t.rest) mount.innerHTML = banner('😴', 'Rest day today', 'Recover well, tomorrow we go again! 💪', 'trainer.html', 'Open Train', 'is-rest');
  else if (t.completed) mount.innerHTML = banner('✅', "Today's workout done!", 'Crushing it! Keep the streak alive 🔥', 'trainer.html#workout', 'View', 'is-done');
  else mount.innerHTML = banner('⏳', "Today's workout is pending", 'Go to the Train tab to complete it 🏋️', 'trainer.html#workout', 'Go to Train');
}

/* ---------- 🎯 Train tab: two parts ---------- */
export function initTrainTabs() {
  const btns = document.querySelectorAll('#trainSeg button');
  const show = tab => {
    btns.forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    document.getElementById('tab-cv').hidden = tab !== 'cv';
    document.getElementById('tab-workout').hidden = tab !== 'workout';
  };
  btns.forEach(b => b.addEventListener('click', () => { show(b.dataset.tab); history.replaceState(null, '', b.dataset.tab === 'workout' ? '#workout' : location.pathname); }));
  show(location.hash === '#workout' ? 'workout' : 'cv');
}

export async function renderWorkoutPanel(mount, uid, { onComplete } = {}) {
  const plan = await getActivePlan(uid);
  if (!plan) { mount.innerHTML = `<div class="ss-wp-empty">📅 No plan locked this week.<br><a class="ss-wp-cta" href="plans.html">Create your plan</a></div>`; return; }
  const t = getTodayWorkout(plan);
  if (t.rest) { mount.innerHTML = `<div class="ss-wp-empty">😴 Rest day today. Recover, hydrate, come back stronger! 💧</div>`; return; }

  const paint = () => {
    const cur = getTodayWorkout(plan);
    const n = cur.exercises.filter((_, i) => cur.done[i]).length;
    const pct = Math.round((n / cur.exercises.length) * 100);
    mount.innerHTML = `
      <div class="ss-wp-head"><h3>🏋️ ${cur.title || "Today's Workout"}</h3><span>${n}/${cur.exercises.length} done</span></div>
      <div class="ss-wp-bar"><i style="width:${pct}%"></i></div>
      <ul class="ss-wp-list">
        ${cur.exercises.map((e, i) => `
          <li class="${cur.done[i] ? 'done' : ''}">
            <label><input type="checkbox" data-i="${i}" ${cur.done[i] ? 'checked' : ''}>
              <span>${e.name}</span><small>${e.sets ? e.sets + ' × ' : ''}${e.reps || ''}</small></label>
          </li>`).join('')}
      </ul>
      ${cur.completed ? '<div class="ss-wp-win">🎉 Workout complete! Beast mode! 🔥</div>' : ''}`;
    mount.querySelectorAll('input[type=checkbox]').forEach(cb => cb.addEventListener('change', async () => {
      await toggleExercise(uid, plan, +cb.dataset.i, cb.checked);
      paint();
      if (getTodayWorkout(plan).completed && onComplete) onComplete(plan);
    }));
  };
  paint();
}
