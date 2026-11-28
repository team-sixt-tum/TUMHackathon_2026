import React, { useEffect, useRef } from 'react';
import { MinimapVehicleMarker } from '../types/game';
import { getActiveMinimapSource } from '../world/GameMap';
interface MinimapProps {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  vehicles: MinimapVehicleMarker[];
  currentStreet: string;
}

const MAP_SIZE = 186;

export const Minimap: React.FC<MinimapProps> = ({
  playerX,
  playerZ,
  playerYaw,
  vehicles,
  currentStreet,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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

      ctx.fillStyle = '#ff5f00';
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
  }, [playerX, playerZ, playerYaw, vehicles]);

  return (
    <div className="minimap-shell">
      <div className="minimap-frame">
        <canvas ref={canvasRef} style={{ width: MAP_SIZE, height: MAP_SIZE, display: 'block' }} />
      </div>
      <div className="minimap-street-bar">
        <span className="street-dot" />
        <span className="street-label">{currentStreet}</span>
      </div>
    </div>
  );
};
