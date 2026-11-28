import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Camera,
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  Flame,
  Footprints,
  Radio,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { GameEngine } from '../engine/GameEngine';
import { HudSnapshot } from '../types/game';
import { upsellStore } from '../upsell/upsellStore';
import { useUpsellVersion } from './UpsellHud';

interface MobileControlsProps {
  engine: GameEngine | null;
  hud: HudSnapshot;
}

const JOYSTICK_RADIUS = 44;
const SPRINT_THRESHOLD = 0.84;

function safeSetPointerCapture(el: Element, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // Some mobile WebViews / synthetic pointer events reject setPointerCapture; keep handling input
  }
}

/**
 * Full multi-touch mobile control layer.
 * Only rendered on detected mobile phones (never on laptop/desktop).
 * Supports simultaneous thumb movement/steering + camera look + action buttons.
 */
export const MobileControls: React.FC<MobileControlsProps> = ({ engine, hud }) => {
  useUpsellVersion();

  // ---- On-foot virtual joystick state
  const joyBaseRef = useRef<HTMLDivElement | null>(null);
  const joyPointerId = useRef<number | null>(null);
  const [joyKnob, setJoyKnob] = useState<{ x: number; y: number; active: boolean; autoSprint: boolean }>({
    x: 0,
    y: 0,
    active: false,
    autoSprint: false,
  });
  const [sprintLocked, setSprintLocked] = useState(false);

  // ---- Vehicle steering pad state (supports sliding thumb smoothly between left & right)
  const steerPadRef = useRef<HTMLDivElement | null>(null);
  const steerPointerId = useRef<number | null>(null);
  const [steerDir, setSteerDir] = useState<'left' | 'right' | null>(null);

  // ---- Vehicle pedal pressed states
  const [gasPressed, setGasPressed] = useState(false);
  const [brakePressed, setBrakePressed] = useState(false);
  const [driftPressed, setDriftPressed] = useState(false);

  // ---- Full-screen touch look tracking
  const lookPointerId = useRef<number | null>(null);
  const lookLastPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  // Reset all virtual inputs cleanly on mode change or unmount so no key ever sticks
  const resetAllInputs = useCallback(() => {
    if (!engine) return;
    engine.setAnalogMove(0, 0);
    engine.setAnalogSteer(null);
    engine.setVirtualKey('ShiftLeft', false);
    engine.setVirtualKey('KeyW', false);
    engine.setVirtualKey('KeyS', false);
    engine.setVirtualKey('KeyA', false);
    engine.setVirtualKey('KeyD', false);
    engine.setVirtualKey('Space', false);
    joyPointerId.current = null;
    steerPointerId.current = null;
    lookPointerId.current = null;
    setJoyKnob({ x: 0, y: 0, active: false, autoSprint: false });
    setSteerDir(null);
    setGasPressed(false);
    setBrakePressed(false);
    setDriftPressed(false);
  }, [engine]);

  useEffect(() => {
    resetAllInputs();
    return () => resetAllInputs();
  }, [hud.mode, resetAllInputs]);

  // Sync manual sprint lock + joystick auto-sprint
  useEffect(() => {
    if (!engine || hud.mode !== 'character') return;
    engine.setVirtualKey('ShiftLeft', sprintLocked || joyKnob.autoSprint);
  }, [engine, hud.mode, sprintLocked, joyKnob.autoSprint]);

  // ---- Touch-Look layer (any open area of the screen rotates camera)
  const handleLookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== null) return;
    engine?.startAudio();
    lookPointerId.current = e.pointerId;
    lookLastPos.current = { x: e.clientX, y: e.clientY };
    safeSetPointerCapture(e.currentTarget, e.pointerId);
  };

  const handleLookMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    const dx = e.clientX - lookLastPos.current.x;
    const dy = e.clientY - lookLastPos.current.y;
    lookLastPos.current = { x: e.clientX, y: e.clientY };
    const mult = hud.stickerWheelOpen ? 1.15 : 1.75;
    engine?.addLookDelta(dx * mult, dy * mult);
  };

  const handleLookUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    lookPointerId.current = null;
  };

  // ---- Virtual Joystick handlers (character mode)
  const updateJoystick = (clientX: number, clientY: number) => {
    const base = joyBaseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > JOYSTICK_RADIUS) {
      dx = (dx / dist) * JOYSTICK_RADIUS;
      dy = (dy / dist) * JOYSTICK_RADIUS;
    }
    const nx = dx / JOYSTICK_RADIUS;
    const ny = -dy / JOYSTICK_RADIUS;
    const mag = Math.min(1, Math.hypot(nx, ny));
    const autoSprint = mag >= SPRINT_THRESHOLD && ny > 0.25;
    setJoyKnob({ x: dx, y: dy, active: true, autoSprint });
    engine?.setAnalogMove(nx, ny);
  };

  const handleJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (joyPointerId.current !== null) return;
    engine?.startAudio();
    joyPointerId.current = e.pointerId;
    safeSetPointerCapture(e.currentTarget, e.pointerId);
    updateJoystick(e.clientX, e.clientY);
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== joyPointerId.current) return;
    e.stopPropagation();
    updateJoystick(e.clientX, e.clientY);
  };

  const handleJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== joyPointerId.current) return;
    e.stopPropagation();
    joyPointerId.current = null;
    setJoyKnob({ x: 0, y: 0, active: false, autoSprint: false });
    engine?.setAnalogMove(0, 0);
  };

  // ---- Vehicle Steering Pad handlers (supports left/right taps AND smooth thumb slide)
  const updateSteerFromPointer = (clientX: number) => {
    const pad = steerPadRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const rel = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    if (Math.abs(rel) < 0.08) {
      engine?.setAnalogSteer(0);
      setSteerDir(null);
    } else if (rel < 0) {
      const strength = Math.min(1, Math.max(0.55, Math.abs(rel) * 1.25));
      engine?.setAnalogSteer(strength);
      setSteerDir('left');
    } else {
      const strength = Math.min(1, Math.max(0.55, Math.abs(rel) * 1.25));
      engine?.setAnalogSteer(-strength);
      setSteerDir('right');
    }
  };

  const handleSteerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (steerPointerId.current !== null) return;
    engine?.startAudio();
    steerPointerId.current = e.pointerId;
    safeSetPointerCapture(e.currentTarget, e.pointerId);
    updateSteerFromPointer(e.clientX);
  };

  const handleSteerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== steerPointerId.current) return;
    e.stopPropagation();
    updateSteerFromPointer(e.clientX);
  };

  const handleSteerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== steerPointerId.current) return;
    e.stopPropagation();
    steerPointerId.current = null;
    engine?.setAnalogSteer(null);
    setSteerDir(null);
  };

  // ---- Holdable pedal helper
  const makeHoldHandlers = (
    keyCode: string,
    setPressed: React.Dispatch<React.SetStateAction<boolean>>
  ) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      engine?.startAudio();
      safeSetPointerCapture(e.currentTarget, e.pointerId);
      setPressed(true);
      engine?.setVirtualKey(keyCode, true);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      setPressed(false);
      engine?.setVirtualKey(keyCode, false);
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      setPressed(false);
      engine?.setVirtualKey(keyCode, false);
    },
  });

  const inVehicle = hud.mode === 'vehicle';
  const activeCondPct = hud.activeVehicleCondition ? Math.round(hud.activeVehicleCondition.conditionPercent) : 100;
  const needsRepair = inVehicle && activeCondPct < 98;
  const heldUpgradesCount = hud.activeVehicle ? upsellStore.getItems(hud.activeVehicle.id).length : 0;

  return (
    <>
      {/* Full-screen invisible touch-look surface. It lives outside .mob-controls-root on purpose:
          that root (z 11) is a stacking context above .hud-root (z 10), so a surface inside it
          would swallow every tap meant for the HUD (ENTER / INFO / BOOK on the nearby car card). */}
      <div
        className="mob-look-surface"
        onPointerDown={handleLookDown}
        onPointerMove={handleLookMove}
        onPointerUp={handleLookUp}
        onPointerCancel={handleLookUp}
      />
      <div className="mob-controls-root">

        {/* COMPACT RIGHT-SIDE UTILITY BAR (Audio, Radio, Camera, Repair, Exit) */}
        <div className="mob-quick-rail" onPointerDown={(e) => e.stopPropagation()}>
          {inVehicle && (
            <>
              <button
                type="button"
                className="mob-rail-btn accent"
                aria-label="Exit car"
                onClick={() => engine?.pressVirtualKey('KeyE')}
              >
                <DoorOpen size={17} />
                <span>EXIT</span>
              </button>
              <button
                type="button"
                className={`mob-rail-btn ${hud.cameraPerspective === 'cockpit' ? 'on' : ''}`}
                aria-label="Toggle camera"
                onClick={() => engine?.pressVirtualKey('KeyC')}
              >
                <Camera size={17} />
                <span>{hud.cameraPerspective === 'cockpit' ? 'IN' : 'OUT'}</span>
              </button>
              {needsRepair && (
                <button
                  type="button"
                  className="mob-rail-btn warn"
                  aria-label="SIXT Repair"
                  onClick={() => engine?.pressVirtualKey('KeyF')}
                >
                  <Wrench size={17} />
                  <span>FIX</span>
                </button>
              )}
              {heldUpgradesCount > 0 && (
                <button
                  type="button"
                  className="mob-rail-btn"
                  aria-label="Drop last upgrade"
                  onClick={() => engine?.pressVirtualKey('KeyQ')}
                >
                  <X size={17} />
                  <span>DROP</span>
                </button>
              )}
            </>
          )}

          {inVehicle && (
            <button
              type="button"
              className={`mob-rail-btn ${hud.radioOn || hud.radioWheelOpen ? 'on' : ''}`}
              aria-label="Radio"
              onClick={() => {
                engine?.startAudio();
                engine?.pressVirtualKey('KeyR');
              }}
            >
              <Radio size={17} />
              <span>FM</span>
            </button>
          )}

          {inVehicle && hud.radioOn && (
            <button
              type="button"
              className="mob-rail-btn"
              aria-label="Next song"
              onClick={() => engine?.pressVirtualKey('KeyN')}
            >
              <SkipForward size={17} />
              <span>NEXT</span>
            </button>
          )}

          <button
            type="button"
            className={`mob-rail-btn ${hud.audioMuted ? 'muted' : ''}`}
            aria-label={hud.audioMuted ? 'Unmute audio' : 'Mute audio'}
            onClick={() => engine?.pressVirtualKey('KeyM')}
          >
            {hud.audioMuted ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </button>
        </div>

        {/* ==================== ON-FOOT TOUCH CONTROLS ==================== */}
        {!inVehicle && (
          <>
            {/* Bottom-Left: 360° Virtual Analog Joystick */}
            <div
              ref={joyBaseRef}
              className={`mob-joystick ${joyKnob.active ? 'active' : ''} ${
                joyKnob.autoSprint || sprintLocked ? 'sprinting' : ''
              }`}
              onPointerDown={handleJoyDown}
              onPointerMove={handleJoyMove}
              onPointerUp={handleJoyUp}
              onPointerCancel={handleJoyUp}
            >
              <div className="mob-joystick-ring" />
              <div
                className="mob-joystick-knob"
                style={{ transform: `translate3d(${joyKnob.x}px, ${joyKnob.y}px, 0)` }}
              />
              {(joyKnob.autoSprint || sprintLocked) && <span className="mob-joystick-tag">SPRINT</span>}
            </div>

            {/* Bottom-Right: Jump, Sprint & Sticker (ENTER lives cleanly on the Nearby Car Card above) */}
            <div className="mob-foot-actions" onPointerDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={`mob-action-btn sticker ${hud.stickerWheelOpen ? 'on' : ''}`}
                onClick={() => engine?.pressVirtualKey('KeyK')}
              >
                <Sparkles size={18} />
                <span>{hud.stickerWheelOpen ? 'CLOSE' : 'STICKER'}</span>
              </button>

              <button
                type="button"
                className={`mob-action-btn sprint ${sprintLocked ? 'on' : ''}`}
                onClick={() => setSprintLocked((v) => !v)}
              >
                <Footprints size={18} />
                <span>RUN</span>
              </button>

              <button
                type="button"
                className="mob-action-btn jump"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  engine?.startAudio();
                  engine?.pressVirtualKey('Space');
                }}
              >
                <ArrowUp size={22} strokeWidth={2.6} />
                <span>JUMP</span>
              </button>
            </div>
          </>
        )}

        {/* ==================== DRIVING TOUCH CONTROLS ==================== */}
        {inVehicle && !hud.radioWheelOpen && (
          <>
            {/* Bottom-Left: Responsive Dual Steering Pad */}
            <div
              ref={steerPadRef}
              className="mob-steer-pad"
              onPointerDown={handleSteerDown}
              onPointerMove={handleSteerMove}
              onPointerUp={handleSteerUp}
              onPointerCancel={handleSteerUp}
            >
              <div className={`mob-steer-btn left ${steerDir === 'left' ? 'pressed' : ''}`}>
                <ChevronLeft size={30} strokeWidth={2.8} />
              </div>
              <div className={`mob-steer-btn right ${steerDir === 'right' ? 'pressed' : ''}`}>
                <ChevronRight size={30} strokeWidth={2.8} />
              </div>
            </div>

            {/* Bottom-Right: Drift / Brake / Gas Pedals */}
            <div className="mob-pedals" onPointerDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={`mob-drift-btn ${driftPressed ? 'pressed' : ''}`}
                {...makeHoldHandlers('Space', setDriftPressed)}
              >
                <Flame size={15} />
                <span>DRIFT</span>
              </button>

              <div className="mob-pedal-row">
                <button
                  type="button"
                  className={`mob-pedal brake ${brakePressed ? 'pressed' : ''}`}
                  {...makeHoldHandlers('KeyS', setBrakePressed)}
                >
                  <span className="mob-pedal-tread" />
                  <span className="mob-pedal-label">BRAKE</span>
                </button>

                <button
                  type="button"
                  className={`mob-pedal gas ${gasPressed ? 'pressed' : ''}`}
                  {...makeHoldHandlers('KeyW', setGasPressed)}
                >
                  <span className="mob-pedal-tread" />
                  <span className="mob-pedal-label">GAS</span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
};
