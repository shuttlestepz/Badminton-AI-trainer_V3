/* ============================================================
   ShuttleStepz — js/plans.js  (ES module)
   Everything for the Plans page in ONE file:

     PART 1 · Engines   → window.DietEngine / HydrationEngine / WorkoutEngine
     PART 2 · Extras    → exports used by plans.html:
                          workout log (check-offs, streak, XP), push reminders,
                          AI coach tips, share links, friends, units
     PART 3 · PDF       → downloadDayPdf / downloadWeekPdf / downloadMatchPdf

   Load it in plans.html as a module script (type="module", src="js/plans.js")
   and read the extras with:  import * as X from './js/plans.js'

   Firestore paths used:
     users/{uid}/meta/workout_log   → check-offs, streak, XP-awarded flags
     planReminders/{uid}            → push reminder preferences
   ============================================================ */

import DB from './database.js'
import { getApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js'
import {
  getFirestore, doc, getDoc, setDoc, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js'
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-functions.js'

const db = getFirestore(getApp());

/* ============================================================
   PART 1 · ENGINES (Diet + Hydration + Workout)
   ============================================================ */

// ======================================================================
// DIET ENGINE
// window.DietEngine.calculateDietPlan({ weightKg, heightCm, age, sex, trainingDaysPerWeek, goal, sweatRate })
// ======================================================================
(function (global) {
  'use strict';

  // Mifflin-St Jeor BMR
  function calculateBMR({ weightKg, heightCm, age, sex }) {
    const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
    return sex === 'female' ? base - 161 : base + 5;
  }

  // Activity multiplier scaled to training days/week
  function activityMultiplier(trainingDaysPerWeek) {
    if (trainingDaysPerWeek <= 0) return 1.2;
    if (trainingDaysPerWeek <= 2) return 1.375;
    if (trainingDaysPerWeek <= 4) return 1.55;
    if (trainingDaysPerWeek <= 6) return 1.725;
    return 1.9;
  }

  function goalAdjustment(goal) {
    switch (goal) {
      case 'lean': return 0.85;
      case 'gain': return 1.12;
      default: return 1.0;
    }
  }

  function proteinPerKg(goal) {
    switch (goal) {
      case 'lean': return 2.0;
      case 'gain': return 1.8;
      default: return 1.6;
    }
  }

  function fatPerKg() { return 0.9; }

  // Daily sodium guidance (mg) by sweat rate — general guidance only
  function sodiumTargetMg(sweatRate) {
    switch (sweatRate) {
      case 'light': return 1800;
      case 'heavy': return 3200;
      case 'normal':
      default: return 2300;
    }
  }

  function calculateDietPlan({ weightKg, heightCm, age, sex, trainingDaysPerWeek, goal, sweatRate }) {
    const bmr = calculateBMR({ weightKg, heightCm, age, sex });
    const tdee = bmr * activityMultiplier(trainingDaysPerWeek);
    const targetCalories = Math.round(tdee * goalAdjustment(goal));

    const proteinG = Math.round(weightKg * proteinPerKg(goal));
    const fatG = Math.round(weightKg * fatPerKg());

    const remainingCal = Math.max(0, targetCalories - proteinG * 4 - fatG * 9);
    const carbG = Math.round(remainingCal / 4);

    return {
      targetCalories,
      bmr: Math.round(bmr),
      tdee: Math.round(tdee),
      macros: { proteinG, carbG, fatG, sodiumMg: sodiumTargetMg(sweatRate) }
    };
  }

  global.DietEngine = { calculateDietPlan };
})(window);

// ======================================================================
// HYDRATION ENGINE
// window.HydrationEngine.calculateHydrationPlan({ weightKg, durationMin, intensity, tempC, sweatRate })
// window.HydrationEngine.HydrationReminder(plan, onReminder)
// ======================================================================
(function (global) {
  'use strict';

  function sweatRateMlPerHour(intensity) {
    switch (intensity) {
      case 'light': return 400;
      case 'intense': return 900;
      default: return 650;
    }
  }

  // Personal sweat-rate multiplier
  function sweatMultiplier(sweatRate) {
    switch (sweatRate) {
      case 'light': return 0.85;
      case 'heavy': return 1.25;
      default: return 1.0;
    }
  }

  function tempAdjustmentMlPerHour(tempC) {
    if (tempC === undefined || tempC === null || isNaN(tempC)) return 0;
    const excess = tempC - 28;
    if (excess <= 0) return 0;
    return Math.round(excess * 15);
  }

  // Humid air slows sweat evaporation, so you lose more fluid for the same effort.
  // Only applies once it is warm (>= 26°C) and humidity is above 60%.
  function humidityAdjustmentMlPerHour(tempC, humidity) {
    if (humidity === undefined || humidity === null || isNaN(humidity)) return 0;
    if (tempC === undefined || tempC === null || isNaN(tempC) || tempC < 26) return 0;
    const excess = humidity - 60;
    if (excess <= 0) return 0;
    return Math.round((excess / 10) * 25); // +25 ml/hr per 10% RH above 60%
  }

  function calculateHydrationPlan({ weightKg, durationMin, intensity, tempC, humidity, sweatRate, tempUnit }) {
    const hours = durationMin / 60;
    const heatMl = tempAdjustmentMlPerHour(tempC);
    const humidMl = humidityAdjustmentMlPerHour(tempC, humidity);
    const baseRate = (sweatRateMlPerHour(intensity) + heatMl + humidMl) * sweatMultiplier(sweatRate);

    const duringTotalMl = Math.round(baseRate * hours);
    const preMl = Math.round(weightKg * 5) + (tempC > 30 ? 150 : 0); // extra pre-load on hot days

    let duringIntervalMin = 20;
    if (intensity === 'intense' || (tempC && tempC > 32)) duringIntervalMin = 15;
    if (intensity === 'light' && !(tempC && tempC > 32)) duringIntervalMin = 25;

    const numIntervals = Math.max(1, Math.round(durationMin / duringIntervalMin));
    const duringPerIntervalMl = Math.round(duringTotalMl / numIntervals);
    const postMl = Math.round(duringTotalMl * 0.5);
    const totalMl = preMl + duringTotalMl + postMl;

    // Human-readable weather note for the UI
    let weatherNote = '';
    const fmtT = (c) => tempUnit === 'F' ? Math.round(c * 9 / 5 + 32) + '°F' : Math.round(c) + '°C';
    if (tempC !== undefined && tempC !== null && !isNaN(tempC)) {
      const hum = (humidity !== undefined && humidity !== null && !isNaN(humidity)) ? ` & ${Math.round(humidity)}% humidity` : '';
      if (heatMl + humidMl > 0) {
        weatherNote = `🌡️ ${fmtT(tempC)}${hum}: added about ${heatMl + humidMl} ml/hr and shorter sip gaps to cover the extra sweat loss.`;
      } else if (tempC < 18) {
        weatherNote = `❄️ ${fmtT(tempC)}${hum}: cool weather, so no heat adjustment needed. Keep sipping regularly, thirst is easy to miss in the cold.`;
      } else {
        weatherNote = `🌤️ ${fmtT(tempC)}${hum}: comfortable conditions, no heat adjustment needed.`;
      }
    }

    return {
      totalMl, preMl, duringTotalMl, duringPerIntervalMl, duringIntervalMin, postMl,
      tempC: (tempC === undefined || isNaN(tempC)) ? null : tempC,
      humidity: (humidity === undefined || isNaN(humidity)) ? null : humidity,
      heatAdjustMlPerHour: heatMl + humidMl,
      weatherNote,
      electrolytes: electrolyteGuidance({ durationMin, intensity, tempC, humidity, sweatRate })
    };
  }

  // Electrolyte guidance — general guidance only, not medical advice
  function electrolyteGuidance({ durationMin, intensity, tempC, humidity, sweatRate }) {
    const hot = (tempC >= 32) || (tempC >= 28 && humidity >= 65);
    const heavy = sweatRate === 'heavy';
    const needed = durationMin >= 60 || hot || (heavy && durationMin >= 45) || (intensity === 'intense' && durationMin >= 45);

    const warnings = [
      'Muscle cramps or twitching',
      'Dark yellow urine (aim for pale straw colour)',
      'Dizziness, headache or unusual tiredness',
      'Stop, rest in the shade and seek medical help if you feel confused or faint'
    ];

    if (!needed) {
      return {
        needed: false,
        headline: '💧 Plain water is enough for this session',
        sodiumMgPerHour: 0, sodiumTotalMg: 0,
        options: ['Plain water during play', 'A normal meal afterwards replaces the small amount of salt you lose'],
        warnings,
        caution: ''
      };
    }

    let perHour = sweatRate === 'light' ? 250 : heavy ? 500 : 350;
    if (hot) perHour += 100;
    perHour = Math.min(perHour, 700);
    const total = Math.round((perHour * durationMin / 60) / 10) * 10;

    return {
      needed: true,
      headline: hot ? '🔥 Hot conditions: add electrolytes to your drink' : '🧂 Add electrolytes to your drink',
      sodiumMgPerHour: perHour,
      sodiumTotalMg: total,
      options: [
        '🍋 Lemon-salt water: 500 ml water + ¼ tsp salt + lemon + 1 tsp sugar (about 575 mg sodium)',
        '🥥 Coconut water: natural potassium, add a small pinch of salt',
        '💊 ORS sachet or electrolyte tablet: follow the label',
        '🍌 After play: a banana (potassium) plus a salty snack and water'
      ],
      warnings,
      caution: 'Do not overdrink: sip to match the plan, because too much plain water can dilute your sodium. If you have high blood pressure or a kidney condition, check with your doctor before adding salt.'
    };
  }

  // Asks the browser for location, then fetches live weather (Open-Meteo: free, no API key).
  // Your coordinates are used only for this one request and are never stored.
  function getLocalWeather() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('Location is not supported on this device')); return; }
      navigator.geolocation.getCurrentPosition(async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + latitude.toFixed(3) +
                      '&longitude=' + longitude.toFixed(3) +
                      '&current=temperature_2m,relative_humidity_2m&timezone=auto';
          const res = await fetch(url);
          if (!res.ok) throw new Error('Weather service unavailable');
          const data = await res.json();
          const c = data.current;
          if (!c || c.temperature_2m === undefined) throw new Error('No weather data returned');
          resolve({ tempC: Math.round(c.temperature_2m * 10) / 10, humidity: c.relative_humidity_2m });
        } catch (e) { reject(e); }
      }, (err) => {
        reject(new Error(err && err.code === 1 ? 'Location permission was denied' : 'Could not get your location'));
      }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
    });
  }

  function HydrationReminder(plan, onReminder) {
    this.plan = plan;
    this.onReminder = onReminder;
    this._timerId = null;
  }

  HydrationReminder.prototype.start = function () {
    this.stop();
    const intervalMs = this.plan.duringIntervalMin * 60 * 1000;
    this._timerId = setInterval(() => {
      this.onReminder(`💧 Drink ${this.plan.duringPerIntervalMl} ml now`);
    }, intervalMs);
  };

  HydrationReminder.prototype.stop = function () {
    if (this._timerId) { clearInterval(this._timerId); this._timerId = null; }
  };

  global.HydrationEngine = { calculateHydrationPlan, HydrationReminder, getLocalWeather };
})(window);

