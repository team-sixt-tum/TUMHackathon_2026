/** Draws the white Hamburg castle (three towers, closed gate, the two stars and the cross) centred at (cx, cy) */
export function drawHamburgCastle(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, red = '#e2001a'): void {
  ctx.save();
  ctx.translate(cx, cy);
  const k = size / 100;
  ctx.scale(k, k);
  ctx.fillStyle = '#ffffff';
  // curtain wall with crenellations
  ctx.fillRect(-46, -2, 92, 50);
  for (let i = 0; i < 7; i++) ctx.fillRect(-46 + i * 14.6, -10, 8, 9);
  // side towers with pointed roofs
  for (const sx of [-1, 1]) {
    ctx.fillRect(sx * 30 - 9, -38, 18, 40);
    ctx.beginPath();
    ctx.moveTo(sx * 30 - 11, -38);
    ctx.lineTo(sx * 30, -56);
    ctx.lineTo(sx * 30 + 11, -38);
    ctx.closePath();
    ctx.fill();
  }
  // central tower: taller, with a cross on the spire
  ctx.fillRect(-11, -52, 22, 52);
  ctx.beginPath();
  ctx.moveTo(-14, -52);
  ctx.lineTo(0, -74);
  ctx.lineTo(14, -52);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(-1.5, -86, 3, 13);
  ctx.fillRect(-5, -82, 10, 3);
  // gate and windows in red
  ctx.fillStyle = red;
  ctx.beginPath();
  ctx.moveTo(-12, 48);
  ctx.lineTo(-12, 26);
  ctx.arc(0, 26, 12, Math.PI, 0);
  ctx.lineTo(12, 48);
  ctx.closePath();
  ctx.fill();
  for (const sx of [-1, 1]) {
    ctx.fillRect(sx * 30 - 2.5, -28, 5, 9);
  }
  ctx.fillRect(-3, -42, 6, 10);
  // the two "Mariensterne" above the side towers
  ctx.fillStyle = '#ffffff';
  for (const sx of [-1, 1]) {
    const x = sx * 30;
    const y = -66;
    ctx.beginPath();
    for (let i = 0; i < 12; i++) {
      const r = i % 2 ? 2.6 : 6.5;
      const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Hamburg flag: the white castle on red */
export function drawHamburgFlag(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#e2001a';
  ctx.fillRect(0, 0, w, h);
  drawHamburgCastle(ctx, w / 2, h * 0.56, h * 0.62);
}
