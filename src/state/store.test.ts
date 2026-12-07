import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fakeStorage } from './fixtures/fakeStorage.ts';
import { loadFlag, readJson, saveFlag, writeText } from './store.ts';

const KEY = 'pitwall.choice';

describe('browser storage', () => {
  it('keeps an off-by-default choice off until it is turned on, then remembers it', () => {
    const kv = fakeStorage();
    assert.equal(loadFlag(KEY, false, kv), false);
    saveFlag(KEY, true, kv);
    assert.equal(loadFlag(KEY, false, kv), true);
    saveFlag(KEY, false, kv);
    assert.equal(loadFlag(KEY, false, kv), false);
  });

  it('keeps an on-by-default choice on until it is turned off', () => {
    const kv = fakeStorage();
    assert.equal(loadFlag(KEY, true, kv), true);
    saveFlag(KEY, false, kv);
    assert.equal(loadFlag(KEY, true, kv), false);
  });

  it('reads every choice as its default when there is no storage', () => {
    assert.equal(loadFlag(KEY, false, null), false);
    assert.equal(loadFlag(KEY, true, null), true);
  });

  it('reports a write that storage refuses, and reads damaged JSON as nothing', () => {
    assert.equal(writeText(KEY, 'x', null), false);
    assert.equal(writeText(KEY, 'x'.repeat(20), fakeStorage(10)), false);
    const kv = fakeStorage();
    kv.setItem(KEY, '{not json');
    assert.equal(readJson(KEY, kv), null);
  });
});