// ======================================================================
// WORKOUT ENGINE — 10 exercises per day (2 warm-up + 6 main + 2 cool-down)
// window.WorkoutEngine.generatePlan({ goal, daysPerWeek, level })
// ======================================================================
(function (global) {
  'use strict';

  // Sets for MAIN exercises by level
  const LEVEL_SCALE = {
    beginner:     { sets: 2, repsLabel: 'lower volume' },
    intermediate: { sets: 3, repsLabel: 'standard volume' },
    advanced:     { sets: 4, repsLabel: 'higher volume' }
  };

  const FOCUS_ROTATIONS = {
    agility:   ['Footwork & Court Speed', 'Reactive Agility', 'Lateral Power', 'Core & Balance', 'Recovery Mobility', 'Full Court Circuit'],
    strength:  ['Lower Body Power', 'Upper Body & Core', 'Explosive Strength', 'Posterior Chain', 'Active Recovery', 'Full Body Strength'],
    endurance: ['Aerobic Base', 'Interval Conditioning', 'Match Endurance', 'Core Stability', 'Active Recovery', 'Long Court Sprints']
  };

  // Entry format: [name, reps-per-set, optionalFixedSets]
  // Warm-ups (2 used per day, rotating) — always 1 set
  const WARMUPS = [
    ['Light jog on the spot', '3 min', 1],
    ['Arm circles & shoulder rolls', '30s', 1],
    ['Dynamic leg swings', '10 reps/side', 1],
    ['High knees & butt kicks', '30s', 1],
    ['Walking lunge with twist', '8 reps/side', 1],
    ['Jumping jacks', '40s', 1]
  ];

  // Cool-downs (2 used per day, rotating) — always 1 set
  const COOLDOWNS = [
    ['Quad stretch', '30s/side', 1],
    ['Hamstring stretch', '30s/side', 1],
    ['Calf & Achilles stretch', '30s/side', 1],
    ['Shoulder & triceps stretch', '30s/side', 1],
    ['Hip flexor stretch', '30s/side', 1],
    ['Deep breathing & walk-out', '2 min', 1]
  ];

  // 6 MAIN exercises per focus
  const MAIN = {
    agility: {
      'Footwork & Court Speed': [
        ['Shadow badminton footwork', '30s'],
        ['Six-corner court touches', '6 corners'],
        ['Split-step drills', '20 reps'],
        ['Agility ladder: in-in-out-out', '2 passes'],
        ['Lunge-and-recover to the net', '10 reps/side'],
        ['Rear-court backpedal footwork', '20 m']
      ],
      'Reactive Agility': [
        ['Reaction ball drills', '15 reps'],
        ['Mirror drills with partner', '45s'],
        ['Cone reaction sprints', '5 cones'],
        ['Partner-call shadow footwork', '30s'],
        ['Clap-signal reaction starts', '8 reps'],
        ['Ball drop-and-catch', '10 reps']
      ],
      'Lateral Power': [
        ['Lateral bounds', '10 reps/side'],
        ['Side shuffle with resistance band', '20 m'],
        ['Crossover step drills', '15 reps'],
        ['Skater jumps', '12 reps'],
        ['Lateral lunges', '10 reps/side'],
        ['Curtsy lunges', '10 reps/side']
      ],
      'Core & Balance': [
        ['Single-leg balance reach', '10 reps/side'],
        ['Plank with shoulder taps', '20 taps'],
        ['Bosu ball squats', '12 reps'],
        ['Dead bugs', '12 reps/side'],
        ['Side plank', '30s/side'],
        ['Single-leg Romanian deadlift', '8 reps/side']
      ],
      'Recovery Mobility': [
        ['Hip flexor mobility flow', '30s/side'],
        ['Ankle circles & calf stretch', '30s/side'],
        ['Foam rolling — legs', '2 min'],
        ['Foam rolling — back', '2 min'],
        ['90/90 hip rotations', '10 reps/side'],
        ['Thoracic spine rotations', '10 reps/side']
      ],
      'Full Court Circuit': [
        ['Full-court shadow rally', '40s'],
        ['Multi-shuttle feed footwork', '8 shuttles'],
        ['Star drill', '5 points'],
        ['Net-to-rear lunge sprints', '10 reps'],
        ['Skipping rope', '60s'],
        ['Burpees', '10 reps']
      ]
    },
    strength: {
      'Lower Body Power': [
        ['Barbell/bodyweight squats', '8 reps'],
        ['Bulgarian split squats', '10 reps/side'],
        ['Box jumps', '6 reps'],
        ['Walking lunges', '12 reps/side'],
        ['Standing calf raises', '15 reps'],
        ['Wall sit', '40s']
      ],
      'Upper Body & Core': [
        ['Push-ups', '12 reps'],
        ['Dumbbell rows', '10 reps/side'],
        ['Plank hold', '45s'],
        ['Overhead dumbbell press', '10 reps'],
        ['Band pull-aparts', '15 reps'],
        ['Wrist curls (racket strength)', '15 reps']
      ],
      'Explosive Strength': [
        ['Jump squats', '8 reps'],
        ['Medicine ball slams', '10 reps'],
        ['Broad jumps', '6 reps'],
        ['Medicine ball rotational throws', '8 reps/side'],
        ['Tuck jumps', '8 reps'],
        ['Plyometric push-ups', '6 reps']
      ],
      'Posterior Chain': [
        ['Romanian deadlifts', '8 reps'],
        ['Glute bridges', '15 reps'],
        ['Nordic hamstring curls', '6 reps'],
        ['Back extensions', '12 reps'],
        ['Hip thrusts', '10 reps'],
        ['Good mornings', '10 reps']
      ],
      'Active Recovery': [
        ['Light mobility circuit', '5 min', 1],
        ['Banded shoulder work', '15 reps'],
        ['Cat-cow', '10 reps'],
        ["World's greatest stretch", '6 reps/side'],
        ['Banded side walks', '12 steps/side'],
        ['Easy walk', '10 min', 1]
      ],
      'Full Body Strength': [
        ['Deadlifts', '6 reps'],
        ['Overhead press', '8 reps'],
        ['Weighted step-ups', '10 reps/side'],
        ['Pull-ups (or assisted)', '6 reps'],
        ['Goblet squats', '10 reps'],
        ["Farmer's carry", '30 m']
      ]
    },
    endurance: {
      'Aerobic Base': [
        ['Steady-state jog', '20 min', 1],
        ['Skipping rope', '3 min'],
        ['Cycling — moderate pace', '15 min', 1],
        ['Rowing machine — steady', '8 min', 1],
        ['Brisk incline walk', '8 min', 1],
        ['Easy-pace shadow footwork', '4 min', 1]
      ],
      'Interval Conditioning': [
        ['Shuttle sprints', '30s on / 30s off'],
        ['Bike sprints', '20s on / 40s off'],
        ['Burpee intervals', '45s'],
        ['Mountain climber intervals', '30s'],
        ['High-knee sprints', '30s'],
        ['Jump squat intervals', '30s']
      ],
      'Match Endurance': [
        ['Simulated multi-game rally drills', '15 min'],
        ['On-court conditioning circuit', '1 circuit'],
        ['Continuous feed & clear drill', '5 min'],
        ['Net-play & drop endurance', '3 min'],
        ['Ladder + shadow footwork combo', '2 min'],
        ['Doubles rotation drill', '4 min']
      ],
      'Core Stability': [
        ['Plank variations', '40s'],
        ['Russian twists', '20 reps'],
        ['Mountain climbers', '30s'],
        ['Hollow body hold', '25s'],
        ['Bicycle crunches', '20 reps'],
        ['Bird-dog', '10 reps/side']
      ],
      'Active Recovery': [
        ['Easy swim or walk', '20 min', 1],
        ['Dynamic stretching flow', '10 min', 1],
        ['Foam rolling', '10 min', 1],
        ["Child's pose", '60s'],
        ['Seated hamstring stretch', '30s/side'],
        ['Box breathing', '3 min', 1]
      ],
      'Long Court Sprints': [
        ['Repeated court-length sprints', '20 m'],
        ['Tempo run', '15 min', 1],
        ['Suicide runs', '1 run'],
        ['Stair or hill sprints', '15s'],
        ['Band-resisted sprints', '15 m'],
        ['Recovery jog', '5 min', 1]
      ]
    }
  };

  const NOTES = {
    agility: 'Focus on quick, light ground contact and staying low. Quality of movement matters more than speed early on — rest fully between reps.',
    strength: 'Prioritize form over load, especially as a beginner. Allow 48 hours between sessions targeting the same muscle groups.',
    endurance: 'Build volume gradually week to week. Keep easy days genuinely easy so hard days can be hard.'
  };

  // ---------- Equipment tags ----------
  function equipmentTag(name) {
    if (/shadow|floor|\(no |bodyweight|backpack|water bottle|tape marks|marked line/i.test(name)) return 'none';
    if (/barbell|deadlift|overhead|pull-up|dumbbell|goblet|farmer|weighted|nordic|hip thrust|good morning|back extension|wrist curl/i.test(name)) return 'weights';
    if (/rowing|cycling|bike|box jump/i.test(name)) return 'machine';
    if (/band/i.test(name)) return 'band';
    if (/bosu|medicine ball/i.test(name)) return 'gear';
    if (/ladder|cone|reaction ball|ball drop|star drill|six-corner|multi-shuttle|rally|feed|net-play|on-court|doubles|suicide|court-length|net-to-rear|lunge-and-recover to the net/i.test(name)) return 'court';
    return 'none';
  }
  const TAG_LABEL = { weights: 'Weights', machine: 'Machine', band: 'Band', gear: 'Gear', court: 'Court/cones', none: 'No equipment' };

  // ---------- Low-impact (joint-friendly) alternatives: first match wins ----------
  const LOW_IMPACT = [
    [/lateral bounds/i, 'Lateral step-and-reach'],
    [/skater jumps/i, 'Slow skater steps'],
    [/box jumps/i, 'Step-ups onto a low step'],
    [/jump squat intervals/i, 'Tempo squat intervals'],
    [/jump squats/i, 'Tempo squats'],
    [/broad jumps/i, 'Fast squat-and-reach'],
    [/tuck jumps/i, 'High-knee marches'],
    [/plyometric push-ups/i, 'Tempo push-ups'],
    [/burpee/i, 'Step-back burpees (no jump)'],
    [/jumping jacks/i, 'Step jacks'],
    [/skipping rope/i, 'Marching in place'],
    [/high-knee sprints/i, 'Fast high-knee marches'],
    [/high knees/i, 'High-knee marches'],
    [/net-to-rear lunge sprints/i, 'Net-to-rear shadow steps (walk pace)'],
    [/shuttle sprints/i, 'Brisk shuttle walks'],
    [/court-length sprints/i, 'Brisk court-length walks'],
    [/stair or hill sprints/i, 'Incline brisk walk'],
    [/band-resisted sprints/i, 'Band-resisted brisk walks'],
    [/suicide runs/i, 'Brisk court-line walks'],
    [/light jog/i, 'Easy marching on the spot'],
    [/steady-state jog/i, 'Brisk power walk'],
    [/tempo run/i, 'Brisk power-walk intervals'],
    [/recovery jog/i, 'Easy walk'],
    [/walking lunge with twist/i, 'Standing torso twists'],
    [/walking lunges/i, 'Supported split squats (shallow)'],
    [/bulgarian/i, 'Supported single-leg sit-to-stand'],
    [/lateral lunges/i, 'Side-step squats'],
    [/curtsy/i, 'Shallow reverse lunges'],
    [/lunge-and-recover/i, 'Shallow net-step shadow'],
    [/mountain climber/i, 'Slow plank knee drives'],
    [/shadow badminton footwork|full-court shadow|easy-pace shadow/i, 'Slow-pace shadow footwork']
  ];
  function lowImpactAlt(name) {
    for (const [re, alt] of LOW_IMPACT) if (re.test(name)) return alt;
    return null;
  }

  // ---------- No-equipment alternatives ----------
  const NO_EQUIP = [
    [/barbell\/bodyweight squats/i, 'Bodyweight squats'],
    [/bosu ball squats/i, 'Bodyweight squats'],
    [/goblet squats/i, 'Bodyweight squats'],
    [/dumbbell rows/i, 'Backpack rows'],
    [/overhead dumbbell press|overhead press/i, 'Pike push-ups'],
    [/band pull-aparts/i, 'Reverse snow angels'],
    [/wrist curls/i, 'Wrist curls with a water bottle'],
    [/medicine ball slams/i, 'Squat-and-slam (no ball)'],
    [/medicine ball rotational/i, 'Fast standing torso twists'],
    [/romanian deadlifts/i, 'Single-leg hip hinge (bodyweight)'],
    [/single-leg romanian/i, 'Single-leg hip hinge (bodyweight)'],
    [/deadlifts/i, 'Single-leg hip hinge (bodyweight)'],
    [/nordic/i, 'Towel hamstring slides'],
    [/back extensions/i, 'Superman holds'],
    [/hip thrusts/i, 'Single-leg glute bridges'],
    [/good mornings/i, 'Bodyweight hip hinge'],
    [/weighted step-ups/i, 'Step-ups (bodyweight)'],
    [/pull-ups/i, 'Prone Y-T-W raises'],
    [/farmer/i, 'Backpack carry'],
    [/banded shoulder/i, 'Wall slides'],
    [/banded side walks/i, 'Side-lying leg raises'],
    [/side shuffle with resistance band/i, 'Side shuffle (no band)'],
    [/band-resisted sprints/i, 'Fast uphill or stair strides'],
    [/box jumps/i, 'Squat jumps'],
    [/cycling/i, 'Brisk jog or step-ups'],
    [/rowing machine/i, 'Squat + shadow-boxing circuit'],
    [/bike sprints/i, 'Fast high-knee sprints'],
    [/agility ladder/i, 'Floor-line quick feet (in-in-out-out)'],
    [/cone reaction/i, 'Clap-call reaction sprints'],
    [/reaction ball/i, 'Shadow reaction steps to random calls'],
    [/ball drop/i, 'Reaction step to a clap'],
    [/six-corner/i, 'Six-point floor footwork (tape marks)'],
    [/star drill/i, 'Floor star drill (tape marks)'],
    [/multi-shuttle/i, 'Shadow footwork to random calls'],
    [/simulated multi-game/i, 'Shadow rally rounds'],
    [/on-court conditioning/i, 'Shadow footwork circuit'],
    [/continuous feed/i, 'Shadow clear-and-drop rounds'],
    [/net-play/i, 'Shadow net-play rounds'],
    [/doubles rotation/i, 'Shadow rotation drill'],
    [/ladder \+ shadow/i, 'Floor-line + shadow footwork combo'],
    [/suicide/i, 'Fast out-and-back shuttle runs (marked line)'],
    [/court-length/i, 'Fast 20 m sprints (marked line)'],
    [/net-to-rear/i, 'Shadow net-to-rear lunge sprints'],
    [/lunge-and-recover to the net/i, 'Shadow lunge-and-recover']
  ];
  function noEquipAlt(name) {
    for (const [re, alt] of NO_EQUIP) if (re.test(name)) return alt;
    return null;
  }

  // ---------- Weak-spot drills (replace the last 2 main exercises) ----------
  const WEAK_SPOT = {
    reaction: [
      ['Random-call shadow footwork', '30s'], ['Clap-start reaction sprints', '8 reps'],
      ['Partner hand-signal reaction steps', '45s'], ['Colour/number-call reaction steps', '6 calls']
    ],
    splitstep: [
      ['Split-step timing to a clap', '20 reps'], ['Split-step + first-step burst', '12 reps'],
      ['Split-step to 4 corners', '4 corners'], ['Drop-step reaction drill', '10 reps']
    ],
    footwork: [
      ['Six-corner shadow footwork', '30s'], ['Lunge-and-recover to the net', '10 reps/side'],
      ['Rear-court chasse steps', '12 reps'], ['Cross-step backcourt drill', '10 reps']
    ],
    technique: [
      ['Slow-motion shadow strokes', '10 reps'], ['Wall racket-swing drill', '15 reps'],
      ['Overhead clear shadow with footwork', '12 reps'], ['Serve-shape practice', '15 reps']
    ]
  };

  // ---------- Timing ----------
  function workSeconds(reps) {
    const r = String(reps);
    let m;
    if ((m = r.match(/(\d+)\s*min/))) return Number(m[1]) * 60;
    if ((m = r.match(/(\d+)s\s*on/))) return Number(m[1]) * 2;
    if ((m = r.match(/(\d+)s\/side/))) return Number(m[1]) * 2;
    if ((m = r.match(/(\d+)s\b/))) return Number(m[1]);
    if ((m = r.match(/(\d+)\s*reps\/side/))) return Number(m[1]) * 2 * 3;
    if ((m = r.match(/(\d+)\s*reps/))) return Number(m[1]) * 3;
    if ((m = r.match(/(\d+)\s*m\b/))) return Math.round(Number(m[1]) * 0.5);
    if ((m = r.match(/(\d+)/))) return Number(m[1]) * 8;
    return 30;
  }

  function restSeconds(goal, level, focus, fixed, reps) {
    if (fixed === 1 || /on \/ \d+s off/.test(reps) || /\d+\s*min/.test(reps)) return 0;
    let base = goal === 'strength' ? 75 : 30;
    if (/Explosive|Power/i.test(focus)) base += 15;
    if (level === 'beginner') base += 15;
    if (level === 'advanced') base -= 10;
    return Math.max(15, base);
  }

  const SCHEDULE = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5] };
  const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  function progressionPlan(goal, level) {
    const hold = level === 'beginner' ? ' Beginners: repeat Week 1 until it feels easy.' : '';
    const sets = {
      agility: [
        'Learn the patterns: smooth, controlled and low.',
        'Add 2–3 reps (or 5 s) to each drill, same rest.',
        'Cut rest by 10 s and move faster, keeping form sharp.',
        'Deload: drop 1 set from every main drill and polish technique.'
      ],
      strength: [
        'Find loads where the last 2 reps are hard but clean.',
        'Add 1 rep per set, or about 2.5% load.',
        'Add 1 set on the big lifts, or about 5% load.',
        'Deload: 1 set fewer and lighter loads to recover.'
      ],
      endurance: [
        'Set a comfortable base, finishing each session feeling fresh.',
        'Add about 10% to the durations.',
        'Add about 10% again, or shorten recovery between intervals.',
        'Deload: cut volume by a third and enjoy easy movement.'
      ]
    }[goal] || [];
    return sets.map((text, i) => ({ week: i + 1, title: ['Foundation', 'Build', 'Push', 'Deload'][i], text: i === 0 ? text + hold : text }));
  }

  function generatePlan({ goal, daysPerWeek, level, equipment, lowImpact, weakSpot }) {
    const g = MAIN[goal] ? goal : 'agility';
    const rotation = FOCUS_ROTATIONS[g];
    const library = MAIN[g];
    const scale = LEVEL_SCALE[level] || LEVEL_SCALE.intermediate;
    const noEq = equipment === 'none';
    const days = Math.max(2, Math.min(6, Math.round(daysPerWeek)));
    const weeklyPlan = [];

    for (let i = 0; i < days; i++) {
      const focus = rotation[i % rotation.length];
      const recoveryDay = /Recovery/i.test(focus);

      const warm = [WARMUPS[(i * 2) % WARMUPS.length], WARMUPS[(i * 2 + 1) % WARMUPS.length]];
      let main = library[focus].slice();
      const cool = [COOLDOWNS[(i * 2) % COOLDOWNS.length], COOLDOWNS[(i * 2 + 1) % COOLDOWNS.length]];

      // Weak-spot focus: swap the last 2 main drills for targeted ones
      let weakNames = [];
      if (weakSpot && WEAK_SPOT[weakSpot] && !recoveryDay) {
        const pool = WEAK_SPOT[weakSpot];
        const picks = [pool[(i * 2) % pool.length], pool[(i * 2 + 1) % pool.length]];
        main = main.slice(0, 4).concat(picks);
        weakNames = picks.map(p => p[0]);
      }

      const build = (list, phase) => list.map(([name0, reps, fixedSets]) => {
        let name = name0, orig = null, swapNote = '';
        if (lowImpact) { const a = lowImpactAlt(name); if (a) { orig = orig || name; name = a; swapNote = 'low-impact'; } }
        if (noEq) {
          let tag = equipmentTag(name);
          if (tag !== 'none') { const a = noEquipAlt(name) || noEquipAlt(name0); if (a) { orig = orig || name0; name = a; swapNote = swapNote || 'no equipment'; } }
        }
        // Long timed blocks: 1 set (5+ min) or max 2 sets (3-4 min) so sessions stay realistic
        const mins = (String(reps).match(/(\d+)\s*min/) || [])[1];
        let sets = fixedSets || scale.sets;
        if (mins && !fixedSets) sets = Number(mins) >= 5 ? 1 : Math.min(sets, 2);
        const restSec = phase === 'Main' ? restSeconds(g, level, focus, sets === 1 ? 1 : fixedSets, reps) : 0;
        // Offer a one-tap alternative if something else is available
        let alt = null;
        if (!orig) alt = lowImpactAlt(name) || (equipmentTag(name) !== 'none' ? noEquipAlt(name) : null);
        return {
          name, sets, reps, phase, restSec,
          equipment: equipmentTag(name),
          alt, original: orig, swapNote,
          weakSpot: weakNames.includes(name0)
        };
      });

      const exercises = [...build(warm, 'Warm-up'), ...build(main, 'Main'), ...build(cool, 'Cool-down')];
      const seen = new Set();
      exercises.forEach(ex => { if (seen.has(ex.name)) ex.name += ' (variation)'; seen.add(ex.name); });

      // Session length estimate (work + rest, rounded up to 5 min)
      const secs = exercises.reduce((a, ex) => a + ex.sets * (workSeconds(ex.reps) + ex.restSec), 0);
      const durationMin = Math.max(20, Math.ceil(secs / 60 / 5) * 5);
      const equipmentList = [...new Set(exercises.map(e => e.equipment).filter(t => t !== 'none'))].map(t => TAG_LABEL[t]);

      weeklyPlan.push({ day: i + 1, focus, exercises, durationMin, equipmentList });
    }

    // Weekly schedule with rest days placed automatically
    const slots = SCHEDULE[days];
    const schedule = DOW.map((dow, idx) => {
      const k = slots.indexOf(idx);
      return k >= 0
        ? { dow, type: 'train', day: weeklyPlan[k].day, focus: weeklyPlan[k].focus }
        : { dow, type: 'rest', note: 'Rest: walk 20–30 min, stretch, sleep 7–9 h' };
    });

    const note = `${NOTES[g]} Sets shown reflect ${level} level (${scale.repsLabel}).`;
    return {
      weeklyPlan, note, schedule,
      progression: progressionPlan(g, level),
      options: { goal: g, level: level || 'intermediate', days, equipment: noEq ? 'none' : 'any', lowImpact: !!lowImpact, weakSpot: weakSpot || 'none' }
    };
  }

  // ---------- MATCH-DAY MODE ----------
  // when: 'today' | 'tomorrow' | 'in2'. weightKg is optional (adds exact fluid amounts).
  function generateMatchPlan({ when, weightKg }) {
    const w = Number(weightKg) > 0 ? Number(weightKg) : null;
    const ml = (perKg) => Math.round((w * perKg) / 10) * 10;
    const preFluid = w ? `${ml(5)}–${ml(7)} ml` : '5–7 ml per kg of body weight';
    const sip = '150–250 ml';

    const stepIn2 = {
      when: 'In 2 days', icon: '🎯', title: 'Sharpen (light session, 25 min)',
      items: [
        'Shadow footwork at match pace: 3 × 30 s, full rest between',
        'Split-step timing: 2 × 15 reps',
        '5 min easy mobility (hips, calves, shoulders)',
        'No heavy legs or new drills, you should finish fresh ✅',
        'Normal balanced meals with a carb source at each (rice, roti, oats)',
        'Sleep 7–9 hours 😴'
      ]
    };
    const stepTomorrow = {
      when: 'Day before', icon: '🍚', title: 'Prime & fuel',
      items: [
        '15–20 min easy shadow footwork + stretching, keep it short',
        'Carb-rich meals all day: rice, roti, pasta, potatoes, banana. Nothing new or very spicy',
        'Drink steadily all day. Aim for pale-straw urine 💧',
        'Pack your bag tonight: racket, spare grip, shoes, 2 shirts, towel, water bottle, electrolyte, banana 🎒',
        'In bed early: aim for 8+ hours 😴'
      ]
    };
    const stepsMatch = [
      { when: '3–4 h before', icon: '🍳', title: 'Breakfast / main meal',
        items: ['Carb-rich, low in fat and fibre: idli, oats, toast + egg, banana', `Drink ${preFluid} with it`, 'Skip anything unfamiliar'] },
      { when: '2–3 h before', icon: '💧', title: 'Top up fluids',
        items: ['Sip water steadily, pale urine is the goal', 'If you are hungry: a small snack such as a banana or dates'] },
      { when: '45–60 min before', icon: '🔥', title: '15-min activation warm-up',
        items: ['Do the warm-up routine below', `Sip ${sip} before you step on court`] },
      { when: 'During the match', icon: '🏸', title: 'Stay fuelled',
        items: [`Sip ${sip} at every changeover and between games`, 'Interval snack: banana, dates or an energy gel', 'Hot or long day? Use electrolytes (lemon-salt water or ORS) 🧂', 'Dry off, stay in shade and keep legs moving between matches'] },
      { when: 'Within 30 min after', icon: '🥛', title: 'Recover',
        items: ['Fluids + carbs + protein: milk, curd rice, eggs, paneer wrap or a shake', '5–8 min light stretching', 'Relax and sleep well, you earned it 🎉'] }
    ];

    let steps = [];
    if (when === 'in2') steps = [stepIn2, stepTomorrow];
    else if (when === 'tomorrow') steps = [stepTomorrow];
    steps = steps.concat([{ when: 'Match day', icon: '🏟️', title: 'Game-day timeline', sub: stepsMatch }]);

    return {
      title: when === 'today' ? 'Match day is TODAY! 🏟️' : when === 'tomorrow' ? 'Match tomorrow: get ready! 🏟️' : 'Match in 2 days: let\'s prep! 🏟️',
      steps,
      warmup: [
        { name: 'Light jog or marching', reps: '3 min' },
        { name: 'Arm circles & shoulder rolls', reps: '30s' },
        { name: 'Dynamic leg swings', reps: '10 reps/side' },
        { name: 'Walking lunge with twist', reps: '8 reps/side' },
        { name: 'Easy shadow footwork, 4 corners', reps: '2 × 30s' },
        { name: 'Split-step timing', reps: '15 reps' },
        { name: 'Half-speed practice swings', reps: '20 reps' },
        { name: 'Two short bursts to the net', reps: '4 reps' }
      ],
      checklist: ['Racket + spare grip', 'Court shoes + socks', '2 shirts + towel', 'Water bottle + electrolyte', 'Banana / dates / snack', 'ID, entry details and a charged phone'],
      note: 'General guidance, not medical or dietitian advice. Practise your match-day food and drinks in training first, never try something new on the day.'
    };
  }

  global.WorkoutEngine = { generatePlan, generateMatchPlan };
})(window);

