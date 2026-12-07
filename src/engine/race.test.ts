import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultTeams } from '../data/teams.ts';
import { TRACKS } from '../data/tracks.ts';
import { runQualifying } from './qualifying.ts';
import { TUNING } from './tuning.ts';
import { RaceSim, aiPaceMode, carId, incidentRatePerSecond, raceForm, referenceRaceLaps } from './race.ts';
import type { RaceConfig } from './race.ts';
import { POINTS_TABLE, scoreRace } from './scoring.ts';
import type { WeatherTimeline } from './weather.ts';

const DT = 0.1;

function makeSim(opts: Partial<RaceConfig> & { trackIndex?: number } = {}): RaceSim {
  const track = TRACKS[opts.trackIndex ?? 0];
  const teams = defaultTeams();
  const seed = opts.seed ?? 1;
  const quali = runQualifying(track, teams, seed);
  return new RaceSim({
    track,
    teams,
    grid: quali.grid,
    laps: opts.laps ?? 20,
    seed,
    playerTeamId: opts.playerTeamId ?? null,
    strategies: opts.strategies,
  });
}

function run(sim: RaceSim): RaceSim {
  sim.start();
  while (sim.phase !== 'finished') sim.step(DT);
  return sim;
}

/** Temporarily override tuning values (e.g. to remove randomness from a measurement). */
function withTuning<T>(overrides: Partial<Record<'incidentsPerRace' | 'failureAtZeroReliability', number>>, fn: () => T): T {
  const target = TUNING as unknown as Record<string, number>;
  const saved = Object.fromEntries(Object.keys(overrides).map((k) => [k, target[k]]));
  Object.assign(target, overrides);
  try {
    return fn();
  } finally {
    Object.assign(target, saved);
  }
}

describe('qualifying', () => {
  it('orders the whole grid with unique cars and faster cars up front', () => {
    const teams = defaultTeams();
    const q = runQualifying(TRACKS[0], teams, 5);
    assert.equal(q.grid.length, 20);
    assert.equal(new Set(q.grid).size, 20);
    const rows = q.rows.map((r) => r.best);
    // Q3 runners (top 10) set faster times than anyone who was knocked out earlier.
    assert.ok(Math.max(...rows.slice(0, 10)) < Math.min(...rows.slice(10)) + 1.5);
    // The strongest car beats the weakest by a clear margin.
    const top = q.grid.indexOf(carId(teams[0], 0));
    const bottom = q.grid.indexOf(carId(teams[9], 1));
    assert.ok(top < bottom);
  });

  it('is deterministic', () => {
    const teams = defaultTeams();
    assert.deepEqual(runQualifying(TRACKS[1], teams, 3), runQualifying(TRACKS[1], teams, 3));
  });

  it('reads the same race-day form the race draws on that seed', () => {
    const sim = makeSim({ seed: 9 });
    for (const car of sim.cars) {
      const w = sim.track.def.weights;
      const perf = car.team.car.power * w.power + car.team.car.aero * w.aero + car.team.car.chassis * w.chassis;
      assert.ok(Math.abs(car.carDelta - (100 - perf) * TUNING.carSecPerPoint - raceForm(9, car.id)) < 1e-9, car.id);
    }
  });

  it('changes from weekend to weekend while the best car still leads more often than not', () => {
    const teams = defaultTeams();
    let sessions = 0;
    let fastestOnPole = 0;
    let slowestBest = Infinity;
    for (const track of TRACKS) {
      const perf = (i: number) => {
        const c = teams[i].car;
        return c.power * track.weights.power + c.aero * track.weights.aero + c.chassis * track.weights.chassis;
      };
      const order = teams.map((_, i) => i).sort((a, b) => perf(b) - perf(a));
      const fastest = teams[order[0]].id;
      const slowest = teams[order[order.length - 1]].id;
      for (let s = 1; s <= 20; s++) {
        const grid = runQualifying(track, teams, s * 7919).grid;
        sessions++;
        if (grid[0].startsWith(`${fastest}:`)) fastestOnPole++;
        slowestBest = Math.min(slowestBest, grid.findIndex((id) => id.startsWith(`${slowest}:`)) + 1);
      }
    }
    const share = fastestOnPole / sessions;
    assert.ok(share >= 0.4 && share <= 0.7, `fastest team on pole ${share}`);
    assert.ok(slowestBest <= 15, `slowest team's best grid slot ${slowestBest}`);
  });
});

