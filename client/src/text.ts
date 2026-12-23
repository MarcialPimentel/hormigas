// The game's fixed wording, in one place: one table per kind of thing, each typed by its ids so a new chamber,
// research or outcome can't be added without its line. Every game number in a line is read from docs/data/*.json
// (through @hormigas/shared), so tuning the data changes the text too. Names, and the lines for castes, defenses,
// terrain and research branches, already live in the data files. Text about parties heading for you is in incoming.ts.
import {
  CASTES,
  CHAMBERS,
  DIPLOMACY_DATA,
  FORMULAS,
  RESEARCH,
  TRADE_DATA,
  type CasteId,
  type ChamberId,
  type ForageOutcome,
  type Relation,
  type ResearchId,
  type ResearchNumberEffect,
  type ResourceId,
} from '@hormigas/shared';

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
/** Small whole numbers written out ("six rounds"); anything else as digits. */
export const inWords = (n: number): string => WORDS[n] ?? String(n);

export const RESOURCE_LABEL: Record<ResourceId, string> = { foliage: 'Foliage', protein: 'Protein', nectar: 'Nectar' };

export const CHAMBER_BLURB: Record<ChamberId, string> = {
  queen_chamber: 'Heart of the colony. Each level unlocks new chambers.',
  leaf_garden: 'Workers cut and mulch leaves into Foliage.',
  hunting_grounds: 'Hunting parties bring back Protein from small prey.',
  nursery: 'Raises the workforce that keeps the colony running.',
  granary: 'Stores Foliage.',
  larder: 'Stores Protein.',
  brood_hall: 'Raises castes and builds defenses. Bigger halls work faster.',
  pheromone_chamber: 'Where the colony develops new instincts (research).',
  aphid_pasture: 'Herded aphids give honeydew: Nectar.',
  nectar_cellar: 'Stores Nectar.',
  excavation_works: 'Diggers that speed up all chamber construction.',
  honeypot_gallery: 'Honeypot ants hold food in their bodies, safe from raiders.',
};

/** What one level of a research gives, as a plain amount (time and fuel cuts are below 0 in the data). */
const per = (id: ResearchId, effect: ResearchNumberEffect) => Math.abs(RESEARCH[id].effect[effect] ?? 0);
/** What it gives at its highest level (only for research with a `maxLevel`). */
const most = (id: ResearchId, effect: ResearchNumberEffect) => per(id, effect) * (RESEARCH[id].maxLevel ?? 1);
/** The level of `id` that a caste or research asks for. */
const needs = (unlock: Record<string, number>, id: ResearchId) => unlock[`research.${id}`];
const hall = (caste: CasteId) => `Brood Hall ${CASTES[caste].unlock.brood_hall}`;
/** "+5% attack and health per level, for Minor Soldiers only." for the instincts, which sharpen one caste each. */
const instinct = (id: ResearchId, castes: string) => {
  const attack = per(id, 'casteAttackPct'), health = per(id, 'casteHealthPct');
  return `${attack === health ? `+${attack}% attack and health` : `+${attack}% attack and +${health}% health`} per level, for ${castes} only.`;
};

const HOURS_PER_DAY = 24;
const ROT_HOURS = FORMULAS.combat.corpseDecay.startAfterHours;
const CREW = per('digging_crews', 'digCrewsPerExcavationLevel');
/** The Excavation Works level the Digging Crews line gives as its example. */
const CREW_EXAMPLE_LEVEL = 10;
const SCENT_BASE = FORMULAS.scouting.detectionScentBase;
const SUPERMAJOR = CASTES.supermajor.unlock;