/* ============================================================
   PART 2 · EXTRAS (log, reminders, coach tips, sharing, units)
   ============================================================ */

/* 🔑 Paste your Web Push VAPID PUBLIC key here (same one your existing push code uses).
   Only needed if the browser has no push subscription yet. */
export const VAPID_PUBLIC_KEY = ''

function uid() {
  const u = DB.getCurrentUser()
  if (!u) throw new Error('Not signed in')
  return u.uid
}

/* ── Dates ─────────────────────────────────────────────────── */
const pad = n => String(n).padStart(2, '0')
export const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

// Monday of the week containing d
export function weekKey(d = new Date()) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const dow = (x.getDay() + 6) % 7 // Mon = 0
  x.setDate(x.getDate() - dow)
  return dateKey(x)
}

export function dayDiff(a, b) {
  const pa = a.split('-').map(Number), pb = b.split('-').map(Number)
  const da = new Date(pa[0], pa[1] - 1, pa[2]), dbb = new Date(pb[0], pb[1] - 1, pb[2])
  return Math.round((da - dbb) / 86400000)
}

/* ── Workout log (check-offs, streak) ──────────────────────── */
const EMPTY_LOG = () => ({ weeks: {}, streak: 0, bestStreak: 0, lastDone: null, totalDaysDone: 0 })

