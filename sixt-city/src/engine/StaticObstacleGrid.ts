/**
 * Footprints (circles) of the small solid props standing on the ground: lamp posts, traffic light
 * masts, bollards, trees, arch pylons, fountains... Filled by PhysicsWorld whenever such a static
 * collider is created. The AI drivers (police patrols, civilian traffic) are kinematic, so Rapier
 * never stops them; they look ahead along their planned path in this grid instead and brake or
 * steer around a prop rather than driving through it.
 */
export class StaticObstacleGrid {
  private static readonly CELL = 8;
  private readonly cells = new Map<number, number[]>();
  /** flat x, z, r per obstacle */
  private readonly data: number[] = [];

  private static key(ix: number, iz: number): number {
    return (ix + 32768) * 65536 + (iz + 32768);
  }

  public get count(): number {
    return this.data.length / 3;
  }

  public add(x: number, z: number, r: number): void {
    const id = this.data.length / 3;
    this.data.push(x, z, r);
    const C = StaticObstacleGrid.CELL;
    for (let ix = Math.floor((x - r) / C); ix <= Math.floor((x + r) / C); ix++) {
      for (let iz = Math.floor((z - r) / C); iz <= Math.floor((z + r) / C); iz++) {
        const k = StaticObstacleGrid.key(ix, iz);
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(id);
      }
    }
  }

  /**
   * Smallest clearance (distance between the circle edges) of any obstacle to a circle of radius
   * `radius` around (x, z); returns the obstacle id or -1 when nothing overlaps.
   */
  public firstOverlap(x: number, z: number, radius: number): number {
    const C = StaticObstacleGrid.CELL;
    const list = this.cells.get(StaticObstacleGrid.key(Math.floor(x / C), Math.floor(z / C)));
    // obstacles are inserted into every cell their circle touches; the query radius (< 2 m) is
    // covered by also probing the neighbouring cell on each axis when close to a cell border
    let best = -1;
    let bestGap = 0;
    const scan = (ids: number[] | undefined) => {
      if (!ids) return;
      for (let n = 0; n < ids.length; n++) {
        const i = ids[n] * 3;
        const gap = Math.hypot(this.data[i] - x, this.data[i + 1] - z) - this.data[i + 2] - radius;
        if (gap < bestGap) {
          bestGap = gap;
          best = ids[n];
        }
      }
    };
    scan(list);
    const ix = Math.floor(x / C);
    const iz = Math.floor(z / C);
    const fx = x / C - ix;
    const fz = z / C - iz;
    const nx = fx < 0.5 ? ix - 1 : ix + 1;
    const nz = fz < 0.5 ? iz - 1 : iz + 1;
    scan(this.cells.get(StaticObstacleGrid.key(nx, iz)));
    scan(this.cells.get(StaticObstacleGrid.key(ix, nz)));
    scan(this.cells.get(StaticObstacleGrid.key(nx, nz)));
    return best;
  }

  public getX(id: number): number {
    return this.data[id * 3];
  }

  public getZ(id: number): number {
    return this.data[id * 3 + 1];
  }

  public getR(id: number): number {
    return this.data[id * 3 + 2];
  }
}
