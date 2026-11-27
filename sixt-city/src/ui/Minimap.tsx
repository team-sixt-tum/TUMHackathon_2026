import React, { useEffect, useRef } from 'react';
import {
  CITY_BLOCKS,
  COASTAL_ZONES,
  ROAD_SEGMENTS,
  SIXT_LAYOUT,
  WORLD_BOUNDS,
} from '../config/worldLayout';
import { MinimapVehicleMarker } from '../types/game';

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

    // Map world bounds [-115..110, -110..110] onto canvas
    const minX = WORLD_BOUNDS.minX - 4;
    const maxX = WORLD_BOUNDS.maxX + 18;
    const minZ = WORLD_BOUNDS.minZ - 4;
    const maxZ = WORLD_BOUNDS.maxZ + 4;
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;

    const wx = (x: number) => ((x - minX) / spanX) * MAP_SIZE;
    const wz = (z: number) => ((z - minZ) / spanZ) * MAP_SIZE;
    const sw = (w: number) => (w / spanX) * MAP_SIZE;
    const sh = (h: number) => (h / spanZ) * MAP_SIZE;

    // Urban background
    ctx.fillStyle = '#181b22';
    ctx.fillRect(0, 0, MAP_SIZE, MAP_SIZE);

    // Sandy Beach zone
    const beachX = wx(COASTAL_ZONES.beachMinX);
    const oceanX = wx(COASTAL_ZONES.shorelineX);
    ctx.fillStyle = '#c4a77d';
    ctx.fillRect(beachX, 0, oceanX - beachX, MAP_SIZE);

    // Turquoise Ocean zone
    const oceanGrad = ctx.createLinearGradient(oceanX, 0, MAP_SIZE, 0);
    oceanGrad.addColorStop(0, '#1ab7bf');
    oceanGrad.addColorStop(1, '#0b5d7a');
    ctx.fillStyle = oceanGrad;
    ctx.fillRect(oceanX, 0, MAP_SIZE - oceanX, MAP_SIZE);

    // Promenade strip
    const promX = wx(COASTAL_ZONES.promenadeMinX);
    ctx.fillStyle = '#5a5047';
    ctx.fillRect(promX, 0, beachX - promX, MAP_SIZE);

    // City blocks
    const drawBlock = (
      b: { minX: number; maxX: number; minZ: number; maxZ: number },
      fill: string,
      stroke?: string
    ) => {
      ctx.fillStyle = fill;
      ctx.fillRect(wx(b.minX), wz(b.minZ), sw(b.maxX - b.minX), sh(b.maxZ - b.minZ));
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(wx(b.minX), wz(b.minZ), sw(b.maxX - b.minX), sh(b.maxZ - b.minZ));
      }
    };

    drawBlock(CITY_BLOCKS.northWest, '#262b36');
    drawBlock(CITY_BLOCKS.southWest, '#262b36');
    drawBlock(CITY_BLOCKS.southEast, '#2b303d');
    drawBlock(CITY_BLOCKS.sixtStation, '#231c18', 'rgba(255, 95, 0, 0.7)');

    // SIXT Flagship Building highlight
    drawBlock(SIXT_LAYOUT.building, '#ff5f00');

    // Road Network
    ctx.fillStyle = '#3b414f';
    for (const seg of ROAD_SEGMENTS) {
      if (seg.axis === 'z') {
        ctx.fillRect(
          wx(seg.center - seg.width / 2),
          wz(seg.min),
          sw(seg.width),
          sh(seg.max - seg.min)
        );
      } else {
        ctx.fillRect(
          wx(seg.min),
          wz(seg.center - seg.width / 2),
          sw(seg.max - seg.min),
          sh(seg.width)
        );
      }
    }

    // Center road lane highlight lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 0.8;
    for (const seg of ROAD_SEGMENTS) {
      ctx.beginPath();
      if (seg.axis === 'z') {
        ctx.moveTo(wx(seg.center), wz(seg.min));
        ctx.lineTo(wx(seg.center), wz(seg.max));
      } else {
        ctx.moveTo(wx(seg.min), wz(seg.center));
        ctx.lineTo(wx(seg.max), wz(seg.center));
      }
      ctx.stroke();
    }

    // SIXT station label on minimap
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 8px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      'SIXT',
      wx((SIXT_LAYOUT.building.minX + SIXT_LAYOUT.building.maxX) * 0.5),
      wz((SIXT_LAYOUT.building.minZ + SIXT_LAYOUT.building.maxZ) * 0.5) + 3
    );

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