export async function getWorkoutLog() {
  try {
    const snap = await getDoc(doc(db, 'users', uid(), 'meta', 'workout_log'))
    return snap.exists() ? { ...EMPTY_LOG(), ...snap.data() } : EMPTY_LOG()
  } catch (e) {
    console.warn('[workout_log] read failed', e.message)
    return EMPTY_LOG()
  }
}

export async function saveWorkoutLog(log) {
  // keep only the last 8 weeks so the document stays small
  const keys = Object.keys(log.weeks || {}).sort()
  while (keys.length > 8) delete log.weeks[keys.shift()]
  await setDoc(doc(db, 'users', uid(), 'meta', 'workout_log'), { ...log, updatedAt: serverTimestamp() })
}

// Streak is "alive" if the last workout was today, yesterday, or the day before (one rest day allowed)
export function liveStreak(log) {
  if (!log.lastDone) return 0
  return dayDiff(dateKey(), log.lastDone) <= 2 ? (log.streak || 0) : 0
}

export function daysDoneThisWeek(log) {
  const w = log.weeks?.[weekKey()]
  if (!w || !w.days) return 0
  return Object.values(w.days).filter(d => d.completedOn).length
}

// XP for finishing a workout day: 40 base + 5 per streak day (streak capped at 7)
export const xpForDay = (streak) => 40 + Math.min(streak, 7) * 5

