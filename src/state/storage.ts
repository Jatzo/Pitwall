/**
 * Browser persistence. Team customisation (names, colours, logos, driver
 * names) is stored separately from the season so you can restyle the grid at
 * any time without losing your progress.
 */

import { defaultTeams } from '../data/teams.ts';
import type { LogoSpec, TeamDef } from '../engine/types.ts';
import { parseSave } from './migrate.ts';
import type { SaveResult } from './migrate.ts';
import type { Career } from './season.ts';
import { RACE_KEY, clearRace } from './raceSave.ts';
import { REPLAYS_KEY, clearReplays } from './replays.ts';
import { browserStorage, readJson, readText, remove, saveWithRoom, writeText } from './store.ts';
import type { KeyValue } from './store.ts';

const TEAMS_KEY = 'pitwall.teams.v1';
const CAREER_KEY = 'pitwall.career.v2';
/** Where milestones 1 to 4 kept the season. Read once to move it up; left in place as a backup. */
const OLD_CAREER_KEY = 'pitwall.career.v1';

interface DriverCustomisation {
  name: string;
  code: string;
  number: number;
}

export interface TeamCustomisation {
  name: string;
  shortName: string;
  colors: { primary: string; secondary: string };
  logo: LogoSpec;
  drivers: [DriverCustomisation, DriverCustomisation];
}

export type CustomisationMap = Record<string, TeamCustomisation>;

/** Apply saved customisation on top of a base roster. Unknown ids are ignored. */
export function applyCustomisation(base: TeamDef[], map: CustomisationMap | null): TeamDef[] {
  if (!map) return base;
  return base.map((team) => {
    const c = map[team.id];
    if (!c || !c.drivers || c.drivers.length !== 2) return team;
    return {
      ...team,
      name: c.name || team.name,
      shortName: c.shortName || team.shortName,
      colors: { primary: c.colors?.primary ?? team.colors.primary, secondary: c.colors?.secondary ?? team.colors.secondary },
      logo: c.logo ?? team.logo,
      drivers: [
        { ...team.drivers[0], ...c.drivers[0] },
        { ...team.drivers[1], ...c.drivers[1] },
      ],
    };
  });
}

export function toCustomisation(teams: TeamDef[]): CustomisationMap {
  const map: CustomisationMap = {};
  for (const t of teams) {
    map[t.id] = {
      name: t.name,
      shortName: t.shortName,
      colors: t.colors,
      logo: t.logo,
      drivers: [
        { name: t.drivers[0].name, code: t.drivers[0].code, number: t.drivers[0].number },
        { name: t.drivers[1].name, code: t.drivers[1].code, number: t.drivers[1].number },
      ],
    };
  }
  return map;
}

export function loadTeams(): TeamDef[] {
  return applyCustomisation(defaultTeams(), readJson<CustomisationMap>(TEAMS_KEY));
}

export function saveTeams(teams: TeamDef[]): boolean {
  return writeText(TEAMS_KEY, JSON.stringify(toCustomisation(teams)));
}

export function resetTeams(): TeamDef[] {
  remove(TEAMS_KEY);
  return defaultTeams();
}

/** The saved career, or why it cannot be read, so the game can ask before replacing it. */
export function loadCareer(teams: readonly TeamDef[]): SaveResult {
  return parseSave(readText(CAREER_KEY), readText(OLD_CAREER_KEY), teams);
}

/**
 * Saves the career; when storage is full, the `spare` keys are cleared one at a time to make room, by default
 * this season's replays and then the race in progress. False if the browser still did not keep it.
 */
export function saveCareer(career: Career, kv: KeyValue | null = browserStorage(), spare: readonly string[] = [REPLAYS_KEY, RACE_KEY]): boolean {
  return saveWithRoom(kv, CAREER_KEY, JSON.stringify(career), spare);
}

/**
 * Whether a change to this storage key, made in another tab, changes the season or the teams. A null key means
 * the other tab cleared storage.
 */
export function isSaveKey(key: string | null): boolean {
  return key === null || key === CAREER_KEY || key === OLD_CAREER_KEY || key === TEAMS_KEY;
}

export function clearCareer(): void {
  remove(CAREER_KEY);
  remove(OLD_CAREER_KEY);
  clearReplays();
  clearRace();
}