describe('race simulation', () => {
  it('is deterministic for a seed', () => {
    const a = run(makeSim({ seed: 11 }));
    const b = run(makeSim({ seed: 11 }));
    assert.deepEqual(a.results(), b.results());
    assert.deepEqual(
      a.events.map((e) => e.message),
      b.events.map((e) => e.message),
    );
    const c = run(makeSim({ seed: 12 }));
    assert.notDeepEqual(a.results(), c.results());
  });

  it('runs to completion with a sensible classification', () => {
    const sim = run(makeSim({ seed: 3, laps: 25 }));
    const rows = sim.results();
    assert.equal(rows.length, 20);
    assert.equal(new Set(rows.map((r) => r.carId)).size, 20);
    assert.equal(rows[0].laps, 25);
    assert.ok(rows[0].finished);
    // Finishers come before retirements, and lap counts never increase down the order.
    let seenRetired = false;
    for (let i = 0; i < rows.length; i++) {
      if (!rows[i].finished) seenRetired = true;
      else assert.ok(!seenRetired, 'a finisher is classified behind a retirement');
      if (i > 0 && rows[i].finished && rows[i - 1].finished) {
        assert.ok(rows[i].laps <= rows[i - 1].laps);
        if (rows[i].laps === rows[i - 1].laps) {
          assert.ok((rows[i].timeS ?? 0) >= (rows[i - 1].timeS ?? 0));
        }
      }
    }
    assert.ok(sim.time > 25 * sim.track.refLap && sim.time < 25 * sim.track.refLap * 1.5);
  });

  it('records plausible lap times and sectors', () => {
    const sim = run(makeSim({ seed: 4, laps: 15 }));
    const ref = sim.track.refLap;
    for (const car of sim.cars) {
      for (const lap of car.laps) {
        assert.ok(lap.time > ref * 0.95, `lap too fast: ${lap.time}`);
        const sum = lap.sectors[0] + lap.sectors[1] + lap.sectors[2];
        assert.ok(Math.abs(sum - lap.time) < 1e-6);
        assert.ok(lap.sectors.every((s) => s > 0));
      }
      if (car.status === 'finished') {
        const clean = car.laps.filter((l) => l.clean);
        for (const l of clean) assert.ok(l.time < ref * 1.25, `clean lap too slow: ${l.time}`);
      }
    }
    assert.ok(sim.fastestLap !== null);
  });

  it('never runs a car out of fuel on the standard setting, and wear stays bounded', () => {
    const sim = run(makeSim({ seed: 6, laps: 30 }));
    for (const car of sim.cars) {
      assert.ok(car.fuel >= 0);
      if (car.status === 'finished') assert.notEqual(car.outReason, 'Out of fuel');
      assert.ok(car.tyre.wear < 1.5, `${car.id} wear ${car.tyre.wear}`);
    }
  });

  it('keeps cars apart on track', () => {
    const sim = makeSim({ seed: 8, laps: 12 });
    sim.start();
    let tooClose = 0;
    while (sim.phase !== 'finished') {
      sim.step(DT);
      if (sim.time < 30) continue;
      const on = sim.cars
        .filter((c) => c.status === 'running' && !c.passing)
        .map((c) => ({ c, pos: sim.track.wrap(c.dist) }))
        .sort((a, b) => a.pos - b.pos);
      for (let i = 0; i < on.length - 1; i++) {
        if (on[i + 1].pos - on[i].pos < 2 && !on[i + 1].c.passing) tooClose++;
      }
    }
    // A few ticks of merging at pit exit are fine; sustained overlap is not.
    assert.ok(tooClose < 200, `cars overlapped for ${tooClose} car-ticks`);
  });

  it('costs roughly twenty to twenty-five seconds to pit under green flags', () => {
    const sim = withTuning({ incidentsPerRace: 0, failureAtZeroReliability: 0 }, () =>
      run(makeSim({ seed: 2, laps: 40 })),
    );
    assert.equal(sim.scCount, 0);
    const losses: number[] = [];
    for (const car of sim.cars) {
      const clean = car.laps.filter((l) => l.clean).map((l) => l.time).sort((a, b) => a - b);
      if (clean.length < 8) continue;
      const median = clean[Math.floor(clean.length / 2)];
      for (let i = 0; i < car.laps.length - 1; i++) {
        if (car.laps[i].pit && car.laps[i + 1].pit) {
          losses.push(car.laps[i].time + car.laps[i + 1].time - 2 * median);
        }
      }
    }
    assert.ok(losses.length >= 10, `expected pit stops to happen, got ${losses.length}`);
    losses.sort((a, b) => a - b);
    const med = losses[Math.floor(losses.length / 2)];
    assert.ok(med > 18 && med < 27, `median pit loss ${med}`);
  });

  it('executes a player pit request with the chosen compound', () => {
    const teams = defaultTeams();
    const playerTeam = teams[3];
    const id = carId(playerTeam, 0);
    const sim = withTuning({ incidentsPerRace: 0, failureAtZeroReliability: 0 }, () => {
      const s = makeSim({
        seed: 5,
        laps: 20,
        playerTeamId: playerTeam.id,
        strategies: {
          [carId(playerTeam, 0)]: { startCompound: 'M', stops: [] },
          [carId(playerTeam, 1)]: { startCompound: 'M', stops: [] },
        },
      });
      s.start();
      s.command({ type: 'pit', carId: id, compound: 'H' });
      while (s.phase !== 'finished') s.step(DT);
      return s;
    });
    const car = sim.carById(id)!;
    assert.equal(car.status, 'finished');
    assert.equal(car.stops.length, 1);
    assert.equal(car.stops[0].compound, 'H');
    assert.ok(car.stops[0].duration > 1.5 && car.stops[0].duration < 12);
    assert.equal(car.penaltySeconds, 0, 'two compounds were used so no penalty');
  });

  describe('a plan whose stops are listed out of lap order', () => {
    const teams = defaultTeams();
    const playerTeam = teams[3];
    const id = carId(playerTeam, 0);
    const inOrder = [{ lap: 6, compound: 'H' as const }, { lap: 14, compound: 'M' as const }];
    const reversed = [inOrder[1], inOrder[0]];
    /** The player's first car's stops, with `stops` as its plan from the start or, with `atLap`, sent on that lap. */
    const stopsMade = (stops: typeof inOrder, atLap?: number) =>
      withTuning({ incidentsPerRace: 0, failureAtZeroReliability: 0 }, () => {
        const plan = { startCompound: 'M' as const, stops };
        const s = makeSim({
          seed: 5,
          laps: 20,
          playerTeamId: playerTeam.id,
          strategies: { [id]: atLap === undefined ? plan : { startCompound: 'M', stops: [] }, [carId(playerTeam, 1)]: { startCompound: 'M', stops: [] } },
        });
        s.start();
        if (atLap !== undefined) {
          while (s.carById(id)!.lap < atLap) s.step(DT);
          s.command({ type: 'plan', carId: id, plan });
        }
        while (s.phase !== 'finished') s.step(DT);
        return s.carById(id)!.stops.map((p) => `${p.lap}${p.compound}`);
      });

    it('takes the stops in lap order, as the same plan listed in order', () => {
      assert.deepEqual(stopsMade(reversed), ['6H', '14M']);
      assert.deepEqual(stopsMade(reversed), stopsMade(inOrder));
    });

    it('does the same for a plan sent in the race', () => {
      assert.deepEqual(stopsMade(reversed, 2), ['6H', '14M']);
    });

    it('counts a stop made early for the next stop’s tyre as that stop, leaving the others', () => {
      const s = makeSim({ seed: 5, laps: 20, playerTeamId: playerTeam.id, strategies: { [id]: { startCompound: 'M', stops: [{ lap: 14, compound: 'H' }, { lap: 6, compound: 'S' }] } } });
      s.start();
      s.command({ type: 'pit', carId: id, compound: 'S' });
      const car = s.carById(id)!;
      while (car.stops.length === 0 && s.phase !== 'finished') s.step(DT);
      while (car.status === 'pitLane') s.step(DT);
      assert.equal(car.stops[0].compound, 'S');
      assert.deepEqual(car.plan.stops, [{ lap: 14, compound: 'H' }]);
    });
  });

  it('penalises finishing a dry race on a single compound', () => {
    const teams = defaultTeams();
    const playerTeam = teams[0];
    const one: Record<string, { startCompound: 'M'; stops: [] }> = {};
    one[carId(playerTeam, 0)] = { startCompound: 'M', stops: [] };
    one[carId(playerTeam, 1)] = { startCompound: 'M', stops: [] };
    const sim = withTuning({ incidentsPerRace: 0, failureAtZeroReliability: 0 }, () =>
      run(makeSim({ seed: 9, laps: 12, playerTeamId: playerTeam.id, strategies: one })),
    );
    for (const id of Object.keys(one)) {
      const car = sim.carById(id)!;
      assert.equal(car.status, 'finished');
      assert.ok(car.penaltySeconds > 0);
    }
  });

  it('reports gaps that grow down the order', () => {
    const sim = makeSim({ seed: 13, laps: 30 });
    sim.start();
    while (sim.time < 20 * sim.track.refLap && sim.phase !== 'finished') sim.step(DT);
    const order = sim.standings().filter((c) => c.status === 'running');
    const gaps = order.slice(1, 6).map((c) => sim.gapToLeader(c).seconds);
    assert.ok(gaps.every((g) => g === null || g >= 0));
    const finite = gaps.filter((g): g is number => g !== null);
    for (let i = 1; i < finite.length; i++) assert.ok(finite[i] >= finite[i - 1] - 0.5);
  });

  it('keeps the mechanical failure risk per second the same in short and long races', () => {
    const short = makeSim({ laps: 20 });
    const long = makeSim({ laps: referenceRaceLaps(TRACKS[0]) });
    for (const car of short.cars) {
      assert.equal(car.failureRate, long.carById(car.id)!.failureRate);
    }
  });

  it('scales race incidents with the square root of race distance', () => {
    const full = referenceRaceLaps(TRACKS[0]);
    const lap = TRACKS[0].refLapS!;
    const expected = (laps: number) => incidentRatePerSecond(laps, full, lap) * laps * lap;
    assert.ok(Math.abs(expected(full) - TUNING.incidentsPerRace) < 1e-9);
    assert.ok(Math.abs(expected(full / 4) - TUNING.incidentsPerRace / 2) < 1e-9);
  });

  it('reports finished cars by the difference in finishing time', () => {
    const sim = run(makeSim({ seed: 5 }));
    const order = sim.standings().filter((c) => c.finishTime !== null);
    for (let i = 1; i < order.length; i++) {
      if (order[i].lap !== order[i - 1].lap) continue;
      const expected = order[i].finishTime! + order[i].penaltySeconds - (order[i - 1].finishTime! + order[i - 1].penaltySeconds);
      assert.equal(sim.gapToAhead(order[i]), expected);
    }
    const last = order[order.length - 1];
    if (last.lap === order[0].lap) {
      assert.equal(sim.gapToLeader(last).seconds, last.finishTime! + last.penaltySeconds - order[0].finishTime! - order[0].penaltySeconds);
    }
  });

  it('lets a safety car period bunch the field and then restart', () => {
    // Find a seed that produces a safety car, then check the field closes up.
    let found = false;
    for (let seed = 1; seed <= 12 && !found; seed++) {
      const sim = makeSim({ seed, laps: 30 });
      sim.start();
      let minSpread = Infinity;
      while (sim.phase !== 'finished') {
        sim.step(DT);
        if (sim.sc.active) {
          const order = sim.standings().filter((c) => c.status === 'running');
          if (order.length > 6) {
            minSpread = Math.min(minSpread, (order[0].dist - order[5].dist) / sim.track.length);
          }
        }
      }
      if (sim.scCount > 0) {
        found = true;
        assert.ok(sim.events.some((e) => e.kind === 'green'), 'safety car should end');
        assert.ok(minSpread < 0.3, `top six should bunch up, spread ${minSpread} laps`);
      }
    }
    assert.ok(found, 'expected at least one safety car across 12 seeds');
  });

  it('hands control back and forth with auto mode without breaking', () => {
    const teams = defaultTeams();
    const t = teams[2];
    const sim = makeSim({ seed: 14, laps: 12, playerTeamId: t.id });
    sim.start();
    sim.command({ type: 'auto', carId: carId(t, 0), enabled: true });
    sim.command({ type: 'pace', carId: carId(t, 1), mode: 'push' });
    while (sim.phase !== 'finished') sim.step(DT);
    assert.equal(sim.phase, 'finished');
  });
});

