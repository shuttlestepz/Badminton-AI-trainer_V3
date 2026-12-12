// plans.js — ShuttleStepz combined Diet + Hydration + Workout engines
// Single-file bundle of DietEngine, HydrationEngine, WorkoutEngine.
// Include with a script tag pointing to js/plans.js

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

  function calculateHydrationPlan({ weightKg, durationMin, intensity, tempC, humidity, sweatRate }) {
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
    if (tempC !== undefined && tempC !== null && !isNaN(tempC)) {
      const hum = (humidity !== undefined && humidity !== null && !isNaN(humidity)) ? ` & ${Math.round(humidity)}% humidity` : '';
      if (heatMl + humidMl > 0) {
        weatherNote = `🌡️ ${Math.round(tempC)}°C${hum}: added about ${heatMl + humidMl} ml/hr and shorter sip gaps to cover the extra sweat loss.`;
      } else if (tempC < 18) {
        weatherNote = `❄️ ${Math.round(tempC)}°C${hum}: cool weather, so no heat adjustment needed. Keep sipping regularly, thirst is easy to miss in the cold.`;
      } else {
        weatherNote = `🌤️ ${Math.round(tempC)}°C${hum}: comfortable conditions, no heat adjustment needed.`;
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
      options: { equipment: noEq ? 'none' : 'any', lowImpact: !!lowImpact, weakSpot: weakSpot || 'none' }
    };
  }

  global.WorkoutEngine = { generatePlan };
})(window);
