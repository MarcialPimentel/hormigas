// What's coming at you, named and explained the same way everywhere (Under way, Activity, the patch, the tab title,
// notifications). One row per kind of party in INCOMING_KIND; the rest of this file only picks from it.
// A truce or a shared scent makes the sender's scouts visitors and turns their raids back (docs/23-supercolonies.md).
import { RELATION_NAMES, type MissionType, type Relation } from '@hormigas/shared';

/** The mission types that can head for a player's colony, herd or windfall from outside. */
export type IncomingType = Extract<MissionType, 'swarm' | 'raid' | 'claim' | 'scout' | 'hold' | 'transport' | 'trade'>;

interface IncomingKind {
  /** what it's called in lists */
  label: string;
  /** what it's called when a pact makes it harmless */
  underPact?: string;
  /** comes to do harm, unless you have a pact with the sender */
  hostile: boolean;
  /** Activity's bold start of the line */
  headline?: string;
  /** the browser tab's title while it's on its way */
  tab?: string;
  /** the pop-up when it sets off (none = not worth one) */
  alert?: (from: string, colony: string) => string;
  /** the same under a pact */
  pactAlert?: (from: string, colony: string, pact: string) => string;
}

export const INCOMING_KIND: Record<IncomingType, IncomingKind> = {
  swarm: {
    label: 'Army ant swarm', hostile: true, headline: 'Army ant swarm incoming', tab: 'Raid incoming!',
    alert: (_from, colony) => `An army ant swarm is heading for ${colony}!`,
  },
  raid: {
    label: 'Raid', underPact: 'Raid (turns back)', hostile: true, headline: 'Raid incoming', tab: 'Raid incoming!',
    alert: (from) => `Raid incoming from ${from}!`,
  },
  claim: { label: 'claim', hostile: true, headline: 'Raid incoming' },
  scout: {
    label: 'Enemy scouts', underPact: 'Visiting scouts', hostile: true, headline: 'Enemy scouts incoming',
    alert: (_from, colony) => `Enemy scouts heading for ${colony}`,
    pactAlert: (from, colony, pact) => `${from}'s scouts are visiting ${colony} (${pact})`,
  },
  hold: { label: 'Allied soldiers', hostile: false },
  transport: { label: 'Delivery', hostile: false },
  trade: { label: 'Trade caravan', hostile: false },
};
const kindOf = (type: string): IncomingKind | undefined => INCOMING_KIND[type as IncomingType];

/** What to do about it. `line` follows Activity's headline, which already says what it's aimed at; `card` stands alone. */
export const INCOMING_ADVICE = {
  /** before a swarm is scouted: no numbers, just the choice */
  swarm:
    "Army ants are marching in from the wilds. Most are foraging columns your soldiers can handle, some are war columns that cost dearly, and now and then a great swarm comes that could overrun your colony. Beat it to keep its prey and haul the corpses, or send your soldiers away and let it take some unprotected food. It never touches chambers.",
  windfall: {
    line: "They're coming to fight your ants for it. Send more soldiers, or call your ants home with a load before they land.",
    card: "They're coming to fight your ants for the windfall. Send more soldiers to hold it, or call your ants home with a load before they land.",
  },
  herd: "They're after your tenders and the honeydew. Send more soldiers to tend it, or call your tenders home before they land.",
  wild: {
    line: "Wild ants. Keep soldiers at home to fight them off, or send your army away until they've gone.",
    card: 'Wild ants. Keep soldiers at home to fight them off, or send your army away until they’ve gone.',
  },
};

export type IncomingLike = { type: string; pact?: Relation | null; scouted?: boolean; sizeName?: string };

export function incomingName(i: IncomingLike): string {
  const kind = kindOf(i.type);
  if (i.pact && kind?.underPact) return kind.underPact;
  // a scouted swarm says which size it is (docs/20-swarms.md)
  if (i.type === 'swarm' && i.scouted && i.sizeName) return `${INCOMING_KIND.swarm.label}: ${i.sizeName.toLowerCase()}`;
  return kind?.label ?? i.type;
}

/** The bold start of a hostile party's line in Activity. */
export const incomingHeadline = (i: { type: string; wild?: boolean }): string =>
  i.type === 'claim' && i.wild ? 'Wild ants coming' : kindOf(i.type)?.headline ?? 'Enemy scouts incoming';

/** The Whole Yard's corner box for the next hostile party. */
export const incomingBanner = (i: { type: string }): string => (i.type === 'swarm' ? 'Army ants coming' : 'Raid incoming');

/** The browser tab's title while hostile parties are on their way, or undefined when there are none. */
export const incomingTab = (hostile: { type: string }[]): string | undefined =>
  hostile.map((i) => kindOf(i.type)?.tab).find(Boolean) ?? (hostile.length ? 'Scouts incoming' : undefined);

/** " · Truce" after the sender's name when you have a pact with them, else nothing. */
export const pactNote = (i: IncomingLike) => (i.pact ? ` · ${RELATION_NAMES[i.pact]}` : '');

/** The pop-up for a party setting off towards you, or null when it isn't worth one. */
export function incomingAlert(msg: { missionType: string; from: string; colony: string; pact?: Relation | null }): string | null {
  const kind = kindOf(msg.missionType);
  if (!kind) return null;
  // army ants keep no pacts
  if (msg.pact && msg.missionType !== 'swarm') return kind.pactAlert?.(msg.from, msg.colony, RELATION_NAMES[msg.pact].toLowerCase()) ?? null;
  return kind.alert?.(msg.from, msg.colony) ?? null;
}
