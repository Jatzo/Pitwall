import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { defaultTeams } from '../data/teams.ts';
import { RaceSim } from '../engine/race.ts';
import type { RaceConfig } from '../engine/race.ts';
import { STEP_S } from '../engine/replay.ts';
import { hashString } from '../engine/rng.ts';
import { scoreRace } from '../engine/scoring.ts';
import type { StrategyPlan } from '../engine/types.ts';
import { RAIN_THRESHOLD, rainAt } from '../engine/weather.ts';
import { deliverProjects } from './development.ts';
import { effectiveTeams } from './effectiveTeams.ts';
import { settleRace } from './finance.ts';
import { fakeStorage } from './fixtures/fakeStorage.ts';
import { RACE_KEY } from './raceSave.ts';
import { REPLAYS_KEY, checkReplay, replayConfig, replayRounds } from './replays.ts';
import { defaultRoundRace, keepRound, roundRace, roundSetup, settleRound } from './round.ts';
import type { SettledRound } from './round.ts';
import { newCareer, recordRace } from './season.ts';
import type { KeyValue } from './store.ts';

const editor = defaultTeams();

/**
 * What the weekend hub showed for two rounds before its setup moved here, recorded from that code on
 * 7 December 2026: a dry round (career seed 77, Cobalt, Short) and a wet start (career seed 24, Aurora, Sprint).
 */
interface HubRecord {
  careerSeed: number;
  teamId: string;
  pct: number;
  trackId: string;
  seed: number;
  laps: number;
  wetStart: boolean;
  weatherHash: number;
  plans: Record<string, StrategyPlan>;
}
const recorded = JSON.parse(readFileSync(new URL('./fixtures/round-hub.json', import.meta.url), 'utf8')) as HubRecord[];

describe('round setup', () => {
  for (const r of recorded) {
    it(`gives what the hub showed for career seed ${r.careerSeed} (${r.wetStart ? 'wet' : 'dry'} start at ${r.trackId})`, () => {
      const career = newCareer(r.teamId, editor, r.careerSeed);
      const setup = roundSetup(career, effectiveTeams(editor, career), r.pct);
      assert.equal(setup.track.id, r.trackId);
      assert.equal(setup.seed, r.seed);
      assert.equal(setup.laps, r.laps);
      assert.equal(rainAt(setup.weather, 0) > RAIN_THRESHOLD, r.wetStart);
      assert.equal(hashString(JSON.stringify(setup.weather)), r.weatherHash);
      assert.deepEqual(setup.plans, r.plans);
    });
  }

  it('builds the race from the player choices, with the career laid over the teams', () => {
    const career = newCareer('cobalt', editor, 77);
    const racing = effectiveTeams(editor, career);
    const setup = roundSetup(career, racing, 0.5);
    const grid = racing.flatMap((t) => [`${t.id}:1`, `${t.id}:0`]);
    const plans = { 'cobalt:0': { startCompound: 'H' as const, stops: [] } };
    const config = roundRace(career, editor, { pct: 0.5, grid, plans });
    assert.equal(config.laps, setup.laps);
    assert.equal(config.seed, setup.seed);
    assert.deepEqual(config.weather, setup.weather);
    assert.deepEqual(config.grid, grid);
    assert.deepEqual(config.strategies, plans);
    assert.deepEqual(config.teams, racing);
    assert.equal(config.difficulty, career.difficulty);
  });
});

function finished(config: RaceConfig): RaceSim {
  const sim = new RaceSim(config);
  sim.start();
  while (sim.phase !== 'finished') sim.step(STEP_S);
  return sim;
}

const career = newCareer('cobalt', editor, 77);
const config = defaultRoundRace(career, editor, 0.2);
const sim = finished(config);
const settled = settleRound(career, config, sim);

describe('settling a round', () => {
  it('takes the race into the career as the game always has', () => {
    const rows = scoreRace(sim.results(), sim.fastestLap?.carId ?? null);
    assert.deepEqual(settled.rows, rows);
    assert.deepEqual(settled.career, deliverProjects(settleRace(recordRace(career, sim.totalLaps, rows, config.teams)).career).career);
  });

  it('keeps a replay of the round just run that plays back to the same finish', () => {
    assert.equal(settled.replay.round, career.results.length);
    assert.equal(checkReplay(replayConfig(settled.replay, editor), settled.replay), true);
  });
});

/** The replay store as the game writes it, holding `replays`. */
const replayStore = (replays: SettledRound['replay'][]) =>
  JSON.stringify({ version: 1, careerSeed: settled.career.seed, season: settled.career.season, replays });

describe('keeping a round', () => {
  it('writes the career, clears the race save and keeps the replay', () => {
    const kv = fakeStorage();
    kv.setItem(RACE_KEY, '{}');
    assert.deepEqual(keepRound(settled, kv), { careerKept: true, replayKept: true });
    assert.deepEqual(JSON.parse(kv.data.get('pitwall.career.v2') ?? 'null'), settled.career);
    assert.equal(kv.data.has(RACE_KEY), false);
    assert.deepEqual(replayRounds(settled.career, kv), [0]);
  });

  it('when storage is full, drops the spent race save before the season’s replays', () => {
    const earlier = { ...settled.replay, round: 5 };
    const after = replayStore([earlier, settled.replay]);
    // Room for the new career and every replay, but only once the race save is gone.
    const kv = fakeStorage(JSON.stringify(settled.career).length + after.length + 10);
    kv.data.set(REPLAYS_KEY, replayStore([earlier]));
    kv.data.set(RACE_KEY, 'x'.repeat(after.length));
    assert.deepEqual(keepRound(settled, kv), { careerKept: true, replayKept: true });
    assert.equal(kv.data.has(RACE_KEY), false);
    assert.deepEqual(replayRounds(settled.career, kv), [5, 0]);
  });

  it('keeps no replay when the career could not be kept', () => {
    const inner = fakeStorage();
    const refusing: KeyValue = {
      getItem: (k) => inner.getItem(k),
      setItem: (k, v) => {
        if (k === 'pitwall.career.v2') throw new Error('QuotaExceededError');
        inner.setItem(k, v);
      },
      removeItem: (k) => inner.removeItem(k),
    };
    assert.deepEqual(keepRound(settled, refusing), { careerKept: false, replayKept: false });
    assert.equal(inner.data.has('pitwall.career.v2'), false);
    assert.equal(inner.data.has(REPLAYS_KEY), false);
  });
});
