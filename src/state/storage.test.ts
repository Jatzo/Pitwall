import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultTeams } from '../data/teams.ts';
import { fakeStorage } from './fixtures/fakeStorage.ts';
import { RACE_KEY } from './raceSave.ts';
import { REPLAYS_KEY } from './replays.ts';
import { newCareer } from './season.ts';
import { isSaveKey, saveCareer } from './storage.ts';

describe('the saved season', () => {
  it('reports whether the browser kept it', () => {
    const career = newCareer('cobalt', defaultTeams(), 5);
    assert.equal(saveCareer(career, fakeStorage()), true);
    assert.equal(saveCareer(career, fakeStorage(10)), false);
    assert.equal(saveCareer(career, null), false);
  });

  it('counts a change to the season, the teams, or storage being cleared, as a change to the save', () => {
    assert.equal(isSaveKey('pitwall.career.v2'), true);
    assert.equal(isSaveKey('pitwall.career.v1'), true);
    assert.equal(isSaveKey('pitwall.teams.v1'), true);
    assert.equal(isSaveKey(null), true);
    assert.equal(isSaveKey(RACE_KEY), false);
    assert.equal(isSaveKey(REPLAYS_KEY), false);
    assert.equal(isSaveKey('pitwall.camera3d'), false);
  });
});