/* 🛡️ XP is granted by the server (functions/xpAwards.js), never by the browser.
   FUNCTIONS_REGION must match REGION in xpAwards.js */
export const FUNCTIONS_REGION = 'asia-south1'

// Ask the server to pay out a finished workout day. Returns:
//   { awarded:true, xp, newXP, newLevel, leveledUp, streak }  or  { awarded:false, reason, message }
export async function claimWorkoutXP({ weekKey, day }) {
  const fn = httpsCallable(getFunctions(getApp(), FUNCTIONS_REGION), 'claimWorkoutXP')
  const res = await fn({ weekKey, day })
  return res.data
}

/* ── Push reminders ────────────────────────────────────────── */
function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}

export async function getReminderPrefs() {
  try {
    const snap = await getDoc(doc(db, 'planReminders', uid()))
    return snap.exists() ? snap.data() : null
  } catch (e) { console.warn('[reminders] read failed', e.message); return null }
}

export async function saveReminderPrefs(prefs) {
  await setDoc(doc(db, 'planReminders', uid()), {
    ...prefs,
    uid: uid(),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    updatedAt: serverTimestamp(),
  }, { merge: true })
}

// Returns { ok:true } or { ok:false, reason }
export async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { ok: false, reason: 'unsupported' }
  }
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') return { ok: false, reason: 'denied' }

  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise(r => setTimeout(() => r(null), 4000)),
  ])
  if (!reg) return { ok: false, reason: 'no-sw' }

  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    if (!VAPID_PUBLIC_KEY) return { ok: false, reason: 'no-vapid' }
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    })
  }
  await DB.savePushSubscription(sub)
  return { ok: true }
}

