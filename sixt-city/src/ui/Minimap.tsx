import React, { useEffect, useRef } from 'react';
import { MinimapVehicleMarker } from '../types/game';
import { getActiveMinimapSource } from '../world/GameMap';
interface MinimapProps {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  vehicles: MinimapVehicleMarker[];
  currentStreet: string;
  currentLandmark?: string | null;
  /** upgrade run navigation (flat x, z) and the tokens still on the road (x, z, kind) */
  route?: number[] | null;
  upsellMarkers?: number[];
}

const MARKER_COLORS = ['#ff6a00', '#2fd2ff', '#ffd23f'];

const MAP_SIZE = 186;

function drawLandmarkStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  z: number,
  outerR: number,
  innerR: number
): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const px = x + Math.cos(angle) * r;
    const pz = z + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, pz);
    else ctx.lineTo(px, pz);
  }
  ctx.closePath();
}

export const Minimap: React.FC<MinimapProps> = ({
  playerX,
  playerZ,
  playerYaw,
  vehicles,
  currentStreet,
  currentLandmark = null,
  route,
  upsellMarkers,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastLandmarkRef = useRef<string | null>(null);
  if (currentLandmark) lastLandmarkRef.current = currentLandmark;
  const displayedLandmark = currentLandmark ?? lastLandmarkRef.current;

  const landmarkParts = displayedLandmark ? displayedLandmark.split(' · ') : [];
  const landmarkTitle = landmarkParts[0] ?? '';
  const landmarkSub = landmarkParts.length > 1 ? landmarkParts.slice(1).join(' · ') : 'Landmark';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== MAP_SIZE * dpr) {
      canvas.width = MAP_SIZE * dpr;
      canvas.height = MAP_SIZE * dpr;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    const src = getActiveMinimapSource();
    ctx.fillStyle = src?.backgroundColor ?? '#181b22';
    ctx.fillRect(0, 0, MAP_SIZE, MAP_SIZE);

    // World -> minimap pixels: centred on the player (large maps) or on the whole map
    const cx = src && !src.followPlayer ? src.centerX : playerX;
    const cz = src && !src.followPlayer ? src.centerZ : playerZ;
    const scale = MAP_SIZE / (src?.viewMeters ?? 240);
    const wx = (x: number) => (x - cx) * scale + MAP_SIZE / 2;
    const wz = (z: number) => (z - cz) * scale + MAP_SIZE / 2;

    if (src) {
      // copy only the visible part of the (large) pre-rendered map
      const half = MAP_SIZE / 2 / scale; // metres from centre to edge
      const sx = (cx - half - src.minX) * src.pxPerMeter;
      const sz = (cz - half - src.minZ) * src.pxPerMeter;
      const sw = half * 2 * src.pxPerMeter;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'medium';
      ctx.drawImage(src.canvas, sx, sz, sw, sw, 0, 0, MAP_SIZE, MAP_SIZE);
    }

    // Upgrade run: GPS line to the next upgrades (dark casing + bright core, like a satnav)
    if (route && route.length >= 4) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(wx(route[0]), wz(route[1]));
      for (let i = 2; i < route.length; i += 2) ctx.lineTo(wx(route[i]), wz(route[i + 1]));
      ctx.strokeStyle = 'rgba(10, 12, 16, 0.85)';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = '#b06bff';
      ctx.lineWidth = 3.2;
      ctx.stroke();
      ctx.restore();
    }
    // Landmark (Sehenswürdigkeiten) pins integrated into the radar
    if (src?.landmarks && src.landmarks.length > 0) {
      let activeIdx = -1;
      if (currentLandmark) {
        let bestDist = Infinity;
        for (let i = 0; i < src.landmarks.length; i++) {
          const lm = src.landmarks[i];
          if (lm.name !== currentLandmark) continue;
          const d = Math.hypot(lm.x - playerX, lm.z - playerZ);
          if (d < bestDist) {
            bestDist = d;
            activeIdx = i;
          }
        }
      }

      const halfMap = MAP_SIZE / 2;
      const rim = halfMap - 9;
      const drawPin = (x: number, z: number, isActive: boolean) => {
        const lx = wx(x);
        const lz = wz(z);
        const r = Math.hypot(lx - halfMap, lz - halfMap);
        if (r > rim) return;
        const edgeAlpha = Math.min(1, Math.max(0, (rim - r) / 14));
        ctx.save();
        if (isActive) {
          ctx.globalAlpha = edgeAlpha;
          ctx.fillStyle = 'rgba(255, 209, 102, 0.24)';
          ctx.beginPath();
          ctx.arc(lx, lz, 9.5, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = 'rgba(255, 209, 102, 0.72)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(lx, lz, 6.6, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = '#0b0d12';
          ctx.beginPath();
          ctx.arc(lx, lz, 4.9, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#ffd66b';
          drawLandmarkStar(ctx, lx, lz, 4.1, 1.5);
          ctx.fill();
        } else {
          ctx.globalAlpha = 0.88 * edgeAlpha;
          ctx.fillStyle = 'rgba(11, 13, 18, 0.86)';
          ctx.beginPath();
          ctx.arc(lx, lz, 4.4, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#f6c453';
          drawLandmarkStar(ctx, lx, lz, 3.4, 1.25);
          ctx.fill();
        }
        ctx.restore();
      };

      for (let i = 0; i < src.landmarks.length; i++) {
        if (i === activeIdx) continue;
        const lm = src.landmarks[i];
        if (!lm.featured) continue;
        drawPin(lm.x, lm.z, false);
      }
      if (activeIdx >= 0) {
        const lm = src.landmarks[activeIdx];
        drawPin(lm.x, lm.z, true);
      }
    }

    if (upsellMarkers) {
      for (let i = 0; i < upsellMarkers.length; i += 3) {
        let mx = wx(upsellMarkers[i]);
        let mz = wz(upsellMarkers[i + 1]);
        // keep far tokens on the rim so the direction stays readable
        const dx = mx - MAP_SIZE / 2;
        const dz = mz - MAP_SIZE / 2;
        const d = Math.hypot(dx, dz);
        const rim = MAP_SIZE / 2 - 8;
        if (d > rim) {
          if (i > 0) continue; // only the next one sticks to the edge
          mx = MAP_SIZE / 2 + (dx / d) * rim;
          mz = MAP_SIZE / 2 + (dz / d) * rim;
        }
        ctx.fillStyle = '#0b0d12';
        ctx.beginPath();
        ctx.arc(mx, mz, 4.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = MARKER_COLORS[upsellMarkers[i + 2]] ?? MARKER_COLORS[0];
        ctx.beginPath();
        ctx.moveTo(mx, mz - 3.4);
        ctx.lineTo(mx + 3.4, mz);
        ctx.lineTo(mx, mz + 3.4);
        ctx.lineTo(mx - 3.4, mz);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Fleet vehicle markers
    for (const v of vehicles) {
      if (v.isActive) continue;
      const vx = wx(v.x);
      const vz = wz(v.z);
      ctx.save();
      ctx.translate(vx, vz);
      ctx.fillStyle = '#111216';
      ctx.beginPath();
      ctx.arc(0, 0, 4.3, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = v.isWrecked
        ? '#ef4444'
        : v.conditionPercent < 45
          ? '#f59e0b'
          : '#ff5f00';
      ctx.beginPath();
      ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Player / Active Vehicle directional arrow
    const px = wx(playerX);
    const pz = wz(playerZ);
    ctx.save();
    ctx.translate(px, pz);
    // World forward is (+sin(yaw), +cos(yaw)) in XZ -> canvas angle from -Y is atan2(sin, -cos)
    const canvasAngle = Math.atan2(Math.sin(playerYaw), -Math.cos(playerYaw));
    ctx.rotate(canvasAngle);

    // Subtle radar pulse halo
    ctx.fillStyle = 'rgba(255, 95, 0, 0.25)';
    ctx.beginPath();
    ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
    ctx.fill();

    // Crisp white + SIXT orange directional chevron
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#111216';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(4.8, 5.2);
    ctx.lineTo(0, 2.6);
    ctx.lineTo(-4.8, 5.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // North compass indicator
    ctx.fillStyle = 'rgba(17, 18, 22, 0.85)';
    ctx.fillRect(MAP_SIZE * 0.5 - 9, 4, 18, 13);
    ctx.fillStyle = '#ff5f00';
    ctx.font = '800 9px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', MAP_SIZE * 0.5, 13.5);

    ctx.restore();
  }, [playerX, playerZ, playerYaw, vehicles, currentLandmark, route, upsellMarkers]);

  return (
    <div className="minimap-shell">
      <div className="minimap-frame">
        <canvas ref={canvasRef} style={{ width: MAP_SIZE, height: MAP_SIZE, display: 'block' }} />
        {displayedLandmark && (
          <div
            className={`minimap-landmark${currentLandmark ? ' visible' : ''}`}
            aria-live="polite"
            title={displayedLandmark}
          >
            <div className="minimap-landmark-row">
              <svg className="minimap-landmark-icon" viewBox="0 0 12 12" aria-hidden="true">
                <path
                  d="M6 0.8L7.45 4.55L11.2 6L7.45 7.45L6 11.2L4.55 7.45L0.8 6L4.55 4.55Z"
                  fill="currentColor"
                />
              </svg>
              <span className="minimap-landmark-name">{landmarkTitle}</span>
            </div>
            <span className="minimap-landmark-sub">{landmarkSub}</span>
          </div>
        )}
      </div>
      <div className="minimap-street-bar">
        <span className="street-dot" />
        <span className="street-label">{currentStreet}</span>
      </div>
    </div>
  );
};