describe('scoring', () => {
  it('awards the standard points table plus a fastest-lap point in the top ten', () => {
    const sim = run(makeSim({ seed: 7, laps: 15 }));
    const rows = scoreRace(sim.results(), sim.fastestLap?.carId ?? null);
    const finishers = rows.filter((r) => r.finished);
    finishers.slice(0, 10).forEach((r, i) => {
      const bonus = r.carId === sim.fastestLap?.carId ? 1 : 0;
      assert.equal(r.points, POINTS_TABLE[i] + bonus);
    });
    for (const r of rows.filter((x) => !x.finished)) assert.equal(r.points, 0);
  });
});

describe('AI pace choice', () => {
  const calm = { safetyCar: false, lapsRemaining: 30, wear: 0.3, lapsToNextStop: 10, gapAhead: 5, gapBehind: 2 };

  it('runs standard pace with nothing going on', () => {
    assert.equal(aiPaceMode(calm), 'standard');
  });

  it('pushes when close behind another car on healthy tyres', () => {
    assert.equal(aiPaceMode({ ...calm, gapAhead: 0.8 }), 'push');
  });

  it('saves tyres when nobody is close ahead and the car behind is far back', () => {
    assert.equal(aiPaceMode({ ...calm, gapAhead: null, gapBehind: TUNING.cruiseGap + 1 }), 'conserve');
    assert.equal(aiPaceMode({ ...calm, gapAhead: 5, gapBehind: TUNING.cruiseGap + 1 }), 'conserve');
    assert.equal(aiPaceMode({ ...calm, gapAhead: null, gapBehind: TUNING.cruiseGap - 1 }), 'standard');
  });

  it('pushes on the last laps when there is a place to win or defend', () => {
    assert.equal(aiPaceMode({ ...calm, lapsRemaining: 2, gapAhead: null, gapBehind: 3 }), 'push');
    assert.equal(aiPaceMode({ ...calm, lapsRemaining: 2, gapAhead: 4, gapBehind: 30 }), 'push');
  });

  it('cruises to the flag with a safe lead and nobody to catch', () => {
    assert.equal(aiPaceMode({ ...calm, lapsRemaining: 2, gapAhead: null, gapBehind: TUNING.cruiseGap + 1 }), 'conserve');
  });

  it('conserves under the safety car', () => {
    assert.equal(aiPaceMode({ ...calm, safetyCar: true, gapAhead: 0.5 }), 'conserve');
  });
});

