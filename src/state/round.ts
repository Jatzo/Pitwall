/**
 * A round: one entry on a season's calendar, qualifying plus its race. This module sets the career's current
 * round up and settles its finished race back into the career, the same way for the game and the balance
 * script. Running the race is left to the caller.
 */

import { trackById } from '../data/tracks.ts';
import { runQualifying } from '../engine/qualifying.ts';
import type { QualifyingResult } from '../engine/qualifying.ts';
import { RaceSim, raceLaps, raceWeather } from '../engine/race.ts';
import type { RaceConfig } from '../engine/race.ts';
import { scoreRace } from '../engine/scoring.ts';
import type { ScoredRow } from '../engine/scoring.ts';
import { Track } from '../engine/track.ts';
import type { TrackDef } from '../engine/track.ts';
import { bestClass } from '../engine/tyres.ts';
import type { StrategyPlan, TeamDef } from '../engine/types.ts';
import { RAIN_THRESHOLD, rainAt } from '../engine/weather.ts';
import type { WeatherTimeline } from '../engine/weather.ts';
import { deliverProjects } from './development.ts';
import { effectiveTeams } from './effectiveTeams.ts';
import { settleRace } from './finance.ts';
import { RACE_KEY, clearRace } from './raceSave.ts';
import { REPLAYS_KEY, replayRecord, saveReplay } from './replays.ts';
import type { ReplayRecord } from './replays.ts';
import { currentRound, raceSeed, recordRace } from './season.ts';
import type { Career } from './season.ts';
import { saveCareer } from './storage.ts';
import { browserStorage } from './store.ts';
import type { KeyValue } from './store.ts';

/** The career's current round at a chosen race length. */
export interface RoundSetup {
  round: number;
  track: TrackDef;
  geom: Track;
  seed: number;
  laps: number;
  weather: WeatherTimeline;
  /** The strategist's plan for each of the player's cars. */
  plans: Record<string, StrategyPlan>;
}

/** The player's choices for a round's race: its length as a share of full distance, the grid and the plans. */
export interface RaceChoice {
  pct: number;
  grid: string[];
  plans: Record<string, StrategyPlan>;
}

/** A round whose race has finished, taken into the career but not yet written. */
export interface SettledRound {
  career: Career;
  rows: ScoredRow[];
  replay: ReplayRecord;
}

const geometry = new Map<string, Track>();

/** Track geometry is fixed for a circuit, so each is built once. */
function trackGeometry(def: TrackDef): Track {
  let geom = geometry.get(def.id);
  if (!geom) {
    geom = new Track(def);
    geometry.set(def.id, geom);
  }
  return geom;
}

/** The plan the strategist suggests for each of the team's cars: wet tyres and no stops if it rains at the start. */
function suggestedPlans(trackDef: TrackDef, team: TeamDef, laps: number, weather: WeatherTimeline): Record<string, StrategyPlan> {
  const startRain = rainAt(weather, 0);
  const plan = (i: 0 | 1): StrategyPlan =>
    startRain > RAIN_THRESHOLD
      ? { startCompound: bestClass(Math.min(1, startRain * 1.2)) === 'wet' ? 'W' : 'I', stops: [] }
      : RaceSim.suggestPlan(trackDef, team, team.drivers[i], laps, null);
  return { [`${team.id}:0`]: plan(0), [`${team.id}:1`]: plan(1) };
}

function conditions(career: Career, pct: number) {
  const round = currentRound(career);
  const track = trackById(career.calendar[round]);
  const geom = trackGeometry(track);
  const seed = raceSeed(career, round);
  const laps = raceLaps(track, pct);
  return { round, track, geom, seed, laps, weather: raceWeather(geom, laps, seed) };
}

/** The current round at `pct` of full distance, for `racing`, the grid as it races. */
export function roundSetup(career: Career, racing: readonly TeamDef[], pct: number): RoundSetup {
  const base = conditions(career, pct);
  const team = racing.find((t) => t.id === career.playerTeamId) ?? racing[0];
  return { ...base, plans: suggestedPlans(base.track, team, base.laps, base.weather) };
}

/** Qualifying for the current round, for `racing`, the grid as it races. */
export function qualifyRound(career: Career, racing: readonly TeamDef[]): QualifyingResult {
  const round = currentRound(career);
  return runQualifying(trackById(career.calendar[round]), racing, raceSeed(career, round), { playerTeamId: career.playerTeamId, difficulty: career.difficulty });
}

/** The current round's race with the player's choices, raced by the editor's teams with the career laid over them. */
export function roundRace(career: Career, editorTeams: readonly TeamDef[], choice: RaceChoice): RaceConfig {
  const { track, seed, laps, weather } = conditions(career, choice.pct);
  return {
    track,
    teams: effectiveTeams(editorTeams, career),
    grid: choice.grid,
    laps,
    seed,
    playerTeamId: career.playerTeamId,
    strategies: choice.plans,
    weather,
    difficulty: career.difficulty,
  };
}

/** The current round's race as the hub sets it up when the player changes nothing: qualifying run, the strategist's plans. */
export function defaultRoundRace(career: Career, editorTeams: readonly TeamDef[], pct: number): RaceConfig {
  const racing = effectiveTeams(editorTeams, career);
  return roundRace(career, editorTeams, { pct, grid: qualifyRound(career, racing).grid, plans: roundSetup(career, racing, pct).plans });
}

/** Settles the current round: its finished race is scored and taken into the career. Writes nothing. */
export function settleRound(career: Career, config: RaceConfig, sim: RaceSim): SettledRound {
  const round = currentRound(career);
  const rows = scoreRace(sim.results(), sim.fastestLap?.carId ?? null);
  const next = deliverProjects(settleRace(recordRace(career, sim.totalLaps, rows, config.teams)).career).career;
  return { career: next, rows, replay: replayRecord(config, sim, round) };
}

/**
 * Writes a settled round: the career first, then the race save is cleared, then the replay. When storage is
 * full, the race save (spent once the career is written) is dropped first to make room, then the replays. A
 * career that could not be kept keeps no replay either, so no replay is offered for a round the save has not run.
 */
export function keepRound(settled: SettledRound, kv: KeyValue | null = browserStorage()): { careerKept: boolean; replayKept: boolean } {
  const careerKept = saveCareer(settled.career, kv, [RACE_KEY, REPLAYS_KEY]);
  // Cleared only once the career holds the result. A career write that failed has already dropped it for room.
  if (careerKept) clearRace(kv);
  return { careerKept, replayKept: careerKept && saveReplay(settled.career, settled.replay, kv) };
}
