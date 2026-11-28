import * as THREE from 'three';
import type { GameAudio } from '../audio/GameAudio';
import type { PhysicsWorld } from '../engine/PhysicsWorld';
import { NO_PROTECTION_KEY } from './insuranceGateData';
import { InsurancePickerRequest, NearbyUpsellItem, UpsellCover, UpsellFeedItem, UpsellHud, VehicleConfig } from '../types/game';
import type { VehicleConditionSnapshot } from '../types/damage';
import type { GameMap } from '../world/GameMap';
import { UpsellItemDef, crashCostWithProtection, fallbackCatalog, shortPrice } from './upsellCatalog';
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
/** an insurance offer stays on the road this long */
const OFFER_SECONDS = 12;
/** how long the green "€0 covered" top notice stays visible (no blue bubble spawned) */
const COVERED_NOTICE_SECONDS = 4;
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
  private readonly physics: PhysicsWorld;
  private readonly audio: GameAudio;
  private readonly toast: (title: string, text: string, seconds?: number) => void;
  private readonly coverRayOrigin = new THREE.Vector3();
  private readonly coverRayDir = new THREE.Vector3();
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
  private insurancePointCompleted = false;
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
  private coverCurrentCost = 0;
  private coverDist = 0;
  private lastConditionPercent = 100;
  private pickerSeq = 0;
  private insurancePicker: InsurancePickerRequest | null = null;
  /** total losses seen per car (repair estimate), until the car is replaced */
  private readonly wrecks = new Map<string, number>();
  private wreckCostEur: number | null = null;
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
    this.physics = physics;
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
    this.insurancePointCompleted = false;
    this.remainingCount = 0;
    this.armed = false;
    this.gateArmed = false;
    this.clearCover();
    this.wreckCostEur = null;
    this.nextTime = null;
    this.declinedAt = null;
    this.insurancePicker = null;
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
      this.run.hideInsurancePoint();
      this.remainingCount = 0;
      return;
    }
    const cat = upsellStore.getCatalog(v.id);
    this.run.setCatalog(
      cat,
      (id, key) => upsellStore.isCollected(v.id, id) || upsellStore.isCovered(v.id, key)
    );
    const ipDef = cat.get('pkg:3') ?? cat.get('pkg:2') ?? cat.get('pkg:1') ?? fallbackCatalog().get('pkg:3')!;
    this.run.showInsurancePoint(ipDef);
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
    const v = this.vehicle;
    const pickups = this.run.update(dt, camera, v ? carPos : null, car ? this.carForward.set(car.fwdX, 0, car.fwdZ) : null);
    if (!v || !carPos) return;

    for (const { token } of pickups) {
      if (token === this.run.cover) {
        this.collectCover(v);
        continue;
      }
      if (token === this.run.insurancePoint) {
        this.collectInsurancePoint(car);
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
    // If the player steered around the Insurance Point and drove well past it toward Siegestor, advance to Level 5
    if (this.itemDriveCompleted && !this.insurancePointCompleted && loc.onRun && loc.s > this.run.insurancePointS + 26) {
      this.insurancePointCompleted = true;
      this.routeTimer = ROUTE_INTERVAL;
    }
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
    if (this.coverPlaced && !this.coverOffer?.claim && c.state === 'idle') m.push(c.x, c.z, KIND_INDEX.protection);
    const ip = this.run.insurancePoint;
    if (ip.state === 'idle') m.push(ip.x, ip.z, KIND_INDEX.protection);
    this.markers = m;
    this.remainingCount = rem.length;
    // same phase logic as the car's dashboard navi (getDashboardNaviTarget) so both always agree
    const pastItemDrive = this.isAllItemsCollected() || (this.itemDriveCompleted && !this.inItemDrive);
    if (!pastItemDrive && this.inItemDrive) {
      const ep = this.run.itemDriveEndPlane;
      this.route = loc.onRun && loc.s < this.run.endS ? this.run.pathBetween(loc.s, this.run.endS) : [x, z, ep.x, ep.z];
      return;
    }
    // Level 4 (Insurance Point) & Level 5 (Siegestor Finish Line) once past the Item Drive or all items collected
    if (pastItemDrive || !rem.length) {
      if (!this.insurancePointCompleted) {
        if (loc.onRun && loc.s < this.run.insurancePointS) {
          this.route = this.run.pathBetween(loc.s, this.run.insurancePointS);
        } else {
          const approach = this.map.findRoute?.(x, z, ip.x, ip.z) ?? null;
          this.route = approach ? [x, z, ...approach] : [x, z, ip.x, ip.z];
        }
        return;
      }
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
      insurancePointCompleted: this.insurancePointCompleted,
      remaining: this.remainingCount,
      // options the car already has in a better form (not collected here) drop out of the count
      total: this.getTotalCount(),
      feed: this.feed.map(({ until: _u, ...f }) => f),
      finish: this.finishInfo ? { seq: this.finishInfo.seq, count: this.finishInfo.count } : null,
      cover: this.coverSnapshot(),
      insurancePicker: this.insurancePicker,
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

    this.nearby = best;
    this.run.focusedTokenId = best ? (best as NearbyUpsellItem).tokenId : null;
  }

  /**
   * Live navigation target for the in-car dashboard compass screen:
   * - Level 2 (before Item Drive): points straight to the Item Drive Start Gate ("ITEM DRIVE")
   * - Level 3 (inside the invisible Item Box): points straight along Ludwigstraße to the End Gate ("ITEM DRIVE END")
   * - Level 4 (past Item Drive End, before Insurance Point): points straight to the blue Insurance Point ("INSURANCE POINT")
   * - Level 5 (past Insurance Point): points straight to the Siegestor Finish Line ("FINISH LINE")
   */
  public getDashboardNaviTarget(carX: number, carZ: number): {
    label: string;
    targetX: number;
    targetZ: number;
    phase: 'approach' | 'drive' | 'insurance' | 'finish';
  } {
    const fg = this.map.upsellRun?.finishGate;
    const pastItemDrive = this.isAllItemsCollected() || (this.itemDriveCompleted && !this.inItemDrive);
    if (pastItemDrive && !this.insurancePointCompleted) {
      const ip = this.run.insurancePoint;
      return { label: 'INSURANCE POINT', targetX: ip.x, targetZ: ip.z, phase: 'insurance' };
    }
    if (pastItemDrive && fg) {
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
    this.lastConditionPercent = cond.conditionPercent;
    if (cond.isWrecked) {
      // total loss: no token (the car cannot drive), wasted screen shows what it costs
      const cost = Math.max(this.wrecks.get(v.id) ?? 0, cond.estimatedRepairCostEur);
      this.wrecks.set(v.id, cost);
      this.nextTime = null;
      if (this.coverOffer) this.clearCover();
      this.wreckCostEur = cost;
      return;
    }
    this.wreckCostEur = null;
    const wreckCost = this.wrecks.get(v.id);
    if (wreckCost !== undefined) {
      // replaced / repaired after the total loss: offer insurance options for next time
      this.wrecks.delete(v.id);
      this.nextTime = { cost: wreckCost };
      this.declinedAt = null;
    }

    // the offer (or €0 covered notice) ran out: vanishes quietly until the next crash
    if (this.coverOffer && this.coverPlaced && this.time > this.coverUntil) {
      const o = this.coverOffer;
      this.clearCover();
      this.run.coverBlink = 0;
      if (o.mode === 'nextTime') this.nextTime = null;
      else this.declinedAt = cond.conditionPercent;
    }

    const damaged = cond.stage !== 'pristine' && cond.conditionPercent < 92 && cond.estimatedRepairCostEur > 0;
    if (!damaged) this.declinedAt = null;
    const declined = this.declinedAt !== null && cond.conditionPercent > this.declinedAt - 12;
    const mode: CoverOffer['mode'] | null = damaged && !declined ? 'repair' : !damaged && this.nextTime ? 'nextTime' : null;
    const rawCost = mode === 'repair' ? cond.estimatedRepairCostEur : mode === 'nextTime' ? this.nextTime!.cost : 0;
    const offer = mode ? this.pickCoverOffer(v, rawCost, mode) : null;
    if (!mode || !offer) {
      this.damagedFor = 0;
      if (mode === 'nextTime') this.nextTime = null; // already covered at €0
      if (this.coverOffer) this.clearCover();
      return;
    }
    this.damagedFor += dt;
    this.coverCost = rawCost;
    this.coverCurrentCost = this.currentCrashCost(v.id, rawCost);
    const c = this.run.cover;
    if (this.coverPlaced && !offer.claim) {
      const dx = c.x - carPos.x;
      const dz = c.z - carPos.z;
      this.coverDist = Math.hypot(dx, dz);
      const aheadDot = dx * car.fwdX + dz * car.fwdZ;
      this.coverAhead = aheadDot > -3;
      // Player deliberately steered past or drove away from an insurance offer: dismiss it cleanly instead of chasing them
      if (c.state === 'idle' && ((aheadDot < -8 && this.coverDist > 16) || this.coverDist > 64)) {
        this.clearCover();
        this.run.coverBlink = 0;
        if (offer.mode === 'nextTime') this.nextTime = null;
        else this.declinedAt = cond.conditionPercent;
        return;
      }
    }
    this.run.coverBlink = this.coverPlaced && !offer.claim && this.coverUntil - this.time < OFFER_BLINK ? 1 : 0;
    if (this.damagedFor < COVER_DELAY) return;
    this.coverTimer -= dt;
    if (this.coverTimer > 0 && this.coverPlaced) return;
    this.coverTimer = COVER_CHECK;

    const changed =
      !this.coverOffer || this.coverOffer.def.key !== offer.def.key || this.coverOffer.claim !== offer.claim || this.coverOffer.mode !== offer.mode;
    const fresh = !this.coverOffer;
    if (fresh || changed) {
      this.coverUntil = this.time + (offer.claim ? COVERED_NOTICE_SECONDS : OFFER_SECONDS);
    }
    this.coverOffer = offer;

    // Already covered at €0: show only the brief green top notice, never spawn a blue road bubble
    if (offer.claim) {
      this.run.hideCover();
      this.coverPlaced = true;
      if (changed) this.routeTimer = ROUTE_INTERVAL;
      return;
    }

    // Place the blue options bubble once ahead of the car
    const place = !this.coverPlaced || c.state === 'hidden';
    if (place) {
      const p = this.coverSpot(carPos, car);
      if (!p) return;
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
   * Where the token goes: close and straight ahead in the car's drive direction so driving a few
   * metres forward collects it automatically. Falls back to the nearest road point if the car is
   * nose-first against a building or water.
   */
  private coverSpot(carPos: THREE.Vector3, car: UpsellCarState): { x: number; z: number } | null {
    const targetDist = Math.min(38, Math.max(22, 20 + car.speed * 1.0));
    this.coverRayOrigin.set(carPos.x, Math.max(0.9, carPos.y + 0.9), carPos.z);
    this.coverRayDir.set(car.fwdX, 0, car.fwdZ).normalize();
    const hit = this.physics.raycastWorld(this.coverRayOrigin, this.coverRayDir, targetDist + 2.5);
    const placeDist = hit
      ? hit.distance >= 8
        ? Math.max(6.5, hit.distance - 2.2)
        : null
      : targetDist;
    if (placeDist !== null) {
      const tx = carPos.x + this.coverRayDir.x * placeDist;
      const tz = carPos.z + this.coverRayDir.z * placeDist;
      if (!this.map.isInWater(tx, 0, tz)) {
        return { x: tx, z: tz };
      }
    }
    const ahead = this.map.roadPointAhead;
    if (!ahead) return null;
    const along = (p: { x: number; z: number } | null) => (p ? (p.x - carPos.x) * car.fwdX + (p.z - carPos.z) * car.fwdZ : -Infinity);
    const fwd = ahead.call(this.map, carPos.x, carPos.z, car.fwdX, car.fwdZ, targetDist, 260);
    if (fwd && along(fwd) >= 6) return fwd;
    const back = ahead.call(this.map, carPos.x, carPos.z, -car.fwdX, -car.fwdZ, Math.min(targetDist, 18), 260);
    if (fwd && back) return Math.hypot(fwd.x - carPos.x, fwd.z - carPos.z) >= 8 ? fwd : back;
    return fwd ?? back;
  }

  private currentCrashCost(vehicleId: string, rawDamageEur: number): number {
    const { protectionTier } = upsellStore.getVisualLoadout(vehicleId);
    const heldDef =
      upsellStore.getItems(vehicleId).find((i) => i.def.tier)?.def ??
      (protectionTier > 0 ? upsellStore.getDef(vehicleId, `pkg:${protectionTier}`) : undefined);
    return crashCostWithProtection(rawDamageEur, heldDef?.deductibleText, protectionTier);
  }

  /**
   * When the current insurance still leaves out-of-pocket cost (> €0), spawns a blue
   * "Insurance options" bubble that opens the full comparison modal on pickup.
   * When already covered at €0, spawns a direct free repair claim (or nothing for nextTime).
   */
  private pickCoverOffer(v: VehicleConfig, rawDamageEur: number, mode: CoverOffer['mode']): CoverOffer | null {
    const cat = upsellStore.getCatalog(v.id);
    const { protectionTier: heldTier } = upsellStore.getVisualLoadout(v.id);
    const held =
      upsellStore.getItems(v.id).find((i) => i.def.tier)?.def ??
      (heldTier > 0 ? cat.get(`pkg:${heldTier}`) : undefined);
    const currentCost = crashCostWithProtection(rawDamageEur, held?.deductibleText, heldTier);

    if (currentCost > 0) {
      const hasBetter = [1, 2, 3].some((t) => t > heldTier && cat.has(`pkg:${t}`));
      if (hasBetter) {
        const iconDef = cat.get('pkg:3') ?? cat.get('pkg:2') ?? cat.get('pkg:1') ?? fallbackCatalog().get('pkg:2')!;
        return {
          def: iconDef,
          claim: false,
          mode,
          title: 'Insurance options',
          sub: mode === 'repair' ? 'COMPARE & REPAIR' : 'CHECK OPTIONS',
        };
      }
    }

    if (mode === 'nextTime') return null;
    const def = held ?? cat.get('pkg:2') ?? fallbackCatalog().get('pkg:2')!;
    return {
      def,
      claim: true,
      mode,
      title: 'Free repair',
      sub: 'COVERED · €0',
    };
  }

  private collectCover(v: VehicleConfig): void {
    const offer = this.coverOffer;
    if (!offer) return;
    const saved = this.coverCost;
    this.run.collect(this.run.cover);
    this.run.coverBlink = 0;
    this.audio.pickup('protection');

    if (!offer.claim) {
      // Open the full insurance comparison modal so the player can review all packages in peace
      if (offer.mode === 'nextTime') this.nextTime = null;
      else this.declinedAt = this.lastConditionPercent;
      this.coverOffer = null;
      this.coverPlaced = false;
      this.damagedFor = 0;
      this.routeTimer = ROUTE_INTERVAL;
      this.insurancePicker = {
        seq: ++this.pickerSeq,
        rawDamageEur: saved,
        mode: offer.mode,
      };
      return;
    }

    if (offer.mode === 'repair') this.repair();
    this.pushFeed({ icon: offer.def.key, kind: 'protection', title: 'Free repair', detail: 'REPAIRED · €0', tone: 'add' });
    if (offer.mode === 'nextTime') this.nextTime = null;
    this.coverOffer = null;
    this.coverPlaced = false;
    this.damagedFor = 0;
    this.routeTimer = ROUTE_INTERVAL;
  }

  private collectInsurancePoint(car: UpsellCarState | null): void {
    // Keep the Insurance Point permanently on the boulevard so the player can return anytime
    this.run.pulseInsurancePoint();
    this.audio.pickup('protection');
    this.insurancePointCompleted = true;
    this.itemDriveCompleted = true;
    this.clearCover();
    this.routeTimer = ROUTE_INTERVAL;
    this.insurancePicker = {
      seq: ++this.pickerSeq,
      rawDamageEur: car?.condition.estimatedRepairCostEur ?? 0,
      mode: 'checkpoint',
    };
  }

  /** Called when the player selects a protection package inside the Insurance Options modal */
  public applyInsuranceChoice(
    pkgKey: string,
    mode: 'repair' | 'nextTime' | 'checkpoint',
    rawDamageEur: number
  ): void {
    const v = this.vehicle;
    if (!v) return;
    const none = pkgKey === NO_PROTECTION_KEY;
    const def = none ? null : upsellStore.getDef(v.id, pkgKey);
    if (!none && !def) return;
    // the road choice may also lower or remove the protection (unlike a pickup)
    const res = upsellStore.setProtection(v, COVER_TOKEN_BASE + ++this.coverSeq, none ? null : pkgKey);
    const repaired = mode === 'repair' || (mode === 'checkpoint' && this.lastConditionPercent < 99.5);
    if (repaired) this.repair();
    this.audio.pickup(none ? 'reject' : 'protection');
    const detail = none ? 'PROTECTION REMOVED' : repaired ? 'DAMAGE COVERED' : 'PROTECTION ACTIVE';
    this.pushFeed({
      icon: def ? def.key : 'none',
      kind: 'protection',
      title: def ? def.title : 'No protection',
      detail: res?.ok ? detail : def ? shortPrice(def).toUpperCase() : detail,
      tone: none ? 'drop' : 'add',
    });
    void rawDamageEur;
    this.declinedAt = null;
    this.nextTime = null;
    this.routeTimer = ROUTE_INTERVAL;
  }

  private clearCover(): void {
    this.run.hideCover();
    this.coverOffer = null;
    this.coverPlaced = false;
    this.damagedFor = 0;
  }

  private coverSnapshot(): UpsellCover | null {
    if (this.wreckCostEur !== null) {
      const currentCost = this.vehicle
        ? this.currentCrashCost(this.vehicle.id, this.wreckCostEur)
        : this.wreckCostEur;
      return {
        state: 'wreck',
        reason: 'nextTime',
        seq: this.coverSeq,
        title: 'Total loss',
        cost: this.wreckCostEur,
        currentCost,
        dist: 0,
        ahead: true,
        claim: currentCost === 0,
        left: null,
        total: OFFER_SECONDS,
      };
    }
    const o = this.coverOffer;
    if (!o || !this.coverPlaced) return null;
    return {
      state: 'offer',
      reason: o.mode,
      seq: this.coverSeq,
      title: o.title,
      cost: this.coverCost,
      currentCost: this.coverCurrentCost,
      left: o.claim ? null : Math.max(0, this.coverUntil - this.time),
      total: OFFER_SECONDS,
      dist: Math.round(this.coverDist),
      ahead: this.coverAhead,
      claim: o.claim,
    };
  }

  public dispose(): void {
    this.unsubscribe();
    this.run.dispose();
  }
}