describe('weather in the race', () => {
  /** Dry for the first `dryS` seconds, then steady rain of the given strength. */
  function rainFrom(dryS: number, strength: number, untilS = 99_999): WeatherTimeline {
    const rain = Array.from({ length: 400 }, (_, i) => (i * 30 >= dryS && i * 30 < untilS ? strength : 0));
    return { stepS: 30, durationS: 400 * 30, rain };
  }

  function withWeather(weather: WeatherTimeline, laps = 20, seed = 1): RaceSim {
    const track = TRACKS[0];
    const teams = defaultTeams();
    return new RaceSim({ track, teams, grid: runQualifying(track, teams, seed).grid, laps, seed, playerTeamId: null, weather });
  }

  it('runs a race whose timeline never rains exactly as a race with no weather at all', () => {
    const plain = run(makeSim({ seed: 4 }));
    const dry = run(withWeather(rainFrom(0, 0), 20, 4));
    assert.deepEqual(
      dry.results().map((r) => [r.carId, r.timeS]),
      plain.results().map((r) => [r.carId, r.timeS]),
    );
  });

  it('wets the track in the rain, slows the laps, and dries the racing line first', () => {
    const sim = withWeather(rainFrom(400, 0.7, 1300), 30);
    sim.start();
    let peak = 0;
    while (sim.time < 1300) {
      sim.step(DT);
      peak = Math.max(peak, sim.wetness);
    }
    assert.ok(peak > 0.6, `peak wetness ${peak}`);
    while (sim.time < 1700) sim.step(DT);
    assert.ok(sim.wetness < sim.offlineWetness, `line ${sim.wetness} against offline ${sim.offlineWetness}`);
    const leader = sim.standings()[0];
    const dryLap = leader.laps[2].time;
    const wetLaps = leader.laps.filter((l) => !l.pit && l.lap > 8 && l.lap < 13).map((l) => l.time);
    assert.ok(Math.min(...wetLaps) > dryLap + 3, `wet ${Math.min(...wetLaps)} against dry ${dryLap}`);
  });

  it('sends rival cars onto wet-weather tyres within a few laps of heavy rain, on different laps', () => {
    const sim = withWeather(rainFrom(500, 0.8), 25);
    sim.start();
    const switchLap = new Map<string, number>();
    let wetLap: number | null = null;
    while (sim.phase !== 'finished') {
      sim.step(DT);
      const leaderLap = sim.standings()[0].lap;
      if (wetLap === null && sim.wetness > 0.2) wetLap = leaderLap;
      for (const car of sim.cars) {
        if (!switchLap.has(car.id) && (car.tyre.compound === 'I' || car.tyre.compound === 'W')) switchLap.set(car.id, car.lap);
      }
    }
    assert.ok(wetLap !== null);
    const running = sim.cars.filter((c) => c.status !== 'out');
    assert.ok(switchLap.size >= running.length * 0.9, `${switchLap.size} of ${running.length} switched`);
    for (const [id, lap] of switchLap) assert.ok(lap <= wetLap + 4, `${id} switched on lap ${lap}, the line was wet on lap ${wetLap}`);
    assert.ok(new Set(switchLap.values()).size >= 2, 'everyone pitted on the same lap');
  });

  it('starts wet when it is already raining, with rivals on wet-weather tyres', () => {
    const sim = withWeather(rainFrom(0, 0.5), 10);
    assert.ok(sim.wetness > 0.5, `starting wetness ${sim.wetness}`);
    const onWetTyres = sim.cars.filter((c) => c.tyre.compound === 'I' || c.tyre.compound === 'W').length;
    assert.equal(onWetTyres, sim.cars.length);
  });

  it('waives the two-compound rule for a car that has run intermediates', () => {
    const teams = defaultTeams();
    const id = `${teams[3].id}:0`;
    const track = TRACKS[0];
    const sim = new RaceSim({
      track,
      teams,
      grid: runQualifying(track, teams, 1).grid,
      laps: 7,
      seed: 1,
      playerTeamId: teams[3].id,
      strategies: { [id]: { startCompound: 'I', stops: [] } },
    });
    run(sim);
    const car = sim.carById(id)!;
    assert.deepEqual(car.usedCompounds, ['I'], 'the car must run intermediates only for this to test the waiver');
    assert.equal(car.penaltySeconds, 0);
  });
});

