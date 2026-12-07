import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultTeams } from '../data/teams.ts';
import { TRACKS } from '../data/tracks.ts';
import { analysePlan, rejoinEstimate, setStopLap, tyreWearRate } from './insights.ts';
import { runQualifying } from './qualifying.ts';
import { RaceSim } from './race.ts';
import { TUNING } from './tuning.ts';
import type { StrategyPlan } from './types.ts';

/** A race run to mid-distance with no incidents, so the order is settled. */
function midRace(): RaceSim {
  const track = TRACKS[0];
  const teams = defaultTeams();
  const target = TUNING as unknown as Record<string, number>;
  const saved = [target.incidentsPerRace, target.failureAtZeroReliability];
  target.incidentsPerRace = 0;
  target.failureAtZeroReliability = 0;
  try {
    const sim = new RaceSim({ track, teams, grid: runQualifying(track, teams, 4).grid, laps: 30, seed: 4, playerTeamId: null });
    sim.start();
    while (sim.standings()[0].lap < 4) sim.step(0.1);
    return sim;
  } finally {
    [target.incidentsPerRace, target.failureAtZeroReliability] = saved;
  }
}

describe('rejoin estimate', () => {
  it('keeps the current place when a stop costs nothing', () => {
    const sim = midRace();
    const car = sim.standings()[4];
    assert.equal(rejoinEstimate(sim, car, 0), 5);
  });

  it('drops one place for each car behind that is closer than the time lost', () => {
    const sim = midRace();
    const order = sim.standings();
    const car = order[4];
    const behind = sim.timeBetween(order[5], car)!;
    const twoBehind = sim.timeBetween(order[6], car)!;
    assert.equal(rejoinEstimate(sim, car, behind + 0.001), 6);
    assert.equal(rejoinEstimate(sim, car, twoBehind + 0.001), 7);
  });

  it('never projects a car below the last running car', () => {
    const sim = midRace();
    const car = sim.standings()[0];
    const running = sim.cars.filter((c) => c.status === 'running').length;
    assert.equal(rejoinEstimate(sim, car, 1e6), running);
  });
});

describe('tyre wear readout', () => {
  it('counts the wet as the race does: inters wear out fast on a drying track, slicks last longer on a damp one', () => {
    const sim = midRace();
    const car = sim.cars[0];
    car.tyre.compound = 'I';
    sim.wetness = 0;
    const dryInters = tyreWearRate(sim, car);
    sim.wetness = 0.6;
    assert.ok(Math.abs(dryInters / tyreWearRate(sim, car) - 4) < 1e-9, 'inters wear four times as fast on a dry line');
    car.tyre.compound = 'M';
    const dampSlicks = tyreWearRate(sim, car);
    sim.wetness = 0;
    assert.ok(Math.abs(dampSlicks / tyreWearRate(sim, car) - 0.7) < 1e-9);
  });
});

describe('moving a planned stop', () => {
  const plan: StrategyPlan = { startCompound: 'M', stops: [{ lap: 10, compound: 'H' }, { lap: 20, compound: 'S' }] };

  it('leaves the stops in the order they are listed when one is moved past another', () => {
    assert.deepEqual(setStopLap(plan, 0, 25, 1, 29).stops, [
      { lap: 25, compound: 'H' },
      { lap: 20, compound: 'S' },
    ]);
  });

  it('holds a stop to the laps that can still be planned, on a whole lap', () => {
    assert.equal(setStopLap(plan, 1, 99, 1, 29).stops[1].lap, 29);
    assert.deepEqual(setStopLap(plan, 1, 0, 5, 29).stops[1], { lap: 5, compound: 'S' });
    assert.equal(setStopLap(plan, 0, 12.6, 1, 29).stops[0].lap, 13);
  });

  it('leaves the plan alone when no lap is left to stop on, or the lap is not a number', () => {
    assert.equal(setStopLap(plan, 0, 27, 29, 28), plan);
    assert.equal(setStopLap(plan, 0, Number.NaN, 1, 29), plan);
  });
});

describe('plan warnings', () => {
  it('name a stint by the lap it starts on, so they point at the right stop whatever order the stops are listed in', () => {
    const rates = { S: 0.1, M: 0.066, H: 0.03, I: 0.05, W: 0.05 };
    const plan: StrategyPlan = { startCompound: 'S', stops: [{ lap: 19, compound: 'H' }, { lap: 4, compound: 'M' }] };
    assert.deepEqual(analysePlan(plan, 20, rates).warnings, [
      'The medium stint from lap 5 is too long: the tyres will be gone around 99% wear.',
      'The stint from lap 20 is only 1 lap long.',
    ]);
  });
});