/* ── AI coach tips (from database.js getAITips) ────────────── */
export async function getCoachTips() {
  try {
    const tips = await DB.getAITips()
    return tips ? extractTipList(tips) : []
  } catch (e) { console.warn('[ai tips] failed', e.message); return [] }
}

// The tips object shape isn't fixed, so pull readable sentences out of it safely
export function extractTipList(tips) {
  const out = []
  const skip = /updated|created|timestamp|time|date|uid|id$/i
  const textKeys = ['tip', 'text', 'message', 'advice', 'summary', 'title', 'description']
  const walk = (v) => {
    if (out.length >= 5 || v == null) return
    if (typeof v === 'string') { const t = v.trim(); if (t.length > 12) out.push(t); return }
    if (Array.isArray(v)) { v.forEach(walk); return }
    if (typeof v === 'object') {
      const hit = textKeys.find(k => typeof v[k] === 'string' && v[k].trim().length > 8)
      if (hit) { out.push(v[hit].trim()); return }
      Object.entries(v).forEach(([k, x]) => { if (!skip.test(k)) walk(x) })
    }
  }
  walk(tips)
  return out
}

export function guessWeakSpot(text) {
  const t = String(text || '').toLowerCase()
  if (/react/.test(t)) return 'reaction'
  if (/split/.test(t)) return 'splitstep'
  if (/foot|movement|speed|agil|court cover|recover/.test(t)) return 'footwork'
  if (/techni|stroke|swing|smash|clear|drop|serve|form|consisten/.test(t)) return 'technique'
  return null
}

/* ── Share a plan ──────────────────────────────────────────── */
export function buildShareLink(o) {
  const url = new URL('plans.html', location.href)
  url.search = ''
  url.hash = ''
  url.searchParams.set('plan', [o.goal, o.days, o.level, o.equipment, o.lowImpact ? 1 : 0, o.weakSpot].join(','))
  return url.toString()
}

export function parseShareParam() {
  const p = new URLSearchParams(location.search).get('plan')
  if (!p) return null
  const [goal, days, level, equipment, impact, weak] = p.split(',')
  const okGoal = ['agility', 'strength', 'endurance'].includes(goal)
  if (!okGoal) return null
  return {
    goal,
    daysPerWeek: Math.max(2, Math.min(6, parseInt(days, 10) || 4)),
    level: ['beginner', 'intermediate', 'advanced'].includes(level) ? level : 'intermediate',
    equipment: equipment === 'none' ? 'none' : 'any',
    lowImpact: impact === '1',
    weakSpot: ['reaction', 'splitstep', 'footwork', 'technique'].includes(weak) ? weak : 'none',
  }
}

export function buildShareText(plan, link) {
  const o = plan.options || {}
  const lines = [`🏸 My ShuttleStepz training plan`, `${(o.goal || 'agility').toUpperCase()} · ${plan.weeklyPlan.length} days/week · ${o.level || ''}`.trim(), '']
  ;(plan.schedule || []).forEach(c => {
    lines.push(c.type === 'train' ? `${c.dow}: Day ${c.day} · ${c.focus}` : `${c.dow}: Rest 😴`)
  })
  lines.push('', `Open it in your Plans page 👉 ${link}`)
  return lines.join('\n')
}

// Resolves with the current friends list (profiles come from the leaderboard collection)
export function getFriendsOnce() {
  return new Promise((resolve, reject) => {
    let unsub = null, done = false
    const timer = setTimeout(() => { if (!done) { done = true; if (unsub) unsub(); resolve([]) } }, 6000)
    try {
      unsub = DB.listenFriends((friends) => {
        if (done) return
        done = true; clearTimeout(timer)
        setTimeout(() => { try { unsub && unsub() } catch (e) {} }, 0)
        resolve(friends)
      })
    } catch (e) { clearTimeout(timer); reject(e) }
  })
}

export const sendChatMessage = (friendUid, text) => DB.sendMessage(friendUid, text)

/* ── Units (kg/lb, °C/°F) ──────────────────────────────────── */
export const KG_PER_LB = 0.45359237
export const loadUnits = () => {
  try { return { mass: 'kg', temp: 'C', ...JSON.parse(localStorage.getItem('ss_units') || '{}') } }
  catch (e) { return { mass: 'kg', temp: 'C' } }
}
export const saveUnits = (u) => { try { localStorage.setItem('ss_units', JSON.stringify(u)) } catch (e) {} }
export const toKg = (v, mass) => mass === 'lb' ? v * KG_PER_LB : v
export const fromKg = (kg, mass) => mass === 'lb' ? kg / KG_PER_LB : kg
export const toC = (v, temp) => temp === 'F' ? (v - 32) * 5 / 9 : v
export const fromC = (c, temp) => temp === 'F' ? c * 9 / 5 + 32 : c

/* ============================================================
   PART 3 · PDF DOWNLOADS (day sheet, week sheet, match plan)
   Built with jsPDF (loaded on demand from cdnjs, only when a
   player taps a PDF button). Nothing is stored anywhere.
   ============================================================ */

// ===== PDF START =====
const PDF_C = {
  green: [31, 168, 90], dark: [15, 26, 19], muted: [90, 107, 96], tint: [241, 251, 245],
  tintLine: [191, 233, 208], line: [214, 234, 221], zebra: [246, 252, 248], rule: [181, 196, 186],
}
const PW = 210, M = 12, CW = 186
/* 🖼️ Your logo for the PDF header (path is relative to plans.html). Change it if your logo lives elsewhere. */
const PDF_LOGO_URL = 'icon/icon-192.png'
const JSPDF_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
const AUTOTABLE_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.5.31/jspdf.plugin.autotable.min.js'

const _pdfLoads = {}
function loadScriptOnce(src) {
  if (!_pdfLoads[src]) {
    _pdfLoads[src] = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      const timer = setTimeout(() => { delete _pdfLoads[src]; reject(new Error('PDF library took too long to load')) }, 15000)
      s.src = src; s.async = true
      s.onload = () => { clearTimeout(timer); resolve() }
      s.onerror = () => { clearTimeout(timer); delete _pdfLoads[src]; reject(new Error('Could not load the PDF library')) }
      document.head.appendChild(s)
    })
  }
  return _pdfLoads[src]
}

async function getJsPDF() {
  if (!(window.jspdf && window.jspdf.jsPDF)) await loadScriptOnce(JSPDF_URL)
  const probe = new window.jspdf.jsPDF()
  if (typeof probe.autoTable !== 'function') await loadScriptOnce(AUTOTABLE_URL)
  return window.jspdf.jsPDF
}

// Loads the logo, crops it to a clean circle and returns a PNG data URL (or null if it can't load)
let _pdfLogoPromise = null
function getPdfLogo() {
  if (!_pdfLogoPromise) {
    _pdfLogoPromise = new Promise((resolve) => {
      const img = new Image()
      const timer = setTimeout(() => resolve(null), 4000)
      img.onload = () => {
        clearTimeout(timer)
        try {
          const size = 256, c = document.createElement('canvas')
          c.width = c.height = size
          const g = c.getContext('2d')
          g.beginPath(); g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); g.closePath(); g.clip()
          const side = Math.min(img.naturalWidth, img.naturalHeight)
          g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size)
          resolve(c.toDataURL('image/png'))
        } catch (e) { resolve(null) }
      }
      img.onerror = () => { clearTimeout(timer); resolve(null) }
      img.src = PDF_LOGO_URL
    }).then((v) => { if (!v) _pdfLogoPromise = null; return v })   // retry next time if it failed
  }
  return _pdfLogoPromise
}

