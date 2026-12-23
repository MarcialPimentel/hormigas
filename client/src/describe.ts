// Human-readable descriptions of what chambers do at a given level.
import {
  CHAMBERS,
  type ChamberLevels,
  type ResearchLevels,
  chamberOutputPerHour,
  chamberStorage,
  explainShortfall,
  levelGrowth as growth,
  productionPerHour,
  protectedForLevel,
  shortfalls,
  storageCapacity,
  workforce,
  type Resources,
  type ChamberId,
  type TerrainId,
} from '@hormigas/shared';
import { fmtNum } from './format';
import { RESOURCE_LABEL } from './text';

/**
 * What a chamber provides at `level` (level 0 = nothing), in this colony: with its terrain, the player's research
 * and the workforce it would have with the chamber at that level. Same numbers as the resource bar.
 */
export function chamberEffect(
  id: ChamberId,
  level: number,
  colony: { chambers: ChamberLevels; terrain: TerrainId },
  research: ResearchLevels | undefined,
  worldSpeed = 1,
): string {
  const def = CHAMBERS[id];
  const e = def.effect;
  switch (e.type) {
    case 'produce': {
      const { ratio } = workforce({ ...colony.chambers, [id]: level });
      const made = chamberOutputPerHour(id, level, colony.terrain, research, worldSpeed, ratio)!;
      const short = ratio < 1 ? ` (${Math.round(ratio * 100)}% staffed)` : '';
      return `${fmtNum(made.amount)} ${RESOURCE_LABEL[made.resource]}/h${short} · uses ${fmtNum((def.workforceUse ?? 0) * growth(level))} workforce`;
    }
    case 'workforce':
      return `+${fmtNum((e.base ?? 0) * growth(level))} workforce`;
    case 'storage':
      return `Holds ${fmtNum(chamberStorage(level, research))} ${RESOURCE_LABEL[e.resource!]}`;
    case 'protectedStorage':
      return level > 0 ? `Protects ${fmtNum(protectedForLevel(level))} of each resource` : 'Protects nothing yet';
    case 'buildSpeed':
      return `Chambers build ${1 + level}× as fast`;
    case 'unitSpeed':
      return level > 0 ? `Raises castes ${1 + level}× as fast` : 'Not built';
    case 'researchSpeed':
      return level > 0 ? `Research ${1 + level}× as fast` : 'Not built';
    case 'gate': {
      const unlocks = (Object.keys(CHAMBERS) as ChamberId[]).filter((c) => CHAMBERS[c].unlock[id] === level).map((c) => CHAMBERS[c].name);
      return unlocks.length ? `Unlocks ${unlocks.join(', ')}` : `Level ${level}`;
    }
  }
}

/** Plain-language reason a colony can't pay `cost`, or '' if it can. */
export function whyShort(colony: { chambers: any; terrain: TerrainId; resources: Resources; research?: ResearchLevels; units?: Partial<Record<string, number>> }, cost: Resources, worldSpeed: number): string {
  return explainShortfall(shortfalls(cost, colony.resources, storageCapacity(colony.chambers, colony.research), productionPerHour(colony.chambers, colony.terrain, worldSpeed, colony.research, colony.units)));
}
