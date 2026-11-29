import * as THREE from 'three';
import { SIXT_LOGO_VIEW, SIXT_SWOOSH_PATH, SIXT_WORDMARK_PATH } from './sixtLogoPaths';

export const SIXT_ORANGE = '#ff5f00';
export const HACKATUM_LOGO_URL = '/branding/hackatum-logo.png';

function luminance(color: string): number {
  const c = new THREE.Color(color);
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

/**
 * SIXT logo colours on a given cloth: black wordmark on light colours and on SIXT orange, white
 * on dark ones; the swoosh stays orange except on orange, where it turns white.
 */
export function sixtLogoColorsOn(background: string): { wordmark: string; swoosh: string } {
  const onOrange = background.toLowerCase() === SIXT_ORANGE;
  return {
    wordmark: !onOrange && luminance(background) < 0.2 ? '#ffffff' : '#0b0b0b',
    swoosh: onOrange ? '#ffffff' : SIXT_ORANGE,
  };
}

/** Draws the official SIXT logo `width` px wide with its top-left corner at (x, y) */
export function drawSixtLogo(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  wordmark: string,
  swoosh: string = SIXT_ORANGE
): void {
  const s = width / SIXT_LOGO_VIEW.w;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.fillStyle = wordmark;
  ctx.fill(new Path2D(SIXT_WORDMARK_PATH));
  ctx.fillStyle = swoosh;
  ctx.fill(new Path2D(SIXT_SWOOSH_PATH));
  ctx.restore();
}

export const SIXT_LOGO_ASPECT = SIXT_LOGO_VIEW.w / SIXT_LOGO_VIEW.h;

let hackatumLogo: Promise<HTMLImageElement> | null = null;

/** The hackaTUM logo artwork (square), loaded once */
export function loadHackatumLogo(): Promise<HTMLImageElement> {
  hackatumLogo ??= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('hackaTUM logo missing'));
    img.src = HACKATUM_LOGO_URL;
  });
  return hackatumLogo;
}

/** Square hackaTUM logo with rounded corners, the way it is printed or sewn on as a patch */
export function drawHackatumLogo(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  x: number,
  y: number,
  size: number
): void {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, size * 0.09);
  ctx.clip();
  if (img) {
    ctx.drawImage(img, x, y, size, size);
  } else {
    // until the artwork has loaded: its night-blue ground with the wordmark
    ctx.fillStyle = '#0b1d3f';
    ctx.fillRect(x, y, size, size);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${size * 0.15}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillText('hackaTUM', x + size / 2, y + size * 0.78);
  }
  ctx.restore();
}