// The built-in PDF fonts can't show emoji or exotic symbols, so strip/replace them
function pdfClean(s) {
  return String(s == null ? '' : s)
    .replace(/[≈]/g, '~').replace(/[→➜▶]/g, '>').replace(/[‐‑‒]/g, '-')
    .replace(/[\u{1F000}-\u{1FFFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]/g, '')
    .replace(/\s+/g, ' ').trim()
}
const pdfDate = () => new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })
const pdfSlug = (s) => pdfClean(s).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'Plan'

function pdfHeader(doc, logo) {
  if (logo) {
    doc.addImage(logo, 'PNG', M, 11.5, 13, 13)
  } else {   // fallback badge if the logo could not be loaded
    doc.setFillColor(...PDF_C.green); doc.circle(M + 6.5, 18, 6.5, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(255, 255, 255)
    doc.text('SS', M + 6.5, 19.3, { align: 'center' })
  }
  doc.setFontSize(15); doc.setTextColor(...PDF_C.dark); doc.text('ShuttleStepz', M + 16, 17.4)
  doc.setFontSize(6.5); doc.setTextColor(...PDF_C.green); doc.text('AI BADMINTON TRAINER', M + 16, 21.8, { charSpace: 0.6 })
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...PDF_C.muted)
  doc.text(pdfDate(), PW - M, 18.6, { align: 'right' })
  doc.setDrawColor(...PDF_C.green); doc.setLineWidth(0.9); doc.line(M, 27, PW - M, 27)
}

function pdfMiniHeader(doc, logo) {
  if (logo) doc.addImage(logo, 'PNG', M, 6.4, 7, 7)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...PDF_C.green); doc.text('ShuttleStepz', logo ? M + 9 : M, 12)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...PDF_C.muted); doc.text(pdfDate(), PW - M, 12, { align: 'right' })
  doc.setDrawColor(...PDF_C.green); doc.setLineWidth(0.6); doc.line(M, 15, PW - M, 15)
}

function pdfFooters(doc) {
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    doc.setDrawColor(...PDF_C.line); doc.setLineWidth(0.3); doc.line(M, 288, PW - M, 288)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...PDF_C.muted)
    doc.text('ShuttleStepz  |  Train smarter', M, 292.5)
    doc.text(`Page ${i} of ${n}`, PW - M, 292.5, { align: 'right' })
  }
}

// Two-colour title ("Day 2 · " dark + focus green), auto-shrinks to fit one line
function pdfTitle(doc, dark, green, y) {
  let size = 21
  doc.setFont('helvetica', 'bold')
  do { doc.setFontSize(size); size -= 1 } while (doc.getTextWidth(dark + green) > CW && size > 12)
  doc.setTextColor(...PDF_C.dark); doc.text(dark, M, y)
  doc.setTextColor(...PDF_C.green); doc.text(green, M + doc.getTextWidth(dark), y)
}

function buildDayPdf(jsPDF, { plan, day, list, logo }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  pdfHeader(doc, logo)
  pdfTitle(doc, `Day ${day.day} · `, pdfClean(day.focus), 40)

  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...PDF_C.muted)
  doc.text('Tick a box after every completed set and rest as shown between sets.', M, 46.5)

  const totalSets = list.reduce((a, ex) => a + (Number(ex.sets) || 0), 0)
  const gear = (day.equipmentList && day.equipmentList.length) ? day.equipmentList.join(', ') : 'None'
  const chips = [
    ['EXERCISES', String(list.length)], ['TOTAL SETS', String(totalSets)],
    ['EST. TIME', day.durationMin ? `~${day.durationMin} min` : '-'], ['EQUIPMENT', pdfClean(gear)],
  ]
  const cw = (CW - 9) / 4
  chips.forEach(([label, value], i) => {
    const x = M + i * (cw + 3)
    doc.setFillColor(...PDF_C.tint); doc.setDrawColor(...PDF_C.tintLine); doc.setLineWidth(0.3)
    doc.roundedRect(x, 51, cw, 14, 2, 2, 'FD')
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(...PDF_C.muted)
    doc.text(label, x + 3, 56.2, { charSpace: 0.4 })
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...PDF_C.dark)
    doc.text(doc.splitTextToSize(value, cw - 6)[0], x + 3, 62)
  })

  // Name / Date lines
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...PDF_C.muted)
  doc.text('Name', M, 74); doc.text('Date', 122, 74)
  doc.setDrawColor(...PDF_C.rule); doc.setLineWidth(0.3)
  doc.line(M + 10, 74.5, 112, 74.5); doc.line(132, 74.5, PW - M, 74.5)

  doc.autoTable({
    startY: 79, margin: { left: M, right: M, bottom: 22 },
    head: [['#', 'Exercise', 'Sets x Reps', 'Rest', 'Done', 'Notes']],
    body: list.map((ex, i) => [i + 1, pdfClean(ex.name), `${ex.sets} × ${pdfClean(ex.reps)}`, ex.restSec ? ex.restSec + 's' : '-', '', '']),
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 9.5, cellPadding: { top: 2.7, bottom: 2.7, left: 2.5, right: 2.5 }, lineColor: PDF_C.line, lineWidth: 0.2, textColor: PDF_C.dark, valign: 'middle' },
    headStyles: { fillColor: PDF_C.green, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8 },
    alternateRowStyles: { fillColor: PDF_C.zebra },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center', fontStyle: 'bold', textColor: PDF_C.green },
      1: { cellWidth: 'auto', fontStyle: 'bold' },
      2: { cellWidth: 29, fontStyle: 'bold', fontSize: 9 },
      3: { cellWidth: 14, halign: 'center', textColor: PDF_C.muted },
      4: { cellWidth: 36 }, 5: { cellWidth: 30 },
    },
    didDrawCell: (d) => {
      if (d.section !== 'body') return
      if (d.column.index === 4) {
        const sets = Math.min(Number(list[d.row.index].sets) || 1, 6)
        doc.setDrawColor(...PDF_C.green); doc.setLineWidth(0.4)
        for (let k = 0; k < sets; k++) doc.rect(d.cell.x + 2.5 + k * 5.4, d.cell.y + (d.cell.height - 3.8) / 2, 3.8, 3.8)
      }
      if (d.column.index === 5) {
        doc.setDrawColor(...PDF_C.rule); doc.setLineWidth(0.25)
        doc.line(d.cell.x + 1.5, d.cell.y + d.cell.height - 3.2, d.cell.x + d.cell.width - 1.5, d.cell.y + d.cell.height - 3.2)
      }
    },
  })

  let y = doc.lastAutoTable.finalY + 9
  if (y > 262) { doc.addPage(); pdfMiniHeader(doc, logo); y = 26 }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...PDF_C.muted); doc.text('SESSION NOTES', M, y, { charSpace: 0.5 })
  doc.setDrawColor(...PDF_C.rule); doc.setLineWidth(0.3)
  doc.line(M, y + 8, PW - M, y + 8); doc.line(M, y + 16, PW - M, y + 16)
  const note = pdfClean(plan && plan.note)
  if (note && y + 28 < 284) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...PDF_C.muted)
    doc.text(doc.splitTextToSize(note, CW), PW / 2, y + 25, { align: 'center' })
  }
  pdfFooters(doc)
  return doc
}

