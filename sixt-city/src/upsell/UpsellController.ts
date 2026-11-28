import * as THREE from 'three';
import type { GameAudio } from '../audio/GameAudio';
import type { PhysicsWorld } from '../engine/PhysicsWorld';
import { NearbyUpsellItem, UpsellCover, UpsellFeedItem, UpsellHud, VehicleConfig } from '../types/game';
import type { VehicleConditionSnapshot } from '../types/damage';
import type { GameMap } from '../world/GameMap';
import { UpsellItemDef, fallbackCatalog, shortPrice } from './upsellCatalog';
import { upsellStore } from './upsellStore';
import { UpsellRun } from './UpsellRun';

const FEED_SECONDS = 2.8;
const ROUTE_INTERVAL = 0.6;
const KIND_INDEX = { extra: 0, protection: 1, voucher: 2 } as const;
/** the car settles after a crash before the cover shows up ahead */
const COVER_DELAY = 0.7;
const COVER_CHECK = 0.4;
/** cover token ids (loadout entries), far away from the run's own ids */
const COVER_TOKEN_BASE = 2000;
/** an insurance offer stays on the road this long (urgency), free claims do not expire */
const OFFER_SECONDS = 10;
/** the token blinks for the last seconds */
const OFFER_BLINK = 3;
/** proximity range (m) to show the [I] Info prompt when approaching an item */
const INSPECT_RANGE = 26;
/** hysteresis keep range (m) for the already-focused item so the prompt/card does not flicker */
const INSPECT_KEEP_RANGE = 32;

/** What the engine knows about the car you drive (for the damage cover) */
export interface UpsellCarState {
  fwdX: number;
  fwdZ: number;
  speed: number;
  condition: VehicleConditionSnapshot;
}

interface CoverOffer {
  /** catalog item the token shows (protection package) */
  def: UpsellItemDef;
  /** already insured enough: the token is a free claim, nothing is added to the booking */
  claim: boolean;
  /** repair the damage now, or (after a total loss) insure the next crash */
  mode: 'repair' | 'nextTime';
  title: string;
  sub: string;
}

/** Outcome of an option booked or removed by voice */
export interface VoiceUpsellResult {
  ok: boolean;
  def?: UpsellItemDef;
  /** why it was refused (smart booking rules), HUD wording */
  reason?: string;
  /** weaker options this one replaced */
  replaced?: UpsellItemDef[];
}

/**
 * Glue between the 3D upgrade run, the per-car loadout store (SIXT MCP) and the HUD:
 * the run only exists while you drive, pickups go into the car you sit in, the minimap
 * gets a route to the next upgrades.
 */
export class UpsellController {
  public readonly run: UpsellRun;
  private readonly map: GameMap;
  private readonly audio: GameAudio;
  private readonly toast: (title: string, text: string, seconds?: number) => void;
  private vehicle: VehicleConfig | null = null;
  private feed: Array<UpsellFeedItem & { until: number }> = [];
  private feedSeq = 0;
  private time = 0;
  private route: number[] | null = null;
  private routeTimer = 0;
  private lastRouteFrom: { x: number; z: number } | null = null;
  private approachCache: { key: string; pts: number[] | null } | null = null;
  private onRun = false;
  private inItemDrive = false;
  private itemDriveCompleted = false;
  private finishedShown = false;
  /** the car has really driven the run (non-gate fallback) */
  private armed = false;
  /** armed to trigger the Siegestor finish gate from EITHER direction (front or back) once outside the gate */
  private gateArmed = false;
  private finishSeq = 0;
  private voiceSeq = 0;
  private readonly carForward = new THREE.Vector3();
  private finishInfo: { seq: number; count: number; until: number } | null = null;
  private markers: number[] = [];
  private remainingCount = 0;
  private readonly repair: () => void;
  /* damage cover: a protection token on the road ahead while the car is damaged */
  private coverOffer: CoverOffer | null = null;
  private coverPlaced = false;
  private coverSeq = 0;
  private coverTimer = 0;
  private damagedFor = 0;
  private lastCoverMove = -10;
  private placedFrom = { x: 0, z: 0 };
  /** the token is in front of the car (HUD: "ahead" / "behind") */
  private coverAhead = true;
  private coverCost = 0;
  private coverDist = 0;
  private coverDone: { seq: number; title: string; saved: number; mode: CoverOffer['mode']; until: number } | null = null;
  /** total losses seen per car (repair estimate), until the car is replaced */
  private readonly wrecks = new Map<string, number>();
  private wreckInfo: { cost: number; offer: CoverOffer | null } | null = null;
  private nextTime: { cost: number } | null = null;
  /** the running offer runs out at this time */
  private coverUntil = 0;
  /** offer ran out: no new one until the car takes more damage (condition below this) */
  private declinedAt: number | null = null;
  /** closest upgrade token in proximity range (press [I] for MCP info) */
  private nearby: NearbyUpsellItem | null = null;
  private readonly unsubscribe: () => void;

