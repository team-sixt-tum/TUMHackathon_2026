/**
 * Turns the Romanian "POLITIA" livery texture of the police car into a plain German-style one
 * (pixels only, no DOM, so it can run anywhere):
 * - every light element sitting on a blue panel (letters, dashed borders, "112") becomes blue,
 *   which leaves clean blue fields; the "POLIZEI" lettering is added as decals on top
 * - the neon-yellow reflective stripes become white
 * - the small red/yellow/blue flags become the silver base colour
 * Returns counts for debugging.
 */
export function repaintLiveryPixels(px: Uint8ClampedArray, w: number, h: number): { erased: number; stripes: number; flags: number } {
  const n = w * h;
  const isLight = (p: number) => {
    const i = p * 4;
    return px[i] > 150 && px[i + 1] > 150 && px[i + 2] > 150 && Math.abs(px[i] - px[i + 2]) < 45;
  };
  const isBlue = (i: number) => px[i + 2] > 140 && px[i] < 100 && px[i + 1] < 150 && px[i + 2] - px[i] > 70;
  // anti-aliased fringe between a light element and the blue panel
  const isBluish = (i: number) => px[i + 2] - px[i] > 25 && px[i + 2] > 120;

  // 1 – light connected blobs that are enclosed by blue -> paint with the surrounding blue
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  const blob: number[] = [];
  let erased = 0;
  for (let start = 0; start < n; start++) {
    if (seen[start] || !isLight(start)) continue;
    blob.length = 0;
    let minx = w, maxx = 0, miny = h, maxy = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const q = stack.pop()!;
      blob.push(q);
      const qx = q % w;
      const qy = (q / w) | 0;
      if (qx < minx) minx = qx;
      if (qx > maxx) maxx = qx;
      if (qy < miny) miny = qy;
      if (qy > maxy) maxy = qy;
      if (blob.length > 60000) break; // a big silver panel, not a decoration
      if (qx > 0 && !seen[q - 1] && isLight(q - 1)) { seen[q - 1] = 1; stack.push(q - 1); }
      if (qx < w - 1 && !seen[q + 1] && isLight(q + 1)) { seen[q + 1] = 1; stack.push(q + 1); }
      if (qy > 0 && !seen[q - w] && isLight(q - w)) { seen[q - w] = 1; stack.push(q - w); }
      if (qy < h - 1 && !seen[q + w] && isLight(q + w)) { seen[q + w] = 1; stack.push(q + w); }
    }
    stack.length = 0;
    if (blob.length > 60000 || maxx - minx > 420 || maxy - miny > 420) continue;
    // sample a ring a few pixels outside the blob's box
    let ring = 0, blue = 0, br = 0, bg = 0, bb = 0;
    const sample = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const i = (y * w + x) * 4;
      ring++;
      if (isBlue(i)) { blue++; br += px[i]; bg += px[i + 1]; bb += px[i + 2]; }
    };
    for (let x = minx - 5; x <= maxx + 5; x += 2) { sample(x, miny - 5); sample(x, maxy + 5); }
    for (let y = miny - 5; y <= maxy + 5; y += 2) { sample(minx - 5, y); sample(maxx + 5, y); }
    if (ring === 0 || blue / ring < 0.55) continue;
    const r = br / blue, g = bg / blue, b = bb / blue;
    for (const q of blob) {
      const i = q * 4;
      px[i] = r; px[i + 1] = g; px[i + 2] = b;
    }
    // swallow the anti-aliased fringe around the blob
    for (let y = Math.max(0, miny - 3); y <= Math.min(h - 1, maxy + 3); y++) {
      for (let x = Math.max(0, minx - 3); x <= Math.min(w - 1, maxx + 3); x++) {
        const i = (y * w + x) * 4;
        if (!isBlue(i) && (isBluish(i) || isLight(y * w + x))) { px[i] = r; px[i + 1] = g; px[i + 2] = b; }
      }
    }
    erased++;
  }

  // 2 – neon yellow stripes -> reflective white; 3 – flag colours on silver -> silver
  let stripes = 0, flags = 0;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const R = px[i], G = px[i + 1], B = px[i + 2];
    if (G > 170 && R > 130 && B < 140 && G - B > 70) {
      const l = 228 + (G - 200) * 0.2;
      px[i] = l; px[i + 1] = l + 2; px[i + 2] = l + 4;
      stripes++;
    } else if ((R > 150 && G < 90 && B < 90) || (R > 190 && G > 150 && B < 70)) {
      px[i] = 196; px[i + 1] = 198; px[i + 2] = 201;
      flags++;
    }
  }
  // 4 – small coloured islands on the silver base (crests, flag remains) -> silver
  const isSilver = (i: number) =>
    px[i] > 165 && px[i] < 222 && Math.abs(px[i] - px[i + 1]) < 14 && Math.abs(px[i + 1] - px[i + 2]) < 14;
  seen.fill(0);
  for (let start = 0; start < n; start++) {
    if (seen[start] || isSilver(start * 4)) continue;
    blob.length = 0;
    let minx = w, maxx = 0, miny = h, maxy = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const q = stack.pop()!;
      blob.push(q);
      const qx = q % w;
      const qy = (q / w) | 0;
      if (qx < minx) minx = qx;
      if (qx > maxx) maxx = qx;
      if (qy < miny) miny = qy;
      if (qy > maxy) maxy = qy;
      if (blob.length > 12000) break;
      if (qx > 0 && !seen[q - 1] && !isSilver((q - 1) * 4)) { seen[q - 1] = 1; stack.push(q - 1); }
      if (qx < w - 1 && !seen[q + 1] && !isSilver((q + 1) * 4)) { seen[q + 1] = 1; stack.push(q + 1); }
      if (qy > 0 && !seen[q - w] && !isSilver((q - w) * 4)) { seen[q - w] = 1; stack.push(q - w); }
      if (qy < h - 1 && !seen[q + w] && !isSilver((q + w) * 4)) { seen[q + w] = 1; stack.push(q + w); }
    }
    stack.length = 0;
    if (blob.length > 12000 || maxx - minx > 110 || maxy - miny > 110) continue;
    let ring = 0, silver = 0, sr = 0, sg = 0, sb = 0;
    const sample = (x: number, y: number) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const i = (y * w + x) * 4;
      ring++;
      if (isSilver(i)) { silver++; sr += px[i]; sg += px[i + 1]; sb += px[i + 2]; }
    };
    for (let x = minx - 4; x <= maxx + 4; x += 2) { sample(x, miny - 4); sample(x, maxy + 4); }
    for (let y = miny - 4; y <= maxy + 4; y += 2) { sample(minx - 4, y); sample(maxx + 4, y); }
    if (ring === 0 || silver / ring < 0.8) continue;
    for (const q of blob) {
      const i = q * 4;
      px[i] = sr / silver; px[i + 1] = sg / silver; px[i + 2] = sb / silver;
    }
    flags++;
  }
  return { erased, stripes, flags };
}
