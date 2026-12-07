/**
 * The race in progress, so a reload or a trip to the menu does not lose it. A race is fixed by its config
 * and seed, and the player changes it only through logged orders, so the save is the race log and how
 * many steps have run. Resuming runs the race headless to that step and checks it came out the same.
 */

import type { RaceConfig, RaceSim } from '../engine/race.ts';
import { fastForward } from '../engine/replay.ts';
import { hashString } from '../engine/rng.ts';
import type { TeamDef } from '../engine/types.ts';
import { raceLog, replayConfig } from './replays.ts';
import type { RaceLog } from './replays.ts';
import type { Career } from './season.ts';
import { browserStorage, readJson, remove, writeText } from './store.ts';
import type { KeyValue } from './store.ts';

export const RACE_KEY = 'pitwall.race.v1';

export interface RaceSave {
  version: 1;
  careerSeed: number;
  season: number;
  record: RaceLog;
  /** Fixed steps run since the lights; 0 while still on the grid. */
  steps: number;
  /** Fingerprint of the race at the save, to catch a game update that plays it out differently. */
  check: number;
}

/** A number that changes if the race has moved: the clock, the leader's place on track and every car's laps, status and stops. */
export function raceCheck(sim: RaceSim): number {
  // Before the first step the race resumes on the grid, so a race just started and one not yet started match.
  const lead = sim.time > 0 ? sim.standings()[0] : undefined;
  const cars = sim.cars.map((c) => `${c.id}:${c.lap}:${c.status}:${c.stops.length}`).join('|');
  return hashString(`${sim.time.toFixed(3)}/${Math.round(lead?.dist ?? 0)}/${cars}`);
}

/** The round this career is on, as the race will be scored. */
const roundOf = (career: Career) => career.results.length;

/**
 * Saves the race; false if it could not be kept. Never makes room by clearing anything else. A race at the
 * flag is kept too, until its result is taken into the career, so a page closed on the finish comes back to it.
 */
export function saveRace(career: Career, config: RaceConfig, sim: RaceSim, steps: number, kv: KeyValue | null = browserStorage()): boolean {
  const save: RaceSave = {
    version: 1,
    careerSeed: career.seed,
    season: career.season,
    record: raceLog(config, sim, roundOf(career)),
    steps,
    check: raceCheck(sim),
  };
  return writeText(RACE_KEY, JSON.stringify(save), kv);
}

/** The saved race for this career's current round, or null. */
export function loadRace(career: Career, kv: KeyValue | null = browserStorage()): RaceSave | null {
  const save = readJson<RaceSave>(RACE_KEY, kv);
  if (!save || save.version !== 1 || !save.record || !Array.isArray(save.record.commands) || !Number.isInteger(save.steps)) return null;
  return save.careerSeed === career.seed && save.season === career.season && save.record.round === roundOf(career) ? save : null;
}

export function clearRace(kv: KeyValue | null = browserStorage()): void {
  remove(RACE_KEY, kv);
}

/** The race rebuilt to where it was left, or null if this version of the game no longer plays it out the same. */
export function resumeRace(save: RaceSave, editorTeams: readonly TeamDef[]): { config: RaceConfig; sim: RaceSim } | null {
  try {
    const config = replayConfig(save.record, editorTeams);
    const sim = fastForward(config, save.record.commands, save.steps);
    return raceCheck(sim) === save.check ? { config, sim } : null;
  } catch {
    return null;
  }
}
