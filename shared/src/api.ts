// What the server sends the client, as types only: nothing here runs. The server's routes and report writers must
// produce these shapes and the client reads them, so a field renamed on one side fails the type-check on the other.
// Saved reports live for a long time: a field added later is optional, because older reports don't have it.
import type { ColonyState } from './colony';
import type { RoundSummary, Winner } from './combat';
import type { ChamberId, Resources } from './data';
import type { DigPlan } from './digPlan';
import type { Relation } from './diplomacy';
import type { ChamberLevels, DefenseCounts, ResearchLevels, UnitCounts } from './economy';
import type { ForageOutcome, forageOddsSummary } from './forage';
import type { MissionType } from './missions';
import type { NestKind, NestSpecies } from './nests';
import type { Points } from './points';
import type { SwarmSizeId } from './swarms';
import type { TradeKind } from './trade';
import type { Coords, ScoutDetail } from './world';

// ---------- GET /api/state ----------

export interface BuildJobView {
  chamber: ChamberId;
  level: number;
  startAt: number;
  endAt: number;
  cost: Resources;
}

export interface ColonyView extends ColonyState {
  id: number;
  name: string;
  coords: Coords;
  baseSpace: number;
  buildJob: BuildJobView | null;
  /** Chambers lined up behind the dig in progress, paid for when each starts (docs/04-colony.md). */
  digPlan: DigPlan | null;
}

export type MissionStatus = 'outbound' | 'returning' | 'holding' | 'done';

/** What happened to a mission so far. Each mission type fills in its own few; null until something happens. */
export interface MissionResult {
  recalled?: boolean;
  turnedBack?: boolean;
  /** its joint raid was called off by the opener, or at the landing (docs/23-supercolonies.md § Joint raids) */
  jointCancelled?: boolean;
  jointCalledOff?: boolean;
  /** a trade caravan keeping its trail open: when it runs out, and what it has brought home so far */
  endsAt?: number;
  delivered?: Resources;
  [other: string]: unknown;
}

/** One of your own parties. */
export interface MissionView {
  id: number;
  type: MissionType;
  originColonyId: number;
  origin: Coords;
  target: Coords;
  targetColonyId: number | null;
  units: UnitCounts;
  cargo: Resources;
  speedPct: number;
  retreatPct: number;
  fuel: number;
  departAt: number;
  arriveAt: number;
  returnAt: number | null;
  status: MissionStatus;
  result: MissionResult | null;
  jointRaidId: number | null;
}
/** The same in lists, with what it's heading for by name. */
export interface NamedMissionView extends MissionView {
  targetName: string;
}

/** Someone else's party heading for you. */
export interface IncomingView {
  id: number;
  type: MissionType;
  departAt: number;
  arriveAt: number;
  targetColonyId: number;
  origin: Coords;
  from: string;
  /** a wild nest, not a player */
  wild: boolean;
  /** your pact with the sender, if any */
  pact: Relation | null;
  hostile: boolean;
  /** aimed at the ants you keep at an aphid herd or a windfall, not at a colony (docs/24-npcs.md) */
  herd: Coords | null;
  /** the held site is a windfall, not an aphid herd (docs/25-windfalls.md) */
  windfall: boolean;
  /** only a rough size while `scouted` is false */
  unitCount: number;
  /** hostile raids, claims and swarms only: have your Scouts met it yet? (docs/20-swarms.md) */
  scouted?: boolean;
  /** once scouted: what it's made of, and the sender's research (not for swarms) */
  units?: UnitCounts;
  research?: ResearchLevels;
  /** once scouted: a swarm's size */
  size?: SwarmSizeId;
  sizeName?: string;
  sizeBlurb?: string;
}

export interface QuestStatus {
  finished: boolean;
  claimed: number;
  total: number;
  quest: { id: string; title: string; hint: string; screen: string; reward: Resources; milestone: string | null; ready: boolean } | null;
}

