import * as THREE from 'three';
import type { GameAudio } from '../audio/GameAudio';
import type { PhysicsWorld } from '../engine/PhysicsWorld';
import { UpsellFeedItem, UpsellHud, VehicleConfig } from '../types/game';
import type { GameMap } from '../world/GameMap';
import { fallbackCatalog, shortPrice } from './upsellCatalog';
import { upsellStore } from './upsellStore';
import { UpsellRun } from './UpsellRun';

const FEED_SECONDS = 2.8;
const ROUTE_INTERVAL = 0.6;
const KIND_INDEX = { extra: 0, protection: 1, voucher: 2 } as const;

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
  private finishedShown = false;
  /** the car has really driven the run (not entered the finish from the far side) */
  private armed = false;
  private finishSeq = 0;
  private finishInfo: { seq: number; count: number; until: number } | null = null;
  private markers: number[] = [];
  private readonly unsubscribe: () => void;

  constructor(
    scene: THREE.Scene,
    map: GameMap,
    physics: PhysicsWorld,
    audio: GameAudio,
    toast: (title: string, text: string, seconds?: number) => void
  ) {
    this.map = map;
    this.audio = audio;
    this.toast = toast;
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

  public setVehicle(vehicle: VehicleConfig | null): void {
    this.vehicle = vehicle;
    this.route = null;
    this.lastRouteFrom = null;
    this.approachCache = null;
    this.routeTimer = ROUTE_INTERVAL;
    this.finishedShown = false;
    this.armed = false;
    this.run.setActive(vehicle !== null);
    if (vehicle) {
      void upsellStore.prepare(vehicle.id);
    }
    this.refreshTokens();
  }

  private refreshTokens(): void {
    const v = this.vehicle;
    if (!v) {
      this.run.setCatalog(new Map(), () => true);
      return;
    }
    this.run.setCatalog(upsellStore.getCatalog(v.id), (id) => upsellStore.isCollected(v.id, id));
    this.routeTimer = ROUTE_INTERVAL;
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

  public update(dt: number, camera: THREE.Camera, carPos: THREE.Vector3 | null): void {
    this.time += dt;
    this.feed = this.feed.filter((f) => f.until > this.time);
    const v = this.vehicle;
    const pickups = this.run.update(dt, camera, v ? carPos : null);
    if (!v || !carPos) return;

    for (const { token } of pickups) {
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

    const loc = this.run.locate(carPos.x, carPos.z);
    this.onRun = loc.onRun;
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
    if (this.finishInfo && this.time > this.finishInfo.until) this.finishInfo = null;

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
    this.markers = m;
    if (!rem.length) {
      this.route = null;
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
      remaining: this.markers.length / 3,
      total: this.run.tokens.filter((t) => !t.secret && upsellStore.getCatalog(this.vehicle!.id).has(t.key)).length,
      feed: this.feed.map(({ until: _u, ...f }) => f),
      finish: this.finishInfo ? { seq: this.finishInfo.seq, count: this.finishInfo.count } : null,
    };
  }

  public dispose(): void {
    this.unsubscribe();
    this.run.dispose();
  }
}
