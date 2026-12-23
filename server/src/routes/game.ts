import type { FastifyInstance } from 'fastify';
import { getPool, tx } from '../db';
import { now } from '../clock';
import { requireAuth } from '../auth';
import { GameError } from '../errors';
import { advance, getPlayer, playerColonies, lockOwnColony, saveColony, type Colony } from '../colony';
import { processDueEvents } from '../events';
import { getWorld } from '../world';
import { cancelBuild, planDig, startBuild, unplanDig } from '../game/chambers';
import { timeMultiplier } from '../game/boost';
import { cancelResearch, startResearch } from '../game/research';
import { enqueueUnits, startDigestion, stopDigestion } from '../game/brood';
import { activeMissions, incomingMissions, missionViews } from '../game/missions';
import { claimQuest, questStatus } from '../game/quests';
import { claimNeed, journalStatus, markJournalSeen, needsStatus, rerollNeed, setTitle } from '../game/comeback';
import { playerDeeds } from '../game/stats';
import { hasForagedBefore } from '../game/forage';
import { membershipOf } from '../game/diplomacy';
import { isInactive, type ColonyView, type StateResponse } from '@hormigas/shared';

export function colonyView(c: Colony): ColonyView {
  return {
    id: c.id,
    name: c.name,
    coords: { region: c.region, patch: c.patch, spot: c.spot },
    terrain: c.terrain,
    baseSpace: c.baseSpace,
    resources: c.resources,
    lastUpdated: c.lastUpdated,
    chambers: c.chambers,
    units: c.units,
    defenses: c.defenses,
    buildJob: c.buildJob,
    digPlan: c.digPlan?.chambers.length ? { chambers: c.digPlan.chambers, waiting: c.digPlan.waiting ?? null, checkAt: c.digPlan.checkAt ?? null } : null,
    unitQueue: c.unitQueue,
    digestJob: c.digestJob ?? null,
    research: c.research,
  };
}

export const colonyIdParam = (p: any): number => {
  const id = Number(p.id);
  if (!Number.isInteger(id) || id <= 0) throw new GameError('bad_id', 'Bad colony id.');
  return id;
};

/** The journal's title and how many pages are new, for the tab badge. */
async function journalBadge(q: Parameters<typeof journalStatus>[0], playerId: number) {
  const j = await journalStatus(q, playerId);
  return { title: j.title, fresh: j.fresh };
}

