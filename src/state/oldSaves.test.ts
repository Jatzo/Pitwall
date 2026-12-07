import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { defaultTeams } from '../data/teams.ts';
import { resumeRace } from './raceSave.ts';
import type { RaceSave } from './raceSave.ts';
import { checkReplay, replayConfig } from './replays.ts';
import type { ReplayRecord } from './replays.ts';

/** A replay and a race in progress, written by the game on 7 December 2026. Players have saves like these. */
const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as T;

describe('saves written by an earlier build', () => {
  it('play a stored replay back to the same finish', () => {
    const record = fixture<ReplayRecord>('replay-v1.json');
    assert.equal(checkReplay(replayConfig(record, defaultTeams()), record), true);
  });

  it('pick a stored race in progress up where it was left', () => {
    const save = fixture<RaceSave>('race-save-v1.json');
    const resumed = resumeRace(save, defaultTeams());
    assert.ok(resumed, 'the race resumes');
    assert.equal(resumed.sim.phase, 'racing');
  });
});
