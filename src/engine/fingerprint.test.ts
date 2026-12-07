import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { defaultTeams } from '../data/teams.ts';
import { TRACKS } from '../data/tracks.ts';
import { runQualifying } from './qualifying.ts';
import { referenceRaceLaps } from './race.ts';
import type { RaceConfig } from './race.ts';
import { replayRace } from './replay.ts';
import type { CommandLog } from './replay.ts';
import { hashString } from './rng.ts';
import type { Difficulty } from './types.ts';
import { generateWeather } from './weather.ts';
import type { WeatherTimeline } from './weather.ts';

/**
 * Pins how races and weather come out, so code that is meant to change nothing can be checked against it.
 * A change to either hash means race outcomes changed: saved replays and races in progress would no longer
 * match, so it must be deliberate.
 */

const wet = JSON.parse(readFileSync(new URL('./fixtures/weather-wet.json', import.meta.url), 'utf8')) as { startWet: WeatherTimeline; midWet: WeatherTimeline };
const LEVELS: Difficulty[] = ['easy', 'medium', 'hard'];

/** The player's orders, at race times in seconds. */
const ORDERS: CommandLog = [
  { t: 0, cmd: { type: 'engine', carId: 'cobalt:1', mode: 'lean' } },
  { t: 5, cmd: { type: 'pace', carId: 'cobalt:0', mode: 'push' } },
  { t: 90, cmd: { type: 'plan', carId: 'cobalt:0', plan: { startCompound: 'M', stops: [{ lap: 5, compound: 'H' }] } } },
  { t: 240, cmd: { type: 'pit', carId: 'cobalt:1', compound: 'S' } },
  { t: 330, cmd: { type: 'engine', carId: 'cobalt:0', mode: 'rich' } },
  { t: 420, cmd: { type: 'auto', carId: 'cobalt:1', enabled: true } },
];

function outcome(cfg: RaceConfig): string {
  const sim = replayRace(cfg, ORDERS);
  const cars = sim.cars.map((c) => [c.id, c.laps, c.status, c.stops.map((s) => `${s.lap}${s.compound}`).join('.')].join(':'));
  return JSON.stringify({ time: sim.time, results: sim.results(), cars });
}

describe('fingerprint', () => {
  it('runs every circuit, level and kind of weather to the same results as before', () => {
    const teams = defaultTeams();
    const parts: string[] = [];
    TRACKS.forEach((track, t) => {
      for (let s = 0; s < 3; s++) {
        const seed = 101 + t * 3 + s;
        const weather = s === 1 ? wet.midWet : s === 2 && t % 2 === 0 ? wet.startWet : undefined;
        const laps = t === 0 && s === 0 ? referenceRaceLaps(track) : 8;
        const difficulty = LEVELS[(t + s) % 3];
        const grid = runQualifying(track, teams, seed, { playerTeamId: 'cobalt', difficulty }).grid;
        parts.push(outcome({ track, teams, grid, laps, seed, playerTeamId: 'cobalt', weather, difficulty }));
      }
    });
    assert.equal(hashString(parts.join('\n')), 2538606564);
  });

  it('runs a player plan of two stops in lap order, from the start and sent in the race, the same as before', () => {
    const teams = defaultTeams();
    const parts = TRACKS.slice(0, 3).map((track, t) => {
      const seed = 301 + t;
      const grid = runQualifying(track, teams, seed, { playerTeamId: 'cobalt' }).grid;
      const strategies = { 'cobalt:1': { startCompound: 'S' as const, stops: [{ lap: 5, compound: 'M' as const }, { lap: 11, compound: 'H' as const }] } };
      const orders: CommandLog = [
        { t: 60, cmd: { type: 'plan', carId: 'cobalt:0', plan: { startCompound: 'M', stops: [{ lap: 4, compound: 'H' }, { lap: 10, compound: 'S' }] } } },
      ];
      const sim = replayRace({ track, teams, grid, laps: 16, seed, playerTeamId: 'cobalt', strategies }, orders);
      return sim.cars.map((c) => [c.id, c.status, c.stops.map((s) => `${s.lap}${s.compound}`).join('.')].join(':')).join('|');
    });
    assert.equal(hashString(parts.join('\n')), 3374643339);
  });

  it('draws the same rain over every race length as before', () => {
    const parts: string[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      for (const durationS of [900, 2400, 5400]) {
        const w = generateWeather(seed, 0.6, durationS);
        parts.push(w.rain.slice(0, Math.ceil(durationS / 30) + 1).join(','));
      }
    }
    assert.equal(hashString(parts.join('|')), 1283316494);
  });
});
