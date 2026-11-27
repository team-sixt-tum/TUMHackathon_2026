import * as THREE from 'three';

/**
 * Generates and caches procedural canvas textures for roads, sidewalks,
 * Art Deco building facades, golden beach sand, and SIXT branding signage.
 */
export class ProceduralTextures {
  private readonly cache = new Map<string, THREE.CanvasTexture>();

  private getOrCreate(
    key: string,
    width: number,
    height: number,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
    options?: {
      repeatX?: number;
      repeatY?: number;
      isColor?: boolean;
      anisotropy?: number;
    }
  ): THREE.CanvasTexture {
    const existing = this.cache.get(key);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    draw(ctx, width, height);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (options?.repeatX !== undefined && options?.repeatY !== undefined) {
      tex.repeat.set(options.repeatX, options.repeatY);
    }
    if (options?.isColor !== false) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.anisotropy = options?.anisotropy ?? 8;
    tex.needsUpdate = true;

    this.cache.set(key, tex);
    return tex;
  }

  public getAsphaltTexture(): THREE.CanvasTexture {
    return this.getOrCreate(
      'asphalt-road',
      512,
      512,
      (ctx, w, h) => {
        ctx.fillStyle = '#2d3037';
        ctx.fillRect(0, 0, w, h);

        // Fine asphalt mineral aggregate
        let seed = 1337;
        const rand = () => {
          seed = (seed * 16807) % 2147483647;
          return (seed - 1) / 2147483646;
        };

        for (let i = 0; i < 18000; i++) {
          const x = rand() * w;
          const y = rand() * h;
          const v = 34 + Math.floor(rand() * 34);
          ctx.fillStyle = `rgb(${v},${v + 1},${v + 4})`;
          ctx.fillRect(x, y, 2, 2);
        }

        // Subtle sunlit tire wear tracks
        const grad = ctx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0.0, 'rgba(0,0,0,0.06)');
        grad.addColorStop(0.24, 'rgba(255,255,255,0.03)');
        grad.addColorStop(0.5, 'rgba(0,0,0,0.05)');
        grad.addColorStop(0.76, 'rgba(255,255,255,0.03)');
        grad.addColorStop(1.0, 'rgba(0,0,0,0.06)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      },
      { repeatX: 1, repeatY: 1 }
    );
  }

  public getSidewalkTexture(): THREE.CanvasTexture {
    return this.getOrCreate(
      'sidewalk-pavers',
      512,
      512,
      (ctx, w, h) => {
        ctx.fillStyle = '#d6c8b6';
        ctx.fillRect(0, 0, w, h);

        // Warm Miami limestone / travertine concrete tiles
        const step = 64;
        for (let y = 0; y < h; y += step) {
          for (let x = 0; x < w; x += step) {
            const shade = ((x * 7 + y * 13) % 15) - 7;
            ctx.fillStyle = `rgb(${214 + shade}, ${200 + shade}, ${182 + shade})`;
            ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
          }
        }

        // Crisp expansion joints
        ctx.strokeStyle = 'rgba(92, 80, 68, 0.42)';
        ctx.lineWidth = 2;
        for (let i = 0; i <= w; i += step) {
          ctx.beginPath();
          ctx.moveTo(i, 0);
          ctx.lineTo(i, h);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, i);
          ctx.lineTo(w, i);
          ctx.stroke();
        }
      },
      { repeatX: 1, repeatY: 1 }
    );
  }

  public getPromenadeTexture(): THREE.CanvasTexture {
    return this.getOrCreate(
      'coastal-promenade',
      512,
      512,
      (ctx, w, h) => {
        ctx.fillStyle = '#dfc5a6';
        ctx.fillRect(0, 0, w, h);

        // Herringbone / warm terracotta-sandstone coastal pavers
        const rows = 16;
        const cols = 8;
        const rh = h / rows;
        const cw = w / cols;
        for (let r = 0; r < rows; r++) {
          const offset = (r % 2) * (cw * 0.5);
          for (let c = -1; c <= cols; c++) {
            const tint = ((r * 19 + c * 31) & 15) - 8;
            ctx.fillStyle = `rgb(${224 + tint}, ${194 + tint}, ${160 + tint})`;
            ctx.fillRect(c * cw + offset + 1.5, r * rh + 1.5, cw - 3, rh - 3);
          }
        }
      },
      { repeatX: 2, repeatY: 40 }
    );
  }

  public getSandTexture(): THREE.CanvasTexture {
    return this.getOrCreate(
      'miami-sand',
      512,
      512,
      (ctx, w, h) => {
        ctx.fillStyle = '#ead1a7';
        ctx.fillRect(0, 0, w, h);

        // Soft wind-rippled beach dunes
        for (let y = 0; y < h; y += 6) {
          const wave = Math.sin((y / h) * Math.PI * 16) * 6;
          ctx.fillStyle = `rgba(255, 240, 212, ${0.14 + Math.sin(y * 0.1) * 0.05})`;
          ctx.fillRect(0, y + wave * 0.2, w, 3);
        }

        let seed = 4242;
        const rand = () => {
          seed = (seed * 48271) % 2147483647;
          return (seed - 1) / 2147483646;
        };
        for (let i = 0; i < 16000; i++) {
          const x = rand() * w;
          const y = rand() * h;
          const bright = rand() > 0.5;
          ctx.fillStyle = bright ? 'rgba(255,248,232,0.28)' : 'rgba(182,148,104,0.22)';
          ctx.fillRect(x, y, 2, 2);
        }
      },
      { repeatX: 10, repeatY: 26 }
    );
  }