export interface NeedView {
  day: number;
  slot: number;
  id: string;
  title: string;
  hint: string;
  screen: string;
  done: number;
  target: number;
  ready: boolean;
  claimed: boolean;
  /** from an earlier day: still open until expiresAt */
  carried: boolean;
  expiresAt: number;
}
export interface NeedsStatus {
  day: number;
  endsAt: number;
  needs: NeedView[];
  reward: Resources;
  canReroll: boolean;
  /** Yesterday in the colony: what changed over the last `days` days */
  yesterday: { days: number; rows: { stat: string; amount: number; text: string }[] } | null;
}

export interface StateResponse {
  serverNow: number;
  world: { id: number; name: string; speed: number };
  player: {
    id: number;
    username: string;
    research: ResearchLevels;
    researchJob: null | { research: string; level: number; startAt: number; endAt: number; colonyId: number };
    points: Points;
    protectedUntil: number;
    timeMultiplier: number;
    /** Can read player feedback (the Feedback screen). */
    isAdmin: boolean;
    /** The next forage party is sure to find food. */
    firstForage: boolean;
    /** The supercolony you belong to (docs/23-supercolonies.md). */
    supercolony: null | { supercolonyId: number; name: string; founderId: number };
    /** Truce offers and supercolony invitations waiting for your answer. */
    pendingDiplomacy: number;
    /** Lifetime counters some unlocks ask for, e.g. termite mounds beaten ("beat:termite") for the Matabele Ant. */
    deeds?: Record<string, number>;
  };
  colonies: { id: number; name: string; coords: Coords }[];
  /** the colony asked for, in full */
  colony: ColonyView | null;
  missions: NamedMissionView[];
  incoming: IncomingView[];
  quests: QuestStatus;
  needs: NeedsStatus;
  journal: { title: string | null; fresh: number };
  unreadReports: number;
}

// ---------- reports ----------

export interface TransportReport {
  /** the sender's name, when someone else sent it */
  from?: string;
  target?: Coords;
  colony: string;
  delivered: Resources;
}

export interface RelocateReport {
  colony: string;
  units: UnitCounts;
  cargo: Resources;
}

/** A scouted colony, wild nest, herd or windfall. What the scouts didn't see is missing. */
export interface ColonyScoutReport {
  wilds?: undefined;
  swarm?: undefined;
  party?: undefined;
  colony: string;
  owner: string;
  wild?: { species: NestSpecies; kind: NestKind; level: number; style: string };
  herd?: { level: number; nectarPerHour: number; storeCap: number; tended: boolean; tenderName: string | null; style: string };
  coords: Coords;
  detail: ScoutDetail;
  detectionChance: number;
  caught: boolean;
  pact?: Relation;
  resources: Resources;
  protectedEach: number;
  /** your own raid on it hadn't landed yet */
  raidArrivesAt?: number;
  regrowMs?: number;
  units?: UnitCounts;
  /** allied soldiers holding position there */
  garrison?: UnitCounts;
  defenses?: DefenseCounts;
  chambers?: ChamberLevels;
  research?: ResearchLevels;
}
/** A survey of a patch's wilds. */
export interface WildsScoutReport {
  wilds: true;
  coords: Coords;
  text: string;
  odds: ReturnType<typeof forageOddsSummary>;
  findCap: number;
  colonies: number;
  inactive: number;
  corpses: number;
}
/** The raid or swarm your scouts went out to meet: gone, unseen (no `units`: none came back) or counted. */
export type MetParty = { colony: string; colonyId: number; coords: Coords } & (
  | { gone: true }
  | {
      gone?: undefined;
      arriveAt: number;
      /** raids and claims only */
      from?: string;
      kind?: MissionType;
      /** aimed at a herd or windfall you hold */
      held?: boolean;
      units?: UnitCounts;
      size?: SwarmSizeId;
      sizeName?: string;
      sizeBlurb?: string;
    }
);
export type PartyScoutReport = { wilds?: undefined; scouts: number; back: number; lost: number; key?: string } & (
  | { swarm: MetParty; party?: undefined }
  | { party: MetParty; swarm?: undefined }
);
export type ScoutReport = ColonyScoutReport | WildsScoutReport | PartyScoutReport;

/** Someone scouted you. */
export interface ScoutedReport {
  colony: string;
  from: string;
  origin: Coords;
  scouts: number;
  caught: boolean;
  pact?: Relation;
}

