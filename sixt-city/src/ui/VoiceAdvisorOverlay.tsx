import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Baby,
  Car,
  Check,
  Gauge,
  Keyboard,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  Wifi,
} from 'lucide-react';
import {
  ADVISOR_TOOLS,
  AdvisorBookingController,
  AdvisorDecisionProgress,
  AdvisorHandoffPayload,
  buildAdvisorInstructions,
} from '../advisor/advisorBookingController';
import { voiceDucking } from '../audio/voiceDucking';
import { GameEngine } from '../engine/GameEngine';
import { RealtimeVoice } from '../intro/realtimeVoice';
import { HudSnapshot } from '../types/game';

export type AdvisorCallMode = 'incoming' | 'active';

interface VoiceAdvisorOverlayProps {
  mode: AdvisorCallMode;
  closing?: boolean;
  engine: GameEngine | null;
  hud: HudSnapshot;
  onAccept: () => void;
  onClose: () => void;
  onBookingReadyForDriver: (payload: AdvisorHandoffPayload) => void;
}

const ADVISOR_NAME = 'Clara';

/** Subtle two-tone iOS call-ended beep when hanging up */
function playHangupTone(): void {
  const AC =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  try {
    const ctx = new AC();
    const now = ctx.currentTime;
    const tones: Array<[number, number, number]> = [
      [520, 0.0, 0.09],
      [390, 0.1, 0.13],
    ];
    for (const [freq, offset, dur] of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.07, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.02);
    }
    window.setTimeout(() => void ctx.close().catch(() => undefined), 400);
  } catch {
    // ignore audio policy errors
  }
}

/** Gentle synthesized iPhone-style chime ringtone (no external MP3 needed) */
function useIncomingRingtone(ringing: boolean): void {
  useEffect(() => {
    if (!ringing) return;
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;

    let ctx: AudioContext | null = null;
    try {
      ctx = new AC();
      void ctx.resume().catch(() => undefined);
    } catch {
      return;
    }

    const playChime = () => {
      if (!ctx || ctx.state === 'closed') return;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      const now = ctx.currentTime;
      // Soft marimba-like triad phrase (C6 -> E6 -> G6 -> E6 -> C6)
      const notes: Array<[number, number, number]> = [
        [1046.5, 0.0, 0.16],
        [1318.5, 0.16, 0.16],
        [1568.0, 0.32, 0.2],
        [1318.5, 0.56, 0.16],
        [1046.5, 0.74, 0.28],
      ];
      for (const [freq, offset, dur] of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.09, now + offset + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + dur + 0.02);
      }
    };

    playChime();
    const interval = window.setInterval(playChime, 2600);
    return () => {
      window.clearInterval(interval);
      void ctx?.close().catch(() => undefined);
    };
  }, [ringing]);
}