  constructor(
    scene: THREE.Scene,
    map: GameMap,
    physics: PhysicsWorld,
    audio: GameAudio,
    toast: (title: string, text: string, seconds?: number) => void,
    repair: () => void
  ) {
    this.map = map;
    this.audio = audio;
    this.toast = toast;
    this.repair = repair;
    this.run = new UpsellRun(scene, map.upsellRun!, physics);
    this.unsubscribe = upsellStore.subscribe(() => this.refreshTokens());
  }

  /** Shows every token once so their shaders compile behind the loading screen */
  public beginPrewarm(): THREE.Object3D {
    this.run.showAllForPrewarm(fallbackCatalog());
    return this.run.group;
  }

  public endPrewarm(): void {
    this.run.setCatalog(fallbackCatalog(), () => true);
    this.run.setActive(false);
  }

  public setVehicle(vehicle: VehicleConfig | null, initialCarPos?: THREE.Vector3 | null): void {
    this.vehicle = vehicle;
    this.route = null;
    this.lastRouteFrom = null;
    this.approachCache = null;
    this.routeTimer = ROUTE_INTERVAL;
    this.finishedShown = false;
    this.onRun = false;
    this.inItemDrive = false;
    this.itemDriveCompleted = false;
    this.remainingCount = 0;
    this.armed = false;
    this.gateArmed = false;
    this.clearCover();
    this.coverDone = null;
    this.wreckInfo = null;
    this.nextTime = null;
    this.declinedAt = null;
    this.nearby = null;
    this.run.focusedTokenId = null;
    this.run.setActive(vehicle !== null);
    if (vehicle) {
      void upsellStore.prepare(vehicle.id);
    }
    this.refreshTokens();
    if (vehicle && initialCarPos) {
      this.syncZoneState(initialCarPos.x, initialCarPos.z);
    }
  }

  private refreshTokens(): void {
    const v = this.vehicle;
    if (!v) {
      this.run.setCatalog(new Map(), () => true);
      this.remainingCount = 0;
      return;
    }
    this.run.setCatalog(
      upsellStore.getCatalog(v.id),
      (id, key) => upsellStore.isCollected(v.id, id) || upsellStore.isCovered(v.id, key)
    );
    this.remainingCount = this.run.remaining().length;
    this.routeTimer = ROUTE_INTERVAL;
  }

  /**
   * Synchronizes the invisible Item Drive box state from the car's world position:
   * - Inside the Item Box (Start Gate -> End Gate): Level 3 (inItemDrive = true)
   * - Past the End Gate into the north finish corridor: marks Item Drive completed (Level 4)
   * - Leaving the Item Box before the End Gate (backing out or turning onto a side street):
   *   immediately drops back to Level 2 because inItemDrive is purely geometric.
   */
  private syncZoneState(x: number, z: number): { s: number; onRun: boolean } {
    const loc = this.run.locate(x, z);
    this.onRun = loc.onRun;
    const inBox = this.run.isInItemBox(x, z);
    const pastEnd = this.run.isPastItemBoxEnd(x, z);
    this.inItemDrive = inBox;
    if (pastEnd) {
      this.itemDriveCompleted = true;
    }
    return loc;
  }

  private getTotalCount(): number {
    const v = this.vehicle;
    if (!v) return 0;
    const cat = upsellStore.getCatalog(v.id);
    return this.run.tokens.filter(
      (t) => !t.secret && cat.has(t.key) && (t.available || upsellStore.isCollected(v.id, t.id))
    ).length;
  }