/** Research levels behind the attack, guard and health bonuses of one side. */
export type BattleBonuses = Partial<Record<'mandibles' | 'chitin' | 'guard_formation', number>>;
export interface JointMemberLine {
  name: string;
  units: UnitCounts;
  lost: UnitCounts;
  loot: Resources;
  corpsesCarried?: number;
  carriedHome?: UnitCounts;
  rescueLevel?: number;
}
export interface FoughtBattle {
  turnedBack?: undefined;
  perspective: 'attacker' | 'defender' | 'ally';
  /** 'ally': which of defender.allies you are */
  allyIndex?: number;
  /** a joint raid: which of joint.members you are */
  jointIndex?: number;
  joint?: { id: number; supercolony: string | null; members: JointMemberLine[] };
  winner: Winner;
  seed?: number;
  /** the raiders' fall-back order, and the round they fell back after */
  retreatPct?: number;
  retreatedAfterRound?: number;
  at?: string;
  target: Coords;
  attacker: { name: string; wild?: boolean; origin: Coords; units: UnitCounts; lost: UnitCounts; bonuses: BattleBonuses };
  defender: {
    name: string;
    wild?: boolean;
    colony: string;
    units: UnitCounts;
    defenses: DefenseCounts;
    lost: UnitCounts;
    defensesDestroyed: DefenseCounts;
    defensesRebuilt?: DefenseCounts;
    bonuses: BattleBonuses;
    allies?: { name: string; units: UnitCounts; lost: UnitCounts }[];
  };
  rounds: RoundSummary[];
  loot: Resources;
  /** Protein left lying on the field */
  corpses: number;
  corpsesCarried?: number;
  /** Matabele Ants carried home by their own */
  rescued?: UnitCounts;
  /** Rescue research: the fallen carried home */
  carriedHome?: UnitCounts;
  rescueLevel?: number;
  corpsesRotAt?: number;
  rotDelayHours?: number;
}
export type BattleReportData = FoughtBattle | { turnedBack: true; target: Coords; colony: string; why: string };

export interface HaulReport {
  target: Coords;
  collected: number;
}

export interface ForageReport {
  outcome: ForageOutcome;
  text: string;
  found: Resources;
  lost: UnitCounts;
  target: Coords;
  /** null when nobody survived */
  returnsAt?: number | null;
  colonyId?: number;
  colony?: string;
}

export interface MilestoneReport {
  id: string;
  colony: string;
  text: string;
}

export interface NestEventReport {
  event: string;
  text: string;
  found?: Resources;
  /** the stores were nearly full */
  full?: boolean;
  colonyId: number;
  colony?: string;
  coords?: Coords;
}

export type ColonizeReport =
  | { founded: true; target: Coords; colonyId: number; name: string; terrain: string; units?: UnitCounts; cargo?: Resources }
  | { founded: false; target: Coords; why: string };

export type DiplomacyReport =
  | { event: 'truce_offered'; with: string; truceId: number }
  | { event: 'truce_active' | 'truce_declined' | 'truce_ended'; with: string }
  | { event: 'truce_ending'; with: string; endsAt: number; by: string }
  | { event: 'founded'; supercolony: string }
  | { event: 'invited'; supercolony: string; with: string }
  /** `with` is missing in the report to whoever joined */
  | { event: 'joined'; supercolony: string; with?: string }
  | { event: 'left' | 'removed'; supercolony: string; with: string; fadeUntil: number }
  | { event: 'faded'; supercolony: string; with: string };

export interface HoldReport {
  colony: string;
  target?: Coords;
  turnedBack?: boolean;
  /** the ally's name, in the report to the host */
  from?: string;
  units?: UnitCounts;
}

export type HerdReport =
  | { turnedBack: true; herd: string; coords: Coords; why: string }
  | {
      turnedBack?: undefined;
      herd: string;
      coords: Coords;
      colony: string;
      units: UnitCounts;
      tenders: UnitCounts;
      /** new here, rather than joining your ants already there */
      claimed: boolean;
      nectarPerHour: number;
      deliverEveryHours: number;
      bonusPct?: number;
    };