export const VoiceAdvisorOverlay: React.FC<VoiceAdvisorOverlayProps> = ({
  mode,
  closing = false,
  engine,
  hud,
  onAccept,
  onClose,
  onBookingReadyForDriver,
}) => {
  const [voiceState, setVoiceState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hasMic, setHasMic] = useState(false);
  const [playerTalking, setPlayerTalking] = useState(false);
  const [assistantSpeaking, setAssistantSpeaking] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [subtitle, setSubtitle] = useState<{ text: string; who: 'caller' | 'player' } | null>(null);
  const [progress, setProgress] = useState<AdvisorDecisionProgress | null>(null);
  const [showTextBox, setShowTextBox] = useState(false);
  const [textInput, setTextInput] = useState('');

  const hudRef = useRef(hud);
  hudRef.current = hud;
  const voiceRef = useRef<RealtimeVoice | null>(null);
  const barsRef = useRef<HTMLDivElement | null>(null);
  const playerTalkingRef = useRef(false);
  const assistantSpeakingRef = useRef(false);
  const pendingHandoffRef = useRef<AdvisorHandoffPayload | null>(null);
  const handoffDispatchedRef = useRef(false);

  useIncomingRingtone(mode === 'incoming' && !hud.audioMuted && !closing);

  // Immediately stop audio/voice & play hang-up tone as the iPhone folds away
  useEffect(() => {
    if (!closing) return;
    if (!hudRef.current.audioMuted) playHangupTone();
    voiceRef.current?.close();
    voiceRef.current = null;
    playerTalkingRef.current = false;
    setPlayerTalking(false);
    engine?.setAdvisorCallState(false, 0, false);
  }, [closing, engine]);

  // Dim music while the phone is ringing or on an active advisor call (even before WebRTC connects)
  useEffect(() => {
    const token = 'voice-advisor-overlay';
    voiceDucking.acquire(token, mode === 'incoming' ? 'ringing' : 'call');
    return () => {
      voiceDucking.release(token);
    };
  }, [mode]);

  // Sentence-paced GTA subtitle queue
  const subLines = useRef<string[]>([]);
  const subPartial = useRef('');
  const subIndex = useRef(0);
  const subShownAt = useRef(0);
  const subIdleSince = useRef(0);

  const pushCallerText = useCallback((delta: string, flush = false) => {
    const parts = (subPartial.current + delta).split(/(?<=[.!?…—])\s+/);
    subPartial.current = flush ? '' : parts.pop() ?? '';
    for (const p of parts) {
      const line = p.trim();
      if (line) subLines.current.push(line);
    }
  }, []);

  const clearCallerText = useCallback(() => {
    subLines.current = [];
    subPartial.current = '';
    subIndex.current = 0;
  }, []);

  useEffect(() => {
    if (mode !== 'active') return;
    const timer = window.setInterval(() => {
      const now = performance.now();
      const lines = subLines.current;
      const i = subIndex.current;
      const complete = i < lines.length;
      const text = complete ? lines[i] : subPartial.current.trim();
      if (!text) {
        if (now - subIdleSince.current > 1800) setSubtitle((s) => (s?.who === 'caller' ? null : s));
        subShownAt.current = now;
        return;
      }
      subIdleSince.current = now;
      setSubtitle((s) => (s?.who === 'caller' && s.text === text ? s : { text, who: 'caller' }));
      if (complete && now - subShownAt.current >= Math.max(900, text.length * 44)) {
        subIndex.current = i + 1;
        subShownAt.current = now;
      }
    }, 90);
    return () => window.clearInterval(timer);
  }, [mode]);

  const dispatchHandoff = useCallback(() => {
    const payload = pendingHandoffRef.current;
    if (!payload || handoffDispatchedRef.current) return;
    handoffDispatchedRef.current = true;
    onBookingReadyForDriver(payload);
  }, [onBookingReadyForDriver]);

  // Connect live OpenAI Realtime session + drive 3D phone-to-ear pose once call is accepted/active
  useEffect(() => {
    if (mode !== 'active') return;

    setVoiceState('connecting');
    setErrorMsg(null);
    setSeconds(0);
    handoffDispatchedRef.current = false;
    pendingHandoffRef.current = null;

    engine?.setAdvisorCallState(true, 0, false);

    const controller = new AdvisorBookingController(
      () => hudRef.current,
      (p) => setProgress(p),
      (payload) => {
        pendingHandoffRef.current = payload;
        // Let Clara finish her short sign-off line before opening the Driver form
        window.setTimeout(() => dispatchHandoff(), 4200);
      }
    );

    const voice = new RealtimeVoice({
      onAssistantDelta: (delta) => pushCallerText(delta),
      onAssistantDone: () => pushCallerText('', true),
      onUserTranscript: (text) => {
        clearCallerText();
        setSubtitle({ text, who: 'player' });
      },
      onSpeakingChange: (speaking) => {
        assistantSpeakingRef.current = speaking;
        setAssistantSpeaking(speaking);
        if (!speaking && pendingHandoffRef.current) {
          window.setTimeout(() => dispatchHandoff(), 550);
        }
      },
      onToolCall: (name, args) => controller.handleToolCall(name, args),
    });
    voiceRef.current = voice;
    voice.onMicReady = () => setHasMic(true);

    let cancelled = false;
    voice
      .connect({
        sessionUrl: '/api/advisor/realtime-session',
        handsFree: false,
        instructions: buildAdvisorInstructions(hudRef.current),
        tools: ADVISOR_TOOLS,
        opener: '[The player just picked up the phone in Munich. Say your crisp 10-word Step 1 English opener now.]',
      })
      .then(() => {
        if (cancelled) return;
        setVoiceState('live');
        setHasMic(voice.hasMic);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Connection failed';
        console.warn('[advisor] realtime voice unavailable:', msg);
        setVoiceState('offline');
        setErrorMsg(msg);
      });

    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const level = voiceRef.current?.getLevel() ?? 0;
      engine?.setAdvisorCallState(true, level, playerTalkingRef.current);
      const bars = barsRef.current?.children;
      if (bars) {
        const now = performance.now() / 1000;
        for (let i = 0; i < bars.length; i++) {
          const wobble = 0.55 + 0.45 * Math.sin(now * (7.2 + i * 1.6) + i * 1.9);
          const amp = assistantSpeakingRef.current ? Math.max(0.24, level) : level;
          (bars[i] as HTMLElement).style.transform = `scaleY(${0.15 + amp * wobble * 1.55})`;
        }
      }
    };
    raf = requestAnimationFrame(tick);

    const clock = window.setInterval(() => setSeconds((s) => s + 1), 1000);

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.clearInterval(clock);
      voice.close();
      voiceRef.current = null;
      engine?.setAdvisorCallState(false, 0, false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, engine]);

  // Push-to-talk: hold SPACE to open mic, release to send (only while active)
  useEffect(() => {
    if (mode !== 'active') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code !== 'Space') return;
      e.preventDefault();
      if (e.repeat) return;
      clearCallerText();
      if (voiceRef.current?.startTalking()) {
        playerTalkingRef.current = true;
        setPlayerTalking(true);
        setSubtitle(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code !== 'Space') return;
      if (!playerTalkingRef.current) return;
      voiceRef.current?.stopTalking();
      playerTalkingRef.current = false;
      setPlayerTalking(false);
    };
    const onBlur = () => {
      if (!playerTalkingRef.current) return;
      voiceRef.current?.stopTalking();
      playerTalkingRef.current = false;
      setPlayerTalking(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [mode, clearCallerText]);

  const handleSendText = (e: React.FormEvent) => {
    e.preventDefault();
    const msg = textInput.trim();
    if (!msg || !voiceRef.current) return;
    clearCallerText();
    setSubtitle({ text: msg, who: 'player' });
    voiceRef.current.sendUserText(msg);
    setTextInput('');
  };

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  const inVehicle = hud.mode === 'vehicle';
  const nowClock = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  const stage = progress?.stage ?? 'car';
  const drivingStyleLabel = progress?.drivingStyleLabel ?? hud.drivingStyle?.styleLabel ?? 'Smooth Cruiser';
  const drivingStyleScore = progress?.drivingStyleScore ?? (hud.drivingStyle ? Math.round(hud.drivingStyle.score) : 96);

  return (
    <div className="advisor-root">
      <aside
        className={`iphone-shell ${mode} ${closing ? 'closing' : 'opening'} ${inVehicle ? 'in-vehicle' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="iphone-screen">
          {/* iOS Status Bar + Dynamic Island */}
          <div className="iphone-statusbar">
            <span className="iphone-time">{nowClock}</span>
            <div className={`iphone-island ${closing ? 'ended' : mode === 'active' ? 'expanded' : 'ringing'}`}>
              <span
                className={`iphone-island-dot ${
                  closing
                    ? 'bad'
                    : mode === 'incoming'
                      ? 'ring'
                      : voiceState === 'live'
                        ? 'ok'
                        : voiceState === 'connecting'
                          ? 'warn'
                          : 'bad'
                }`}
              />
              {closing ? (
                <span className="iphone-island-timer">ENDED</span>
              ) : mode === 'active' ? (
                <>
                  <span className="iphone-island-timer">{voiceState === 'live' ? `${mm}:${ss}` : 'CALL'}</span>
                  <div className="iphone-wave" ref={barsRef} aria-hidden="true">
                    {Array.from({ length: 5 }, (_, i) => (
                      <i key={i} />
                    ))}
                  </div>
                </>
              ) : (
                <span className="iphone-island-timer">SIXT</span>
              )}
            </div>
            <div className="iphone-signals">
              <Wifi size={10} />
              <span className="iphone-battery">
                <i />
              </span>
            </div>
          </div>

          {mode === 'incoming' ? (
            /* ---- iOS INCOMING CALL VIEW ---- */
            <div className="iphone-incoming">
              <div className="iphone-incoming-top">
                <span className="iphone-incoming-sub">SIXT CONCIERGE</span>
                <div className="iphone-ring-wrap">
                  <span className="iphone-ring-pulse r1" />
                  <span className="iphone-ring-pulse r2" />
                  <div className="iphone-avatar-lg">
                    <Sparkles size={26} />
                  </div>
                </div>
                <h3 className="iphone-caller-name">{ADVISOR_NAME}</h3>
                <p className="iphone-caller-meta">Incoming Call…</p>
              </div>

              <div className="iphone-incoming-actions">
                <button type="button" className="iphone-call-btn decline" onClick={onClose}>
                  <span className="iphone-call-circle">
                    <PhoneOff size={18} />
                  </span>
                  <small>
                    Decline <kbd>ESC</kbd>
                  </small>
                </button>
                <button type="button" className="iphone-call-btn accept" onClick={onAccept}>
                  <span className="iphone-call-circle">
                    <Phone size={18} />
                  </span>
                  <small>
                    Accept <kbd>P</kbd>
                  </small>
                </button>
              </div>
            </div>
          ) : (
            /* ---- iOS ACTIVE CALL + ANIMATED DECISION CARDS ---- */
            <div className="iphone-active">
              <header className="iphone-contact-bar">
                <div className={`iphone-avatar-sm ${assistantSpeaking ? 'speaking' : ''}`}>
                  <Sparkles size={15} />
                </div>
                <div className="iphone-contact-text">
                  <b>{ADVISOR_NAME}</b>
                  <span>
                    SIXT AI · {inVehicle ? 'CARPLAY' : 'ON EAR'}
                  </span>
                </div>
                <span className={`iphone-live-badge ${voiceState}`}>
                  {voiceState === 'live' ? 'LIVE' : voiceState === 'connecting' ? 'DIALING' : 'OFFLINE'}
                </span>
              </header>

              {errorMsg && <div className="iphone-error">{errorMsg}</div>}

              {/* 3 Decision Step Cards with spring-pop animations on lock-in */}
              <div className="iphone-decisions">
                {/* 01: VEHICLE */}
                <div
                  key={`car-${progress?.vehicleRev ?? 0}`}
                  className={`iphone-step ${
                    progress?.vehicleTitle ? 'done pop' : stage === 'car' ? 'current' : ''
                  }`}
                >
                  <div className="iphone-step-icon">
                    {progress?.vehicleTitle ? <Check size={12} /> : <Car size={12} />}
                  </div>
                  <div className="iphone-step-body">
                    <div className="iphone-step-label">
                      <span>01 · RIDE</span>
                      {progress?.vehiclePriceLabel && <em>{progress.vehiclePriceLabel}</em>}
                    </div>
                    <strong>{progress?.vehicleTitle ?? 'Pick your car…'}</strong>
                  </div>
                </div>

                {/* 02: ADD-ONS */}
                <div
                  key={`addons-${progress?.addonsRev ?? 0}`}
                  className={`iphone-step ${
                    progress?.addonsDecided ? 'done pop' : stage === 'addons' ? 'current' : ''
                  }`}
                >
                  <div className="iphone-step-icon">
                    {progress?.addonsDecided ? <Check size={12} /> : <Users size={12} />}
                  </div>
                  <div className="iphone-step-body">
                    <div className="iphone-step-label">
                      <span>02 · ADD-ONS</span>
                    </div>
                    {progress?.addonsDecided ? (
                      <div className="iphone-addon-pills">
                        {progress.selectedAddons.length > 0 ? (
                          progress.selectedAddons.map((name) => (
                            <span key={name} className="iphone-pill">
                              {/child|baby|kind/i.test(name) ? <Baby size={10} /> : <Users size={10} />}
                              {name}
                            </span>
                          ))
                        ) : (
                          <span className="iphone-pill muted">No add-ons</span>
                        )}
                      </div>
                    ) : (
                      <strong>Child seat · Extra driver</strong>
                    )}
                  </div>
                </div>

                {/* 03: DRIVING-STYLE INSURANCE */}
                <div
                  key={`ins-${progress?.insuranceRev ?? 0}`}
                  className={`iphone-step ${
                    progress?.insuranceDecided ? 'done pop' : stage === 'insurance' ? 'current' : ''
                  }`}
                >
                  <div className="iphone-step-icon">
                    {progress?.insuranceDecided ? <Check size={12} /> : <ShieldCheck size={12} />}
                  </div>
                  <div className="iphone-step-body">
                    <div className="iphone-step-label">
                      <span>03 · INSURANCE</span>
                      <em className={`iphone-style-tag ${drivingStyleScore < 55 ? 'wild' : ''}`}>
                        <Gauge size={9} /> {drivingStyleLabel}
                      </em>
                    </div>
                    <strong>
                      {progress?.insuranceName ??
                        (stage === 'insurance'
                          ? `Rec: ${progress?.recommendedInsuranceName ?? 'Smart Protection'}`
                          : 'Tailored to your driving')}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Animated Live Total Price Banner */}
              {progress?.totalPrice && (
                <div
                  key={`price-${progress.priceRev}`}
                  className={`iphone-total-bar ${stage === 'confirm' ? 'ready' : ''} ${stage === 'done' ? 'done' : ''}`}
                >
                  <span>
                    {stage === 'done'
                      ? 'OPENING DRIVER FORM…'
                      : stage === 'confirm'
                        ? 'SAY “YES” TO CONFIRM'
                        : 'EST. TOTAL'}
                  </span>
                  <b>{progress.totalPrice}</b>
                </div>
              )}

              {showTextBox && voiceState === 'live' && (
                <form className="iphone-text-form" onSubmit={handleSendText} onKeyDown={(e) => e.stopPropagation()}>
                  <input
                    type="text"
                    value={textInput}
                    placeholder="Reply to Clara…"
                    onChange={(e) => setTextInput(e.target.value)}
                    autoFocus
                  />
                  <button type="submit" aria-label="Send">
                    <Send size={12} />
                  </button>
                </form>
              )}

              {/* Bottom iOS Call Controls */}
              <footer className="iphone-dock">
                <div className={`iphone-ptt ${playerTalking ? 'talking' : ''}`}>
                  {hasMic ? <Mic size={12} /> : <MicOff size={12} />}
                  <span>
                    {!hasMic ? (
                      'NO MIC'
                    ) : playerTalking ? (
                      'LISTENING…'
                    ) : (
                      <>
                        HOLD <kbd>SPACE</kbd>
                      </>
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  className={`iphone-dock-btn ${showTextBox ? 'on' : ''}`}
                  title="Type message"
                  onClick={() => setShowTextBox((v) => !v)}
                >
                  <Keyboard size={13} />
                </button>
                <button
                  type="button"
                  className="iphone-dock-btn hangup"
                  title="End call (P)"
                  onClick={onClose}
                >
                  <PhoneOff size={13} />
                </button>
              </footer>
            </div>
          )}

          {/* iOS Home Indicator */}
          <div className="iphone-home-bar" />
        </div>
      </aside>

      {mode === 'active' && subtitle && <p className={`advisor-subtitle ${subtitle.who}`}>{subtitle.text}</p>}
    </div>
  );
};
