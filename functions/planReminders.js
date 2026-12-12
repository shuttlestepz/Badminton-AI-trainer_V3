/* ============================================================
   ShuttleStepz — functions/planReminders.js
   Scheduled push reminders for the Plans page:
     🏸 "Day 3 · Reactive Agility, 10 exercises, ~35 min" at the user's chosen time
     💧 "Drink 475 ml" two hours before that workout (optional)

   HOW TO ADD
   1. Save this file next to your functions/index.js
   2. In functions/index.js add:
        exports.planReminders = require('./planReminders').planReminders
   3. npm i web-push   (inside the functions folder)
   4. Set your VAPID keys (skip if your existing push code already has them):
        firebase functions:secrets:set VAPID_PUBLIC_KEY
        firebase functions:secrets:set VAPID_PRIVATE_KEY
   5. firebase deploy --only functions:planReminders
   ============================================================ */

const { onSchedule }   = require('firebase-functions/v2/scheduler')
const { defineSecret } = require('firebase-functions/params')
const admin   = require('firebase-admin')
const webpush = require('web-push')

if (!admin.apps.length) admin.initializeApp()
const db = admin.firestore()

const VAPID_PUBLIC  = defineSecret('VAPID_PUBLIC_KEY')
const VAPID_PRIVATE = defineSecret('VAPID_PRIVATE_KEY')

const REGION = 'asia-south1'          // ← match the REGION in your index.js
const DOW    = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const WINDOW_MIN = 15                 // must match the schedule below

// Current local time parts for a given IANA time zone
function localParts(tz, now) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
  })
  const p = Object.fromEntries(f.formatToParts(now).map(x => [x.type, x.value]))
  return {
    dow: DOW.indexOf(p.weekday),
    minutes: (Number(p.hour) % 24) * 60 + Number(p.minute),
    dateKey: `${p.year}-${p.month}-${p.day}`,
  }
}

const hhmmToMin = (s) => { const [h, m] = String(s || '').split(':').map(Number); return (h || 0) * 60 + (m || 0) }
const inWindow = (nowMin, targetMin) => targetMin >= 0 && nowMin >= targetMin && nowMin < targetMin + WINDOW_MIN

async function push(uid, payload) {
  const subDoc = await db.collection('pushSubscriptions').doc(uid).get()
  if (!subDoc.exists) return false
  try {
    await webpush.sendNotification(subDoc.data().subscription, JSON.stringify(payload))
    return true
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) await subDoc.ref.delete().catch(() => {})
    else console.error('[planReminders] push failed', uid, e.statusCode || e.message)
    return false
  }
}

// Core logic, exported so it can be tested with a fake clock
async function runReminders(now = new Date()) {
  const snap = await db.collection('planReminders').where('enabled', '==', true).get()

  for (const d of snap.docs) {
    const prefs = d.data()
    try {
      const t = localParts(prefs.tz || 'UTC', now)
      const today = prefs.sched && prefs.sched[t.dow]
      if (!today || today.type !== 'train') continue

      const workoutMin = hhmmToMin(prefs.workoutTime || '18:00')
      const sent = prefs.lastSent || {}
      const update = {}

      // 💧 pre-workout hydration, 2 hours before
      if (prefs.preHydration && inWindow(t.minutes, workoutMin - 120) && sent.hydration !== t.dateKey) {
        const ml = prefs.preMl ? `${prefs.preMl} ml` : 'a big glass of water'
        if (await push(d.id, { title: '💧 Hydrate before training', body: `Drink ${ml} now. Your session starts in about 2 hours.`, url: 'plans.html' })) {
          update['lastSent.hydration'] = t.dateKey
        }
      }

      // 🏸 workout reminder
      if (inWindow(t.minutes, workoutMin) && sent.workout !== t.dateKey) {
        const time = today.durationMin ? `, ~${today.durationMin} min` : ''
        if (await push(d.id, { title: `🏸 Day ${today.day} · ${today.focus}`, body: `10 exercises${time}. Let's go, keep your streak alive! 🔥`, url: 'plans.html' })) {
          update['lastSent.workout'] = t.dateKey
        }
      }

      if (Object.keys(update).length) await d.ref.update(update)
    } catch (e) {
      console.error('[planReminders] user failed', d.id, e.message)
    }
  }
}

exports.planReminders = onSchedule(
  { schedule: 'every 15 minutes', region: REGION, secrets: [VAPID_PUBLIC, VAPID_PRIVATE], timeoutSeconds: 120 },
  async () => {
    webpush.setVapidDetails('mailto:support@shuttlestepz.app', VAPID_PUBLIC.value(), VAPID_PRIVATE.value())
    await runReminders(new Date())
  }
)

exports._runReminders = runReminders   // used by tests only