export type WindfallReport =
  /** one dropped nearby: no longer sent (it's a pop-up now), but saved ones still show */
  | { event: 'windfall'; turnedBack?: undefined; text: string; pile: Resources; endsAt: number; guarded: boolean; coords: Coords }
  | {
      event: 'windfall_held';
      turnedBack?: undefined;
      windfall: string;
      coords: Coords;
      colony: string;
      units: UnitCounts;
      holders: UnitCounts;
      claimed: boolean;
      left: Resources;
      carryPerLoad: number;
      deliverEveryHours: number;
      loadCutPct?: number;
      endsAt: number;
    }
  | { event: 'windfall_done'; turnedBack?: undefined; windfall: string; coords: Coords; done: 'eaten' | 'rotted'; delivered?: Resources; carried?: Resources }
  | { event: 'windfall_turned_back'; turnedBack: true; windfall?: string; coords: Coords; why: string };

export type TradeReport =
  | { turnedBack: true; opened?: undefined; colony: string | null; target: Coords; why: string }
  | ({
      turnedBack?: undefined;
      opened: true;
      colony: string;
      /** the sending colony, or in the host's report the sender's name */
      from: string;
      kind: TradeKind;
      goods: string;
      everyHours: number;
      /** missing on trails opened before reports kept it */
      everyMs?: number;
      deliveries: number;
      endsAt: number;
    } & (
      | { host?: undefined; units: UnitCounts; perDelivery: Resources; extraDays?: number }
      | { host: true; fromColony: string; partnerPerDelivery: Resources }
    ))
  | {
      turnedBack?: undefined;
      opened?: undefined;
      closed: 'done' | 'pact_ended' | 'gone';
      host?: boolean;
      colony: string | null;
      from?: string;
      kind: TradeKind;
      delivered?: Resources;
      deliveries: number;
      partnerGot: Resources;
      returnAt?: number | null;
    };

export type JointReport =
  | { opened: true; calledOff?: undefined; jointRaidId: number; target: Coords; colony: string; landAt: number; leader: string; playersNeeded: number }
  | { cancelled: true; opened?: undefined; calledOff?: undefined; colony: string; target: Coords; returnAt: number | null }
  | { calledOff: true; opened?: undefined; colony: string; target: Coords; why: string; returnAt: number | null };

/** What each type of report carries. */
export interface ReportData {
  transport: TransportReport;
  relocate: RelocateReport;
  scout: ScoutReport;
  scouted: ScoutedReport;
  battle: BattleReportData;
  haul: HaulReport;
  forage: ForageReport;
  /** never sent */
  return: Record<string, unknown>;
  milestone: MilestoneReport;
  nest_event: NestEventReport;
  colonize: ColonizeReport;
  diplomacy: DiplomacyReport;
  hold: HoldReport;
  herd: HerdReport;
  windfall: WindfallReport;
  trade: TradeReport;
  joint: JointReport;
}
export type ReportType = keyof ReportData;

/** One report as the client gets it: checking `type` tells you what `data` is. */
export type ReportRow = {
  [T in ReportType]: { id: number; type: T; title: string; data: ReportData[T]; createdAt: number; read: boolean };
}[ReportType];

/** GET /api/reports */
export interface ReportsResponse {
  reports: ReportRow[];
}

/** GET /api/intel: your latest scout report on a spot. A survey of the wilds has only its coordinates in common. */
export interface Intel {
  reportId: number;
  at: number;
  data: Partial<Omit<ColonyScoutReport, 'wilds'>>;
}
export interface IntelResponse {
  intel: Intel | null;
}

// ---------- live pushes (WebSocket /api/ws) ----------

export interface IncomingMessage {
  type: 'incoming';
  missionType: MissionType;
  from: string;
  arriveAt: number;
  colony: string;
  pact: Relation | null;
}
export type PushMessage =
  | { type: 'hello' | 'diplomacy' | 'board' }
  /** `kind` is which nest event, forage outcome or other event it reports, for the animation */
  | { type: 'report'; report: { id: number; type: ReportType; title: string; kind?: string } }
  | { type: 'returned'; missionType: MissionType }
  /** one dropped nearby (docs/25-windfalls.md) */
  | { type: 'windfall'; title: string; coords: Coords; endsAt: number }
  | IncomingMessage;