export async function gameRoutes(app: FastifyInstance) {
  // Every game route: logged in, and the world is caught up before we read or change anything.
  app.addHook('preHandler', async (req) => {
    await requireAuth(req);
    await processDueEvents();
  });

  /** Everything the client needs to render: player, colony list, and one colony in full. */
  app.get('/api/state', async (req): Promise<StateResponse> => {
    const q = getPool();
    const t = now();
    const world = await getWorld(q);
    const player = await getPlayer(q, req.playerId);
    const colonies = await playerColonies(q, req.playerId);
    const wanted = Number((req.query as any).colony);
    const current = colonies.find((c) => c.id === wanted) ?? colonies[0];
    return {
      serverNow: t,
      world: { id: world.id, name: world.name, speed: world.speed },
      player: {
        id: player.id,
        username: player.username,
        research: player.research,
        researchJob: player.researchJob,
        /** counters some unlocks ask for, e.g. termite mounds beaten for the Matabele Ant (docs/05-castes-units.md) */
        deeds: await playerDeeds(q, req.playerId),
        points: player.points,
        protectedUntil: player.protectedUntil,
        timeMultiplier: await timeMultiplier(q, world.id, player.points.total, t),
        isAdmin: player.isAdmin,
        /** The next forage party is sure to find food (docs/09-missions.md). */
        firstForage: !(await hasForagedBefore(q, req.playerId)),
        /** the supercolony you belong to, if any (docs/23-supercolonies.md) */
        supercolony: await membershipOf(q, req.playerId),
        /** truce offers and supercolony invitations waiting for your answer */
        pendingDiplomacy: (
          await q.query(
            `SELECT (SELECT count(*)::int FROM truces WHERE (player_a = $1 OR player_b = $1) AND proposed_by <> $1 AND status = 'proposed')
                  + (SELECT count(*)::int FROM supercolony_invites WHERE player_id = $1) AS n`,
            [req.playerId],
          )
        ).rows[0].n,
      },
      colonies: colonies.map((c) => ({ id: c.id, name: c.name, coords: { region: c.region, patch: c.patch, spot: c.spot } })),
      colony: current ? colonyView(advance(current, t)) : null,
      missions: await missionViews(q, await activeMissions(q, req.playerId)),
      incoming: await incomingMissions(q, req.playerId),
      quests: await questStatus(q, req.playerId),
      /** colony needs and Yesterday in the colony (docs/26-come-back.md) */
      needs: await needsStatus(q, req.playerId),
      journal: await journalBadge(q, req.playerId),
      unreadReports: (await q.query('SELECT count(*)::int AS n FROM reports WHERE player_id = $1 AND NOT read', [req.playerId])).rows[0].n,
    };
  });

  app.post('/api/colonies/:id/build', async (req) => {
    const body = (req.body ?? {}) as any;
    const c = await tx((q) => startBuild(q, req.playerId, colonyIdParam(req.params), String(body.chamber ?? '')));
    return { ok: true, colony: colonyView(c) };
  });

  app.post('/api/colonies/:id/build/cancel', async (req) => {
    const c = await tx((q) => cancelBuild(q, req.playerId, colonyIdParam(req.params)));
    return { ok: true, colony: colonyView(c) };
  });

  // the dig plan: line a chamber up behind the dig in progress, or take it out again (docs/04-colony.md)
  app.post('/api/colonies/:id/plan', async (req) => {
    const body = (req.body ?? {}) as any;
    const c = await tx((q) => planDig(q, req.playerId, colonyIdParam(req.params), String(body.chamber ?? '')));
    return { ok: true, colony: colonyView(c) };
  });

  app.post('/api/colonies/:id/plan/cancel', async (req) => {
    const body = (req.body ?? {}) as any;
    const c = await tx((q) => unplanDig(q, req.playerId, colonyIdParam(req.params), Number(body.index ?? 0)));
    return { ok: true, colony: colonyView(c) };
  });

  app.post('/api/research', async (req) => {
    const body = (req.body ?? {}) as any;
    await tx((q) => startResearch(q, req.playerId, Number(body.colonyId), String(body.research ?? '')));
    return { ok: true };
  });

  app.post('/api/research/cancel', async (req) => {
    await tx((q) => cancelResearch(q, req.playerId));
    return { ok: true };
  });

  app.post('/api/colonies/:id/brood', async (req) => {
    const body = (req.body ?? {}) as any;
    const c = await tx((q) => enqueueUnits(q, req.playerId, colonyIdParam(req.params), String(body.kind ?? ''), String(body.id ?? ''), Number(body.count), body.feed));
    return { ok: true, colony: colonyView(c) };
  });

  app.post('/api/colonies/:id/digest', async (req) => {
    const body = (req.body ?? {}) as any;
    const c = await tx((q) => startDigestion(q, req.playerId, colonyIdParam(req.params), Number(body.protein)));
    return { ok: true, colony: colonyView(c) };
  });

  app.post('/api/colonies/:id/digest/stop', async (req) => {
    const c = await tx((q) => stopDigestion(q, req.playerId, colonyIdParam(req.params)));
    return { ok: true, colony: colonyView(c) };
  });

  app.post('/api/quests/claim', async (req) => {
    const body = (req.body ?? {}) as any;
    const quest = await tx((q) => claimQuest(q, req.playerId, String(body.id ?? ''), Number(body.colonyId)));
    return { ok: true, reward: quest.reward };
  });

  // ---------- Build 12: colony needs and the Field Journal (docs/26-come-back.md) ----------

  app.post('/api/needs/claim', async (req) => {
    const body = (req.body ?? {}) as any;
    const reward = await tx((q) => claimNeed(q, req.playerId, Number(body.day), Number(body.slot), Number(body.colonyId)));
    return { ok: true, reward };
  });

  app.post('/api/needs/reroll', async (req) => {
    const body = (req.body ?? {}) as any;
    const def = await tx((q) => rerollNeed(q, req.playerId, Number(body.slot)));
    return { ok: true, need: def.id };
  });

  app.get('/api/journal', async (req) => journalStatus(getPool(), req.playerId));

  app.post('/api/journal/seen', async (req) => {
    await markJournalSeen(getPool(), req.playerId);
    return { ok: true };
  });

  app.post('/api/journal/title', async (req) => {
    const body = (req.body ?? {}) as any;
    const title = await setTitle(getPool(), req.playerId, body.entryId == null ? null : String(body.entryId));
    return { ok: true, title };
  });

  app.get('/api/rankings', async (req) => {
    const qs = req.query as any;
    const kind = ['total', 'economy', 'research', 'military'].includes(qs.kind) ? qs.kind : 'total';
    const page = Math.max(1, Number(qs.page) || 1);
    const size = 50;
    const q = getPool();
    const world = await getWorld(q);
    const t = now();
    const order = kind === 'total' ? 'points_total' : `(points->>'${kind}')::int`;
    const r = await q.query(
      `SELECT id, username, title, points, points_total, last_active, protected_until,
              (SELECT count(*)::int FROM colonies c WHERE c.player_id = p.id) AS colonies,
              rank() OVER (ORDER BY ${order} DESC, id) AS rank
         FROM players p WHERE world_id = $1 AND NOT is_npc ORDER BY ${order} DESC, id LIMIT $2 OFFSET $3`,
      [world.id, size, (page - 1) * size],
    );
    const mine = await q.query(
      `SELECT rank FROM (SELECT id, rank() OVER (ORDER BY ${order} DESC, id) AS rank FROM players WHERE world_id = $1 AND NOT is_npc) x WHERE id = $2`,
      [world.id, req.playerId],
    );
    const count = (await q.query('SELECT count(*)::int AS n FROM players WHERE world_id = $1 AND NOT is_npc', [world.id])).rows[0].n;
    return {
      kind,
      page,
      pages: Math.max(1, Math.ceil(count / size)),
      myRank: Number(mine.rows[0]?.rank ?? 0),
      rows: r.rows.map((x: any) => ({
        rank: Number(x.rank),
        playerId: x.id,
        username: x.username,
        title: x.title ?? null,
        points: kind === 'total' ? x.points_total : x.points[kind] ?? 0,
        colonies: x.colonies,
        inactive: isInactive({ points: x.points_total, protectedUntil: x.protected_until, lastActive: x.last_active }, t),
        me: x.id === req.playerId,
      })),
    };
  });

  app.patch('/api/colonies/:id', async (req) => {
    const name = String(((req.body ?? {}) as any).name ?? '').trim();
    if (name.length < 1 || name.length > 30) throw new GameError('bad_name', 'Name must be 1–30 characters.');
    const c = await tx(async (q) => {
      const col = advance(await lockOwnColony(q, colonyIdParam(req.params), req.playerId), now());
      col.name = name;
      await saveColony(q, col);
      return col;
    });
    return { ok: true, colony: colonyView(c) };
  });
}