  private isAllItemsCollected(): boolean {
    return this.getTotalCount() > 0 && this.remainingCount === 0;
  }

  /** Q while driving: drop the latest upgrade (its token returns to the road) */
  public dropLast(): void {
    const v = this.vehicle;
    if (!v) return;
    const def = upsellStore.discardLast(v.id);
    if (def) {
      this.pushFeed({ icon: def.key, kind: def.kind, title: def.title, detail: 'DROPPED', tone: 'drop' });
      this.audio.pickup('reject');
    } else {
      this.pushFeed({ icon: 'none', kind: 'extra', title: 'No upgrades', detail: 'NOTHING TO DROP', tone: 'reject' });
    }
  }

  private pushFeed(item: Omit<UpsellFeedItem, 'id'>): void {
    this.feed.push({ ...item, id: ++this.feedSeq, until: this.time + FEED_SECONDS });
    if (this.feed.length > 3) this.feed.shift();
  }

  /**
   * Cara (voice concierge) books an option for the car you sit in: it goes straight into the
   * loadout (and from there into the SIXT MCP draft), a token appears ahead and the car drives
   * through it.
   */
  public addByVoice(key: string): VoiceUpsellResult {
    const v = this.vehicle;
    if (!v) return { ok: false, reason: 'NOT IN A CAR' };
    const def = upsellStore.getDef(v.id, key);
    if (!def) return { ok: false, reason: 'NOT OFFERED FOR THIS CAR' };
    // takes the option's token off the road when one is still there
    const roadToken = this.run.tokens.find((t) => t.key === key && !upsellStore.isCollected(v.id, t.id));
    const res = upsellStore.collect(v, roadToken?.id ?? 20000 + ++this.voiceSeq, key);
    if (!res) return { ok: false, def, reason: 'NOT OFFERED FOR THIS CAR' };
    if (!res.ok) {
      this.audio.pickup('reject');
      this.pushFeed({ icon: def.key, kind: def.kind, title: def.title, detail: res.reason, tone: 'reject' });
      return { ok: false, def, reason: res.reason };
    }
    const detail = `CARA · ${(res.note ?? shortPrice(def)).toUpperCase()}`;
    this.run.flyThrough(def, () => {
      this.audio.pickup(def.kind);
      this.pushFeed({ icon: def.key, kind: def.kind, title: def.title, detail, tone: 'add' });
    });
    return { ok: true, def, replaced: res.replaced };
  }

  /** Cara takes an option off the booking again (the latest one of that kind) */
  public removeByVoice(key: string): VoiceUpsellResult {
    const v = this.vehicle;
    if (!v) return { ok: false, reason: 'NOT IN A CAR' };
    const entry = [...upsellStore.getLoadout(v.id).entries].reverse().find((e) => e.key === key);
    const def = entry ? upsellStore.discard(v.id, entry.tokenId) : null;
    if (!def) return { ok: false, def: upsellStore.getDef(v.id, key), reason: 'NOT ON THE BOOKING' };
    this.audio.pickup('reject');
    this.pushFeed({ icon: def.key, kind: def.kind, title: def.title, detail: 'CARA · REMOVED', tone: 'drop' });
    return { ok: true, def };
  }