  /**
   * Generates a rich Art Deco / Miami Modern hotel window facade texture
   * with warm sunlit glass, depth curtains, architectural mullions, and stucco frames.
   */
  public getFacadeTexture(
    key: string,
    stuccoColor: string,
    trimColor: string,
    cols = 4,
    rows = 4
  ): THREE.CanvasTexture {
    return this.getOrCreate(
      `facade-${key}-${stuccoColor}-${cols}x${rows}`,
      512,
      512,
      (ctx, w, h) => {
        // Stucco base
        ctx.fillStyle = stuccoColor;
        ctx.fillRect(0, 0, w, h);

        // Subtle plaster texture
        ctx.fillStyle = 'rgba(255,255,255,0.04)';
        for (let y = 0; y < h; y += 4) {
          ctx.fillRect(0, y, w, 1);
        }

        const cellW = w / cols;
        const cellH = h / rows;

        // Horizontal Art Deco banding between floors
        ctx.fillStyle = trimColor;
        for (let r = 0; r < rows; r++) {
          ctx.fillRect(0, r * cellH, w, 8);
          ctx.fillStyle = 'rgba(0,0,0,0.08)';
          ctx.fillRect(0, r * cellH + 8, w, 4);
          ctx.fillStyle = trimColor;
        }

        let seed = key.split('').reduce((acc, ch) => acc + ch.charCodeAt(0) * 31, 91);
        const rand = () => {
          seed = (seed * 16807) % 2147483647;
          return (seed - 1) / 2147483646;
        };

        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const padX = cellW * 0.16;
            const padY = cellH * 0.18;
            const wx = c * cellW + padX;
            const wy = r * cellH + padY;
            const ww = cellW - padX * 2;
            const wh = cellH - padY * 1.65;

            // Recessed window frame shadow
            ctx.fillStyle = 'rgba(20, 22, 32, 0.45)';
            ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);

            // Warm golden-hour lit hotel rooms vs sunset-rose reflective glass
            const lit = rand() > 0.36;
            const glassGrad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
            if (lit) {
              glassGrad.addColorStop(0, '#ffe2b0');
              glassGrad.addColorStop(0.5, '#e88b58');
              glassGrad.addColorStop(1, '#613448');
            } else {
              glassGrad.addColorStop(0, '#a66b8c');
              glassGrad.addColorStop(0.45, '#4c466e');
              glassGrad.addColorStop(1, '#23243e');
            }
            ctx.fillStyle = glassGrad;
            ctx.fillRect(wx, wy, ww, wh);

            // Venetian blinds / balcony door hint on upper third of window
            ctx.fillStyle = 'rgba(20, 14, 28, 0.22)';
            for (let by = wy + 4; by < wy + wh * 0.32; by += 5) {
              ctx.fillRect(wx, by, ww, 1.5);
            }

            // Diagonal golden-pink sunset sky reflection sheen
            ctx.fillStyle = 'rgba(255, 192, 162, 0.28)';
            ctx.beginPath();
            ctx.moveTo(wx, wy);
            ctx.lineTo(wx + ww * 0.72, wy);
            ctx.lineTo(wx, wy + wh * 0.72);
            ctx.closePath();
            ctx.fill();

            // Window mullions
            ctx.fillStyle = trimColor;
            ctx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
            ctx.fillRect(wx, wy + wh * 0.52, ww, 3);
            // Eyebrow sill highlight
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(wx - 5, wy - 7, ww + 10, 4);
          }
        }
      }
    );
  }

  public getSixtSignTexture(title: string, subtitle?: string, inverted = false): THREE.CanvasTexture {
    return this.getOrCreate(
      `sixt-sign-${title}-${subtitle ?? ''}-${inverted}`,
      1024,
      256,
      (ctx, w, h) => {
        ctx.fillStyle = inverted ? '#111216' : '#ff5f00';
        ctx.fillRect(0, 0, w, h);

        // Crisp accent bar
        ctx.fillStyle = inverted ? '#ff5f00' : '#111216';
        ctx.fillRect(0, h - 18, w, 18);

        ctx.fillStyle = inverted ? '#ff5f00' : '#111216';
        ctx.font = '900 132px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, w / 2, subtitle ? h * 0.42 : h * 0.5);

        if (subtitle) {
          ctx.fillStyle = inverted ? '#ffffff' : '#111216';
          ctx.font = '700 38px Inter, system-ui, sans-serif';
          ctx.fillText(subtitle, w / 2, h * 0.78);
        }
      }
    );
  }

  public getHotelSignTexture(text: string, bg: string, fg: string): THREE.CanvasTexture {
    return this.getOrCreate(`hotel-sign-${text}-${bg}-${fg}`, 512, 128, (ctx, w, h) => {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = fg;
      ctx.lineWidth = 6;
      ctx.strokeRect(8, 8, w - 16, h - 16);

      ctx.fillStyle = fg;
      ctx.font = '800 50px Rajdhani, Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, w / 2, h / 2 + 2);
    });
  }

  public getBayNumberTexture(num: string): THREE.CanvasTexture {
    return this.getOrCreate(`bay-num-${num}`, 256, 256, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255, 95, 0, 0.92)';
      ctx.fillRect(24, 24, w - 48, 36);
      ctx.fillStyle = '#111216';
      ctx.font = '900 24px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SIXT RENT', w / 2, 43);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.font = '900 120px Rajdhani, Inter, sans-serif';
      ctx.fillText(num, w / 2, h * 0.62);
    });
  }

  public dispose(): void {
    for (const tex of this.cache.values()) {
      tex.dispose();
    }
    this.cache.clear();
  }
}