export const RESEARCH_BLURB: Record<ResearchId, string> = {
  // Jaws
  mandibles: `Stronger jaws. +${per('mandibles', 'attackPct')}% attack per level for all units and defenses.`,
  chitin: `Tougher shells. +${per('chitin', 'healthPct')}% health per level.`,
  guard_formation: `Tighter ranks. +${per('guard_formation', 'guardPct')}% guard per level.`,
  formic_acid: `Guards spray acid from the gaster. Defenses get +${per('formic_acid', 'defensePct')}% attack, guard and health per level.`,
  raiding_columns: `March in long columns like army ants. Winning raids carry off +${per('raiding_columns', 'lootPct')}% more of unprotected stores per level (up to ${FORMULAS.combat.lootPctOfUnprotected + most('raiding_columns', 'lootPct')}%).`,
  nest_plugging: `Big-headed doorkeepers plug the entrances. +${per('nest_plugging', 'protectedPct')}% protected storage per level.`,
  rescue: `Raiders carry their wounded home, like Matabele Ants. After every attack you send, ${per('rescue', 'rescuePct')}% of your fallen per level come home alive (up to ${most('rescue', 'rescuePct')}%), if anyone is left to carry them. Joint raids too.`,
  // Instincts: each sharpens one caste
  swarm_raiding: `Minor Soldiers learn to mob intruders. ${instinct('swarm_raiding', 'Minor Soldiers')}`,
  armoured_heads: `Thicker head capsules for Major Soldiers. ${instinct('armoured_heads', 'Major Soldiers')}`,
  acid_glands: `Bigger poison glands for Acid Sprayers. ${instinct('acid_glands', 'Acid Sprayers')}`,
  snap_reflex: `Faster triggers on the trap jaws. ${instinct('snap_reflex', 'Trap-jaw Ants')}`,
  crushing_heads: `Supermajors grow heavier heads. ${instinct('crushing_heads', 'Supermajors')} Needs Chitin ${needs(SUPERMAJOR, 'chitin')} and Guard Formation ${needs(SUPERMAJOR, 'guard_formation')}, like the Supermajor.`,
  propaganda_glands: `Slave-makers spray chemicals that set defenders on each other. ${instinct('propaganda_glands', 'Slave-makers')}`,
  // Harvest
  foraging_instinct: `Better luck on forage expeditions. +${per('foraging_instinct', 'forageSlotsPer2Levels')} forage slot in every colony every 2 levels. Level ${needs(CASTES.desert_ant.unlock, 'foraging_instinct')} unlocks the Desert Ant.`,
  group_hunting: `Recruit nestmates to bring down big prey. +${per('group_hunting', 'proteinPct')}% Protein from Hunting Grounds per level.`,
  aphid_husbandry: `Tend and guard aphid herds. +${per('aphid_husbandry', 'nectarPct')}% Nectar per level from Aphid Pastures and from the honeydew your tenders bring home from wild herds.`,
  fungus_farming: `Grow fungus on chewed leaves, like leafcutter ants. +${per('fungus_farming', 'foliagePct')}% Foliage from Leaf Gardens per level. Level ${needs(CASTES.gardener_minim.unlock, 'fungus_farming')} unlocks the Gardener Minim.`,
  repletes: `Living storage jars: workers that swell with food. +${per('repletes', 'storagePct')}% storage for every resource per level.`,
  recruitment_trails: `Scouts lay a trail to food and call the rest. Windfall holders carry a load home ${per('recruitment_trails', 'windfallLoadTimePct')}% sooner per level (up to ${most('recruitment_trails', 'windfallLoadTimePct')}%), from the next load on.`,
  trophallaxis: `Ants share food mouth to mouth along a trail. Trade trails stay open ${inWords(per('trophallaxis', 'tradeTrailHours') / HOURS_PER_DAY)} more day${per('trophallaxis', 'tradeTrailHours') === HOURS_PER_DAY ? '' : 's'} per level (${TRADE_DATA.trailHours / HOURS_PER_DAY} days, up to ${(TRADE_DATA.trailHours + most('trophallaxis', 'tradeTrailHours')) / HOURS_PER_DAY}). Counts for trails opened after you learn it.`,
  symbiosis: `Other insects come to live with the colony. Level ${needs(CASTES.carrion_beetle.unlock, 'symbiosis')}: Carrion Beetle. ${needs(CASTES.assassin_bug.unlock, 'symbiosis')}: Assassin Bug. ${needs(CASTES.bullet_ant.unlock, 'symbiosis')}: Bullet Ant. ${needs(CASTES.rhino_beetle.unlock, 'symbiosis')}: Rhinoceros Beetle (${hall('rhino_beetle')}).`,
  // Nest
  brood_science: `Unlocks Major Soldiers and Acid Sprayers (level ${needs(CASTES.major_soldier.unlock, 'brood_science')}) and Haulers (level ${needs(CASTES.hauler.unlock, 'brood_science')}, ${hall('hauler')}).`,
  nurse_workers: `Dedicated nurses feed and groom the larvae. Units are raised ${per('nurse_workers', 'unitTimePct')}% faster per level (up to ${most('nurse_workers', 'unitTimePct')}%).`,
  deep_digging: `+${per('deep_digging', 'space')} space in every colony, per level.`,
  tunnel_engineering: `Shore up tunnels with packed soil. Chambers are dug ${per('tunnel_engineering', 'buildTimePct')}% faster per level (up to ${most('tunnel_engineering', 'buildTimePct')}%).`,
  digging_crews: `Workers at home lend a mandible. Each one cuts dig time by ${FORMULAS.digCrews.pctEach}%, up to ${CREW} Workers per Excavation Works level (${FORMULAS.digCrews.pctEach * CREW * CREW_EXAMPLE_LEVEL}% at Excavation Works ${CREW_EXAMPLE_LEVEL}). Workers out on missions don’t help.`,
  nuptial_flight: `Unlocks the Winged Queen (${hall('winged_queen')}). Rule ${inWords(per('nuptial_flight', 'coloniesPerLevel'))} more colony with every level.`,
  necrophoresis: `Undertaker ants keep the dead clean and stacked. Corpse fields from fights you are in start rotting ${per('necrophoresis', 'corpseRotDelayHours')} hours later per level (${ROT_HOURS} hours, up to ${ROT_HOURS + most('necrophoresis', 'corpseRotDelayHours')}).`,
  supercolony: `Lets you found or join a supercolony: up to ${DIPLOMACY_DATA.supercolonyMaxMembers} players who share one scent, never raid each other and can hold position at each other's nests.`,
  // Scent
  pheromone_trails: `Clearer trails. +${per('pheromone_trails', 'speedPct')}% travel speed per level.`,
  colony_mind: `+${per('colony_mind', 'missionSlots')} mission that can be out at the same time, per level.`,
  scent_reading: 'Read more from a scout trip, and hide more from enemy scouts.',
  tandem_running: `Experienced ants lead others step by step. Research is ${per('tandem_running', 'researchTimePct')}% faster per level (up to ${most('tandem_running', 'researchTimePct')}%).`,
  chemical_mimicry: `Scouts wear the target's colony smell. Each level ${SCENT_BASE === 2 ? 'halves' : `divides by ${SCENT_BASE}`} the chance they are spotted.`,
  social_stomach: `Ants carry Nectar in a shared crop and sip only what the trip needs. Every mission burns ${per('social_stomach', 'fuelPct')}% less Nectar fuel per level (up to ${most('social_stomach', 'fuelPct')}%).`,
};