  public update(dt: number, camera: THREE.Camera, carPos: THREE.Vector3 | null, car: UpsellCarState | null = null): void {
    this.time += dt;
    this.feed = this.feed.filter((f) => f.until > this.time);
    if (this.coverDone && this.time > this.coverDone.until) this.coverDone = null;
    const v = this.vehicle;
    const pickups = this.run.update(dt, camera, v ? carPos : null, car ? this.carForward.set(car.fwdX, 0, car.fwdZ) : null);
    if (!v || !carPos) return;

    for (const { token } of pickups) {
      if (token === this.run.cover) {
        this.collectCover(v);
        continue;
      }
      const res = upsellStore.collect(v, token.id, token.key);
      if (!res) continue;
      if (res.ok) {
        this.run.collect(token);
        this.audio.pickup(res.def.kind);
        const detail = token.secret ? `SECRET FOUND · ${shortPrice(res.def).toUpperCase()}` : (res.note ?? shortPrice(res.def).toUpperCase());
        this.pushFeed({ icon: res.def.key, kind: res.def.kind, title: res.def.title, detail, tone: 'add' });
      } else {
        this.run.reject(token);
        this.audio.pickup('reject');
        this.pushFeed({ icon: res.def.key, kind: res.def.kind, title: res.def.title, detail: res.reason, tone: 'reject' });
      }
    }

    const loc = this.syncZoneState(carPos.x, carPos.z);
    const fg = this.map.upsellRun?.finishGate;
    if (fg) {
      // Allow entering the Siegestor finish gate cleanly from EITHER the front (south) OR the back (north)!
      const dx = carPos.x - fg.x;
      const dz = carPos.z - fg.z;
      const sinY = Math.sin(fg.yaw);
      const cosY = Math.cos(fg.yaw);
      const localX = dx * cosY - dz * sinY;
      const localZ = dx * sinY + dz * cosY;
      const inGate = Math.abs(localX) <= fg.width * 0.5 + 1.4 && Math.abs(localZ) <= fg.depth * 0.5 + 1.8;
      if (Math.hypot(dx, dz) > 18) {
        this.gateArmed = true;
        this.finishedShown = false;
      }
      if (inGate && this.gateArmed && !this.finishedShown) {
        this.finishedShown = true;
        this.gateArmed = false;
        const count = upsellStore.getLoadout(v.id).entries.length;
        this.finishInfo = { seq: ++this.finishSeq, count, until: this.time + 4 };
        this.audio.pickup('protection');
      }
    } else {
      if (loc.onRun && loc.s > this.run.startS && loc.s < this.run.endS - 30) this.armed = true;
      // crossed the finish line: the HUD fades out and the booking opens (App)
      if (loc.onRun && loc.s > this.run.endS && !this.finishedShown && this.armed) {
        this.finishedShown = true;
        this.armed = false;
        const count = upsellStore.getLoadout(v.id).entries.length;
        this.finishInfo = { seq: ++this.finishSeq, count, until: this.time + 4 };
        this.audio.pickup('protection');
      }
      if (loc.s < this.run.startS) this.finishedShown = false;
    }
    if (this.finishInfo && this.time > this.finishInfo.until) this.finishInfo = null;

    if (car) this.updateCover(dt, v, carPos, car);
    this.updateNearby(v, carPos, car);

    this.routeTimer += dt;
    if (this.routeTimer >= ROUTE_INTERVAL) {
      this.routeTimer = 0;
      this.updateRoute(carPos.x, carPos.z, loc);
    }
  }

  private updateRoute(x: number, z: number, loc: { s: number; onRun: boolean }): void {
    const rem = this.run.remaining();
    const m: number[] = [];
    for (const t of rem) m.push(t.x, t.z, KIND_INDEX[upsellStore.getDef(this.vehicle!.id, t.key)?.kind ?? 'extra']);
    const c = this.run.cover;
    if (this.coverPlaced && c.state === 'idle') m.push(c.x, c.z, KIND_INDEX.protection);
    this.markers = m;
    this.remainingCount = rem.length;
    // Level 4: once past the Item Drive (and not currently back inside the Item Box) or all items collected, guide straight to the Siegestor finish line
    // same phase logic as the car's dashboard navi (getDashboardNaviTarget) so both always agree
    const fgate = this.map.upsellRun?.finishGate;
    const finishPhase = (this.isAllItemsCollected() || (this.itemDriveCompleted && !this.inItemDrive)) && !!fgate;
    if (!finishPhase && this.inItemDrive) {
      const ep = this.run.itemDriveEndPlane;
      this.route = loc.onRun && loc.s < this.run.endS ? this.run.pathBetween(loc.s, this.run.endS) : [x, z, ep.x, ep.z];
      return;
    }
    if (finishPhase || !rem.length) {
      if (loc.onRun && loc.s < this.run.endS) {
        this.route = this.run.pathBetween(loc.s, this.run.endS);
      } else if (this.map.upsellRun?.finishGate) {
        const fg = this.map.upsellRun.finishGate;
        const approach = this.map.findRoute?.(x, z, fg.x, fg.z) ?? null;
        this.route = approach ? [x, z, ...approach] : [x, z, fg.x, fg.z];
      } else {
        this.route = null;
      }
      return;
    }
    const last = rem[rem.length - 1];
    if (loc.onRun) {
      const ahead = rem.some((t) => t.s > loc.s);
      if (ahead) {
        this.route = this.run.pathBetween(loc.s, last.s);
        return;
      }
    }
    // drive to the start arch, then along the run to the last upgrade still on the road
    const entry = this.run.entry();
    const moved = this.lastRouteFrom ? Math.hypot(x - this.lastRouteFrom.x, z - this.lastRouteFrom.z) : Infinity;
    const key = `${rem.length}:${last.id}`;
    if (moved > 10 || !this.approachCache || this.approachCache.key !== key) {
      this.lastRouteFrom = { x, z };
      const approach = this.map.findRoute?.(x, z, entry.x, entry.z) ?? null;
      const along = this.run.pathBetween(Math.max(0, this.run.startS - 12), last.s);
      // start the line at the car itself, not at the nearest road point
      this.approachCache = { key, pts: approach ? [x, z, ...approach, ...along] : [x, z, entry.x, entry.z, ...along] };
    }
    this.route = this.approachCache.pts;
  }

