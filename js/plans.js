// plans.js — ShuttleStepz combined Diet + Hydration + Workout engines
// Single-file bundle of DietEngine, HydrationEngine, WorkoutEngine.
// Include with: <script src="js/plans.js"></script>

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
      weatherNote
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
        ['Steady-state jog', '25 min', 1],
        ['Skipping rope', '3 min'],
        ['Cycling — moderate pace', '20 min', 1],
        ['Rowing machine — steady', '10 min', 1],
        ['Brisk incline walk', '10 min', 1],
        ['Easy-pace shadow footwork', '5 min', 1]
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

  function generatePlan({ goal, daysPerWeek, level }) {
    const g = MAIN[goal] ? goal : 'agility';
    const rotation = FOCUS_ROTATIONS[g];
    const library = MAIN[g];
    const scale = LEVEL_SCALE[level] || LEVEL_SCALE.intermediate;

    const days = Math.max(2, Math.min(6, Math.round(daysPerWeek)));
    const weeklyPlan = [];

    for (let i = 0; i < days; i++) {
      const focus = rotation[i % rotation.length];

      const warm = [WARMUPS[(i * 2) % WARMUPS.length], WARMUPS[(i * 2 + 1) % WARMUPS.length]];
      const main = library[focus];
      const cool = [COOLDOWNS[(i * 2) % COOLDOWNS.length], COOLDOWNS[(i * 2 + 1) % COOLDOWNS.length]];

      const build = (list, phase) => list.map(([name, reps, fixedSets]) => ({
        name,
        sets: fixedSets || scale.sets,
        reps,
        phase
      }));

      weeklyPlan.push({
        day: i + 1,
        focus,
        exercises: [
          ...build(warm, 'Warm-up'),
          ...build(main, 'Main'),
          ...build(cool, 'Cool-down')
        ]
      });
    }

    const note = `${NOTES[g]} Sets shown reflect ${level} level (${scale.repsLabel}).`;
    return { weeklyPlan, note };
  }

  global.WorkoutEngine = { generatePlan };
})(window);