function buildWeekPdf(jsPDF, { plan, listFor, logo }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  pdfHeader(doc, logo)
  const n = plan.weeklyPlan.length
  pdfTitle(doc, 'My Weekly ', 'Training Plan', 40)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...PDF_C.muted)
  doc.text(`${n} training days  ·  10 exercises a day  ·  rest days built in`, M, 46.5)

  let y = 52
  if (plan.schedule && plan.schedule.length) {
    const w = (CW - 12) / 7
    plan.schedule.forEach((c, i) => {
      const x = M + i * (w + 2)
      if (c.type === 'train') {
        doc.setFillColor(...PDF_C.green); doc.setDrawColor(...PDF_C.green); doc.roundedRect(x, y, w, 11, 1.8, 1.8, 'FD')
        doc.setTextColor(232, 255, 240); doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.text(String(c.dow).toUpperCase(), x + w / 2, y + 4.2, { align: 'center' })
        doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.text('Day ' + c.day, x + w / 2, y + 8.6, { align: 'center' })
      } else {
        doc.setFillColor(255, 255, 255); doc.setDrawColor(...PDF_C.tintLine); doc.roundedRect(x, y, w, 11, 1.8, 1.8, 'FD')
        doc.setTextColor(...PDF_C.muted); doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.text(String(c.dow).toUpperCase(), x + w / 2, y + 4.2, { align: 'center' })
        doc.setFontSize(8.5); doc.text('Rest', x + w / 2, y + 8.6, { align: 'center' })
      }
    })
    y += 17
  } else { y += 4 }

  const LIMIT = 281
  plan.weeklyPlan.forEach((day) => {
    const list = listFor(day)
    const need = 8 + list.length * 5.5 + 2
    if (y + need > LIMIT) { doc.addPage(); pdfMiniHeader(doc, logo); y = 21 }

    doc.setFillColor(...PDF_C.green); doc.rect(M, y, CW, 8, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(255, 255, 255)
    doc.text(`Day ${day.day}  ·  ${pdfClean(day.focus)}`, M + 3, y + 5.5)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
    doc.text(`${list.length} exercises${day.durationMin ? '  ·  ~' + day.durationMin + ' min' : ''}`, PW - M - 3, y + 5.4, { align: 'right' })

    doc.autoTable({
      startY: y + 8, margin: { left: M, right: M }, pageBreak: 'avoid',
      body: list.map((ex, i) => [i + 1, pdfClean(ex.name), `${ex.sets} × ${pdfClean(ex.reps)}`, '']),
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: { top: 0.95, bottom: 0.95, left: 2.5, right: 2.5 }, lineColor: PDF_C.line, lineWidth: 0.15, textColor: PDF_C.dark, valign: 'middle' },
      alternateRowStyles: { fillColor: PDF_C.zebra },
      columnStyles: { 0: { cellWidth: 9, halign: 'center', fontStyle: 'bold', textColor: PDF_C.green }, 1: { cellWidth: 'auto' }, 2: { cellWidth: 36, fontStyle: 'bold', halign: 'right' }, 3: { cellWidth: 14 } },
      didDrawCell: (d) => {
        if (d.section === 'body' && d.column.index === 3) {
          doc.setDrawColor(...PDF_C.green); doc.setLineWidth(0.4)
          doc.rect(d.cell.x + (d.cell.width - 3.6) / 2, d.cell.y + (d.cell.height - 3.6) / 2, 3.6, 3.6)
        }
      },
    })
    const endY = doc.lastAutoTable.finalY
    doc.setDrawColor(...PDF_C.green); doc.setLineWidth(0.5); doc.rect(M, y, CW, endY - y)
    y = endY + 5
  })

  if (plan.progression && plan.progression.length) {
    const rows = plan.progression.map(p => ({ head: `Wk ${p.week} · ${pdfClean(p.title)}`, lines: doc.splitTextToSize(pdfClean(p.text), CW - 44) }))
    doc.setFontSize(8.5)
    const h = 12 + rows.reduce((a, r) => a + Math.max(5.5, r.lines.length * 3.8 + 2), 0)
    if (y + h > LIMIT + 4) { doc.addPage(); pdfMiniHeader(doc, logo); y = 21 }
    doc.setDrawColor(...PDF_C.green); doc.setLineWidth(0.5); doc.roundedRect(M, y, CW, h, 2, 2)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...PDF_C.green); doc.text('4-week progression', M + 4, y + 6.5)
    let ry = y + 13
    rows.forEach(r => {
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...PDF_C.dark); doc.text(r.head, M + 4, ry)
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...PDF_C.muted); doc.text(r.lines, M + 40, ry)
      ry += Math.max(5.5, r.lines.length * 3.8 + 2)
    })
    y += h + 4
  }
  const note = pdfClean(plan.note)
  if (note && y + 10 < 284) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...PDF_C.muted)
    doc.text(doc.splitTextToSize(note, CW), PW / 2, y + 3, { align: 'center' })
  }
  pdfFooters(doc)
  return doc
}

function buildMatchPdf(jsPDF, p, logo) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  pdfHeader(doc, logo)
  pdfTitle(doc, '', pdfClean(p.title).replace(/!+$/, ''), 40)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...PDF_C.muted)
  doc.text('Your game plan for the match. Good luck!', M, 46.5)

  const blocks = p.steps.flatMap(st => st.sub
    ? st.sub.map(x => ({ when: x.when, title: x.title, items: x.items }))
    : [{ when: st.when, title: st.title, items: st.items }])

  let y = 53
  const LIMIT = 282
  const newPage = () => { doc.addPage(); pdfMiniHeader(doc, logo); y = 22 }
  blocks.forEach(b => {
    doc.setFontSize(9.5)
    const lines = b.items.map(i => doc.splitTextToSize('-  ' + pdfClean(i), CW - 10))
    const h = 14 + lines.reduce((a, l) => a + l.length * 4.2 + 0.8, 0)
    if (y + h > LIMIT) newPage()
    doc.setDrawColor(...PDF_C.tintLine); doc.setLineWidth(0.4); doc.setFillColor(255, 255, 255); doc.roundedRect(M, y, CW, h, 2, 2, 'FD')
    doc.setFillColor(...PDF_C.green); doc.rect(M, y + 2, 1.4, h - 4, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...PDF_C.green); doc.text(pdfClean(b.when).toUpperCase(), M + 5, y + 5.5, { charSpace: 0.5 })
    doc.setFontSize(11); doc.setTextColor(...PDF_C.dark); doc.text(pdfClean(b.title), M + 5, y + 11)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(60, 72, 64)
    let ly = y + 16.5
    lines.forEach(l => { doc.text(l, M + 5, ly); ly += l.length * 4.2 + 0.8 })
    y += h + 4
  })

  if (y + 40 > LIMIT) newPage()
  doc.autoTable({
    startY: y, margin: { left: M, right: M }, pageBreak: 'avoid',
    head: [['15-min activation warm-up', 'Reps']],
    body: p.warmup.map(w => [pdfClean(w.name), pdfClean(w.reps)]),
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: 9.5, cellPadding: 2.4, lineColor: PDF_C.line, lineWidth: 0.2, textColor: PDF_C.dark },
    headStyles: { fillColor: PDF_C.green, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5 },
    alternateRowStyles: { fillColor: PDF_C.zebra },
    columnStyles: { 0: { fontStyle: 'bold' }, 1: { cellWidth: 34, fontStyle: 'bold' } },
  })
  y = doc.lastAutoTable.finalY + 8
  const needBag = 14 + Math.ceil(p.checklist.length / 2) * 6.5
  if (y + needBag > LIMIT) newPage()
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...PDF_C.muted); doc.text('BAG CHECKLIST', M, y, { charSpace: 0.5 })
  y += 5
  p.checklist.forEach((c, i) => {
    const cx = M + (i % 2) * (CW / 2), cy = y + Math.floor(i / 2) * 6.5
    doc.setDrawColor(...PDF_C.green); doc.setLineWidth(0.4); doc.rect(cx, cy - 3.2, 3.8, 3.8)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...PDF_C.dark); doc.text(pdfClean(c), cx + 6, cy)
  })
  y += Math.ceil(p.checklist.length / 2) * 6.5 + 4
  const note = pdfClean(p.note)
  if (note && y + 10 < 284) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...PDF_C.muted)
    doc.text(doc.splitTextToSize(note, CW), PW / 2, y + 3, { align: 'center' })
  }
  pdfFooters(doc)
  return doc
}

const pdfFileName = (slug) => `ShuttleStepz-${pdfSlug(slug)}.pdf`

// Called from plans.html:  X.downloadDayPdf({ plan, day, list }) etc.
export async function downloadDayPdf(data) {
  const [jsPDF, logo] = await Promise.all([getJsPDF(), getPdfLogo()])
  buildDayPdf(jsPDF, { ...data, logo }).save(pdfFileName(`Day ${data.day.day} ${data.day.focus}`))
}
export async function downloadWeekPdf(data) {
  const [jsPDF, logo] = await Promise.all([getJsPDF(), getPdfLogo()])
  buildWeekPdf(jsPDF, { ...data, logo }).save(pdfFileName('Weekly Training Plan'))
}
export async function downloadMatchPdf(p) {
  const [jsPDF, logo] = await Promise.all([getJsPDF(), getPdfLogo()])
  buildMatchPdf(jsPDF, p, logo).save(pdfFileName('Match Day Plan'))
}
// ===== PDF END =====