  public snapshot(): UpsellHud | null {
    if (!this.vehicle) return null;
    return {
      route: this.route,
      markers: this.markers,
      onRun: this.onRun,
      inItemDrive: this.inItemDrive,
      itemDriveCompleted: this.itemDriveCompleted,
      remaining: this.remainingCount,
      // options the car already has in a better form (not collected here) drop out of the count
      total: this.getTotalCount(),
      feed: this.feed.map(({ until: _u, ...f }) => f),
      finish: this.finishInfo ? { seq: this.finishInfo.seq, count: this.finishInfo.count } : null,
      cover: this.coverSnapshot(),
      nearby: this.nearby,
    };
  }

  /**
   * Finds the best nearby road upgrade to target for [I] Info:
   * triggers within 26 m ahead (32 m hysteresis for the current target), favoring items directly
   * in front of the car and in its current lane so paired items switch cleanly as you steer.
   */
  private updateNearby(v: VehicleConfig, carPos: THREE.Vector3, car: UpsellCarState | null): void {
    const cat = upsellStore.getCatalog(v.id);
    const prevId = this.nearby?.tokenId ?? null;
    const fwdX = car?.fwdX ?? 0;
    const fwdZ = car?.fwdZ ?? 1;

    let best: NearbyUpsellItem | null = null;
    let bestScore = Infinity;

    const consider = (tk: (typeof this.run.tokens)[number], isCover: boolean) => {
      if (!tk.available || tk.state !== 'idle') return;
      if (!cat.has(tk.key)) return;
      const dx = tk.x - carPos.x;
      const dz = tk.z - carPos.z;
      const dist = Math.hypot(dx, dz);
      const isCurrent = tk.id === prevId;
      const maxRange = isCurrent ? INSPECT_KEEP_RANGE : INSPECT_RANGE;
      if (dist > maxRange) return;

      const along = car ? dx * fwdX + dz * fwdZ : dist;
      const minAlong = isCurrent ? -12 : -5;
      if (along < minAlong) return;

      const lat = car ? Math.abs(-dx * fwdZ + dz * fwdX) : 0;
      const score = dist + lat * 0.85 + (along < 0 ? 10 : 0) - (isCurrent ? 2.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = {
          tokenId: tk.id,
          key: tk.key,
          dist: Math.round(dist),
          isCover,
          ahead: along >= -1.5,
        };
      }
    };

    for (const tk of this.run.tokens) consider(tk, false);
    if (this.coverPlaced) consider(this.run.cover, true);

    this.nearby = best;
    this.run.focusedTokenId = best ? (best as NearbyUpsellItem).tokenId : null;
  }