describe('lap records', () => {
  it('record tyre wear at the line, which only falls across a pit stop', () => {
    const sim = run(makeSim({ seed: 3, laps: 30 }));
    let falls = 0;
    for (const car of sim.cars) {
      car.laps.forEach((lap, i) => {
        // A tyre can run past 1, the end of its life; the race bounds it below 1.5.
        assert.ok(lap.wear >= 0 && lap.wear < 1.5, `${car.id} lap ${lap.lap} wear ${lap.wear}`);
        const prev = car.laps[i - 1];
        if (prev && lap.wear < prev.wear) {
          falls++;
          assert.ok(lap.pit || prev.pit, `${car.id} lap ${lap.lap}: wear fell with no stop`);
        }
      });
    }
    assert.ok(falls > 0, 'someone changed tyres in 30 laps');
  });

  it('mark the laps run behind the safety car, which never count as clean', () => {
    // Search a few seeds for a race with a safety car, so the test does not rest on one seed's luck.
    const sim = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => run(makeSim({ seed, laps: 30 }))).find((s) => s.scCount > 0);
    assert.ok(sim, 'a safety car in one of eight 30-lap races');
    const laps = sim.cars.flatMap((c) => c.laps);
    assert.ok(laps.some((l) => l.safetyCar));
    assert.ok(laps.filter((l) => l.safetyCar).every((l) => !l.clean));
  });
});