const reqs = Object.entries(RESEARCH.supercolony.unlock).map(([k, level]) =>
  k.startsWith('research.') ? `${RESEARCH[k.slice('research.'.length) as ResearchId].name} ${level}` : `a ${CHAMBERS[k as ChamberId].name} at level ${level}`,
);
/** "a Pheromone Chamber at level 3, Nuptial Flight 1 and Colony Mind 1": what opens the Supercolony research. */
export const SUPERCOLONY_NEEDS = [reqs.slice(0, -1).join(', '), reqs[reqs.length - 1]].filter(Boolean).join(' and ');

/** What the host of a trade trail gets from each delivery, before "in <goods>". */
export const TRADE_HOST_SHARE = TRADE_DATA.partnerShare === 0.5 ? 'half as much again' : `another ${Math.round(TRADE_DATA.partnerShare * 100)}%`;

/** What can happen to a forage party. */
export const OUTCOME_LABEL: Record<ForageOutcome, string> = {
  food_cache: 'Food cache',
  dead_beetle: 'Dead beetle (Protein)',
  nothing: 'Nothing found',
  lost_trail: 'Lost the trail (back late)',
  shortcut: 'Shortcut (back early)',
  spider_ambush: 'Spider ambush (some lost)',
  rainstorm: 'Rainstorm (many lost)',
  the_boot: 'The Boot (all lost)',
};

/** Why scouts or soldiers were let be, as in "Because of your truce, …". */
export const PACT_PHRASE: Record<Relation, string> = {
  truce: 'your truce',
  truce_ending: 'your truce (still in its notice)',
  ally: 'your shared supercolony scent',
  fading: 'your shared scent (still fading)',
};