  /**
   * Live navigation target for the in-car dashboard compass screen:
   * - Level 2 (before Item Drive): points straight to the Item Drive Start Gate ("ITEM DRIVE")
   * - Level 3 (inside the invisible Item Box): points straight along Ludwigstraße to the End Gate ("ITEM DRIVE END")
   * - Level 4 (completed Item Drive or all items collected): points straight to the Siegestor Finish Line ("FINISH LINE")
   */
  public getDashboardNaviTarget(carX: number, carZ: number): {
    label: string;
    targetX: number;
    targetZ: number;
    phase: 'approach' | 'drive' | 'finish';
  } {
    const fg = this.map.upsellRun?.finishGate;
    if ((this.isAllItemsCollected() || (this.itemDriveCompleted && !this.inItemDrive)) && fg) {
      return { label: 'FINISH LINE', targetX: fg.x, targetZ: fg.z, phase: 'finish' };
    }
    if (this.inItemDrive) {
      const ep = this.run.itemDriveEndPlane;
      return { label: 'ITEM DRIVE END', targetX: ep.x, targetZ: ep.z, phase: 'drive' };
    }
    void carX;
    void carZ;
    const entry = this.run.entry();
    return { label: 'ITEM DRIVE', targetX: entry.x, targetZ: entry.z, phase: 'approach' };
  }

  /* ------------------------------------------------------------ damage cover */

  /**
   * Any damage on the car you drive: a protection package floats on the road ahead (wherever you
   * are). Driving through it books the package and repairs the car. Already insured enough: the
   * token is a free claim instead. After a total loss (car replaced with [F]) the token offers
   * All Inclusive "for next time".
   */
  private updateCover(dt: number, v: VehicleConfig, carPos: THREE.Vector3, car: UpsellCarState): void {
    const cond = car.condition;
    if (cond.isWrecked) {
      // total loss: no token (the car cannot drive), the card shows what it costs
      const cost = Math.max(this.wrecks.get(v.id) ?? 0, cond.estimatedRepairCostEur);
      this.wrecks.set(v.id, cost);
      this.nextTime = null;
      if (this.coverOffer) this.clearCover();
      this.wreckInfo = { cost, offer: this.pickCoverOffer(v, cond, 'nextTime') };
      return;
    }
    this.wreckInfo = null;
    const wreckCost = this.wrecks.get(v.id);
    if (wreckCost !== undefined) {
      // replaced / repaired after the total loss: insure the next one
      this.wrecks.delete(v.id);
      this.nextTime = { cost: wreckCost };
      this.declinedAt = null;
    }

    // the offer ran out: the token vanishes, the next crash brings a new one
    if (this.coverOffer && !this.coverOffer.claim && this.coverPlaced && this.time > this.coverUntil) {
      const o = this.coverOffer;
      this.clearCover();
      this.run.coverBlink = 0;
      if (o.mode === 'nextTime') this.nextTime = null;
      else this.declinedAt = cond.conditionPercent;
      this.pushFeed({ icon: o.def.key, kind: 'protection', title: o.def.title, detail: 'OFFER EXPIRED', tone: 'drop' });
      this.audio.pickup('reject');
    }

    const damaged = cond.stage !== 'pristine' && cond.conditionPercent < 99.5;
    if (!damaged) this.declinedAt = null;
    const declined = this.declinedAt !== null && cond.conditionPercent > this.declinedAt - 3;
    const mode: CoverOffer['mode'] | null = damaged && !declined ? 'repair' : !damaged && this.nextTime ? 'nextTime' : null;
    let offer = mode ? this.pickCoverOffer(v, cond, mode) : null;
    // a free claim never runs out; after a declined offer only claims come back
    if (offer && declined && !offer.claim) offer = null;
    if (!mode || !offer) {
      this.damagedFor = 0;
      if (mode === 'nextTime') this.nextTime = null; // already All Inclusive
      if (this.coverOffer) this.clearCover();
      return;
    }
    this.damagedFor += dt;
    this.coverCost = mode === 'repair' ? cond.estimatedRepairCostEur : this.nextTime!.cost;
    const c = this.run.cover;
    if (this.coverPlaced) {
      this.coverDist = Math.hypot(c.x - carPos.x, c.z - carPos.z);
      this.coverAhead = (c.x - carPos.x) * car.fwdX + (c.z - carPos.z) * car.fwdZ > -3;
    }
    this.run.coverBlink = this.coverPlaced && !offer.claim && this.coverUntil - this.time < OFFER_BLINK ? 1 : 0;
    if (this.damagedFor < COVER_DELAY) return;
    this.coverTimer -= dt;
    if (this.coverTimer > 0 && this.coverPlaced) return;
    this.coverTimer = COVER_CHECK;

    const changed =
      !this.coverOffer || this.coverOffer.def.key !== offer.def.key || this.coverOffer.claim !== offer.claim || this.coverOffer.mode !== offer.mode;
    const fresh = !this.coverOffer;
    // a new offer (or a bigger package after another crash) restarts the clock
    if (fresh || changed) this.coverUntil = this.time + OFFER_SECONDS;
    this.coverOffer = offer;

    // (re)place it ahead: first time, missed (behind the car) or left far behind
    let place = !this.coverPlaced || c.state === 'hidden';
    if (!place && c.state === 'idle') {
      const dx = c.x - carPos.x;
      const dz = c.z - carPos.z;
      const d = Math.hypot(dx, dz);
      const ahead = dx * car.fwdX + dz * car.fwdZ;
      // missed it: only once the car has really driven on (a token placed behind at a dead end stays)
      const drove = Math.hypot(carPos.x - this.placedFrom.x, carPos.z - this.placedFrom.z) > 25;
      const behind = ahead < -8 && d > 14;
      // turned around without driving on: move it only if there is a street spot in front now
      const turned = behind && !drove && this.time - this.lastCoverMove > 2.5;
      if (d > 170 || (behind && drove) || turned) place = this.time - this.lastCoverMove > 1.2;
    }
    if (place) {
      const p = this.coverSpot(carPos, car);
      if (!p) return;
      const inFront = (p.x - carPos.x) * car.fwdX + (p.z - carPos.z) * car.fwdZ > 0;
      if (this.coverPlaced && c.state === 'idle' && !inFront && Math.hypot(c.x - carPos.x, c.z - carPos.z) <= 170) {
        this.lastCoverMove = this.time;
        return;
      }
      this.run.placeCover(offer.def, p.x, p.z, offer.sub, offer.title);
      this.coverPlaced = true;
      this.lastCoverMove = this.time;
      this.placedFrom = { x: carPos.x, z: carPos.z };
      this.coverDist = Math.hypot(p.x - carPos.x, p.z - carPos.z);
      if (fresh) this.audio.pickup('alert');
    } else if (changed && c.state === 'idle') {
      this.run.placeCover(offer.def, c.x, c.z, offer.sub, offer.title);
    }
    if (changed) this.routeTimer = ROUTE_INTERVAL;
  }

  /**
   * Where the token goes: always on a street of the map. Down the road in drive direction; where
   * that road ends at the map edge, back the other way; off the streets: the nearest street.
   */
  private coverSpot(carPos: THREE.Vector3, car: UpsellCarState): { x: number; z: number } | null {
    const ahead = this.map.roadPointAhead;
    if (!ahead) return null;
    const dist = Math.min(75, Math.max(38, car.speed * 2.3));
    const along = (p: { x: number; z: number } | null) => (p ? (p.x - carPos.x) * car.fwdX + (p.z - carPos.z) * car.fwdZ : -Infinity);
    const fwd = ahead.call(this.map, carPos.x, carPos.z, car.fwdX, car.fwdZ, dist, 260);
    if (fwd && along(fwd) >= 12) return fwd;
    const back = ahead.call(this.map, carPos.x, carPos.z, -car.fwdX, -car.fwdZ, Math.min(dist, 45), 260);
    // the better of the two (a dead end right in front still beats a point behind the car)
    if (fwd && back) return Math.hypot(fwd.x - carPos.x, fwd.z - carPos.z) >= 18 ? fwd : back;
    return fwd ?? back;
  }

  /**
   * repair: small dents -> Smart, heavy damage -> All Inclusive, insured enough -> free claim.
   * nextTime (after a total loss): the best package above what the car has, null when it has it all.
   */
  private pickCoverOffer(v: VehicleConfig, cond: VehicleConditionSnapshot, mode: CoverOffer['mode']): CoverOffer | null {
    const cat = upsellStore.getCatalog(v.id);
    const held = upsellStore.getItems(v.id).find((i) => i.def.tier)?.def;
    const heldTier = held?.tier ?? 0;
    const need = mode === 'nextTime' || cond.conditionPercent < 60 ? 3 : 2;
    if (heldTier < need) {
      const order = [need, 3, 2, 1].filter((t, i, a) => t > heldTier && a.indexOf(t) === i);
      for (const t of order) {
        const def = cat.get(`pkg:${t}`);
        if (!def) continue;
        const sub = mode === 'repair' ? 'FIXES DAMAGE' : 'NEXT CRASH €0';
        return { def, claim: false, mode, title: def.title, sub: `${sub} · ${shortPrice(def).toUpperCase()}` };
      }
    }
    if (mode === 'nextTime') return null;
    const def = held ?? cat.get('pkg:2') ?? fallbackCatalog().get('pkg:2')!;
    return {
      def,
      claim: true,
      mode,
      title: 'Claim repair',
      sub: 'COVERED · €0',
    };
  }

  private collectCover(v: VehicleConfig): void {
    const offer = this.coverOffer;
    if (!offer) return;
    const saved = this.coverCost;
    let title = offer.title;
    let detail = offer.mode === 'repair' ? 'REPAIRED · €0' : 'NEXT CRASH €0';
    if (!offer.claim) {
      const res = upsellStore.collect(v, COVER_TOKEN_BASE + ++this.coverSeq, offer.def.key);
      if (res?.ok) {
        detail = offer.mode === 'repair' ? 'DAMAGE COVERED' : 'NEXT CRASH €0';
      } else if (offer.mode === 'repair') {
        title = 'Claim repair';
      }
    }
    this.run.collect(this.run.cover);
    this.run.coverBlink = 0;
    this.audio.pickup('protection');
    if (offer.mode === 'repair') this.repair();
    this.pushFeed({ icon: offer.def.key, kind: 'protection', title, detail, tone: 'add' });
    this.coverDone = {
      seq: ++this.coverSeq,
      title: offer.claim ? 'Claim repaired' : offer.def.title,
      saved,
      mode: offer.mode,
      until: this.time + 3.2,
    };
    if (offer.mode === 'nextTime') this.nextTime = null;
    this.coverOffer = null;
    this.coverPlaced = false;
    this.damagedFor = 0;
    this.routeTimer = ROUTE_INTERVAL;
  }

  private clearCover(): void {
    this.run.hideCover();
    this.coverOffer = null;
    this.coverPlaced = false;
    this.damagedFor = 0;
  }

  private coverSnapshot(): UpsellCover | null {
    const base = { seq: this.coverSeq, price: null, dist: 0, ahead: true, claim: false, icon: 'pkg:3', left: null, total: OFFER_SECONDS };
    if (this.coverDone) {
      const d = this.coverDone;
      return { ...base, state: 'done', seq: d.seq, reason: d.mode, title: d.title, cost: d.saved };
    }
    const w = this.wreckInfo;
    if (w) {
      // offer null: the car already has the top package, the total loss is covered
      return {
        ...base,
        state: 'wreck',
        reason: 'nextTime',
        title: w.offer?.def.title ?? 'All Inclusive',
        cost: w.cost,
        price: w.offer ? shortPrice(w.offer.def) : null,
        claim: !w.offer,
        icon: w.offer?.def.key ?? 'pkg:3',
      };
    }
    const o = this.coverOffer;
    if (!o || !this.coverPlaced) return null;
    return {
      state: 'offer',
      reason: o.mode,
      seq: this.coverSeq,
      title: o.def.title,
      cost: this.coverCost,
      left: o.claim ? null : Math.max(0, this.coverUntil - this.time),
      total: OFFER_SECONDS,
      price: o.claim ? null : shortPrice(o.def),
      dist: Math.round(this.coverDist),
      ahead: this.coverAhead,
      claim: o.claim,
      icon: o.def.key,
    };
  }

  public dispose(): void {
    this.unsubscribe();
    this.run.dispose();
  }
}

function euro(v: number): string {
  return `€${Math.round(v).toLocaleString('de-DE')}`;
}
