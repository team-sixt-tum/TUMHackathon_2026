import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, ChevronRight, Clock, Mic, MicOff, Signpost, SkipForward } from 'lucide-react';
import { CITIES, CityConfig, findCity, getCity, getDefaultCity } from '../config/cities';
import { GameEngine } from '../engine/GameEngine';
import { RealtimeTool, RealtimeVoice } from '../intro/realtimeVoice';
import { checkMcpCityTrip, loadCityStations, McpTripProblem } from '../mcp/sixtMcpService';
import { McpFleetState } from '../types/mcp';
import { SixtLogo } from './SixtLogo';

export interface IntroTrip {
  /** the city picked on the call: all its SIXT pickup points and best live prices are loaded */
  city: CityConfig;
  pickupDate: string;
  returnDate: string;
}

interface IntroCutsceneProps {
  engine: GameEngine | null;
  mcpFleet: McpFleetState;
  isMobile?: boolean;
  onComplete: (trip: IntroTrip | null) => void;
}

/** The caller: an original character, voiced by an OpenAI Realtime preset voice */
const CALLER_NAME = 'RICO';

const DAY_CHOICES = [1, 2, 3, 5, 7, 14];
const MAX_DAYS = 90;

function isoLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  return isoLocal(d);
}

function shortDate(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

interface Trip {
  cityId: string | null;
  pickupDate: string | null;
  days: number | null;
}

type Missing = 'city' | 'when' | 'how_long';

const missingOf = (t: Trip): Missing[] =>
  [!t.cityId && 'city', !t.pickupDate && 'when', !t.days && 'how_long'].filter(Boolean) as Missing[];

function buildInstructions(today: string): string {
  const weekday = new Date(`${today}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' });
  const cityNames = CITIES.map((c) => c.name).join(', ');
  return [
    `You are ${CALLER_NAME}, a fictional character in the open-world crime-comedy game "SIXT City". You are the player's fixer: the guy who always knows a guy and always has the keys. Gravel in the voice, fast mouth, big swagger, dry street humour, a bit impatient, secretly loyal. You are on a phone call with the player, who sits in a parked car on a motorway lay-by between cities. Over the road ahead of them hangs a sign gantry with one sign per city; the city they pick lights up orange.`,
    `Voice: low, raspy, clipped, at a normal speaking pace. Casual street talk, mild swearing like "damn" is fine. No filler, no small talk.`,
    `Your first line is exactly: "${SCRIPT.hello}"`,
    `After that first line, HARD LIMIT: every turn is at most 6 words. Never repeat back what the player chose. Never explain. No lists, no emojis, no stage directions. Never mention rules, limits, tools or formats. Speak English unless the player speaks another language, then switch to it.`,
    `Call tools silently: never announce that you are saving, checking or locking something in before a tool call.`,
    `Your only job on this call is to learn three things so you can line up all available SIXT cars across that city at the best price:`,
    `1. WHICH CITY they want to drive in. On offer: ${cityNames}. Only these. If they name any other city, say it is not on the map yet and name two or three that are. The moment you know the city, call set_city: it lights that city's sign over the road.`,
    `2. WHEN they pick the car up. Today is ${weekday}, ${today}. Work out dates like "tomorrow" or "Friday" yourself. If they give a past date, roast them and ask again.`,
    `3. HOW LONG they keep it, in whole days (1 to ${MAX_DAYS}). Any whole number of days is accepted, not just the preset options. Convert "a week" to 7, "the weekend" to 2, and so on.`,
    `NEVER ask for a specific pickup station, branch, airport, district or drop-off point. Every car available across the city's SIXT pickup points will be lined up at the best price, and the exact pickup point comes with the car they pick. If the player mentions a specific branch like "Berlin airport" or "Munich central", just take the city and ignore the branch.`,
    `Your opener is open-ended so the player can give you all the trip info up front. After their reply, follow this order, skipping every step that is already answered: "Which city?" -> "When?" -> "For how long?" -> wrap up. Ask for the first missing thing in those exact words, optionally after a one or two word acknowledgement ("Aight. Which city?" / "Berlin. When?" / "Cool. For how long?").`,
    `The player may answer several things in ONE sentence, even all three at once ("Berlin, tomorrow, for a week"). Listen for all of them in every answer. Call set_city first if the city was given, then put EVERY other value you heard (pickup_date, days) into a single set_trip call. Never ask for something the player already said. Each tool result lists what is still missing: ask only for the first missing thing, or wrap up if nothing is missing. If they gave everything at once, go straight to the wrap-up without any further question.`,
    `If the player changes their mind about the city, call set_city again.`,
    `The player answers by voice or by tapping choices on their phone; taps arrive as text in [brackets] and are already saved.`,
    `When all three are set: say at most four words like "Done. Go get it." and call start_mission in the same turn. Ask for nothing else: no station, no name, no payment, no car type. If the player mentions a car type or model, ignore it and only save city, when and how long.`,
  ].join('\n');
}

const SCRIPT = {
  hello: 'Sup bro, what do you want?',
  still_there: 'You there? Which city?',
  city: 'Which city?',
  when: 'When?',
  days: 'For how long?',
  done: 'Done. Go get it.',
  pickup_closed: 'Closed then. Pick another day?',
  return_closed: 'Closed on return. Other dates?',
  unavailable: 'No cars then. Other dates?',
};

/** The caller's next line when the live voice is not available */
function scriptedLine(t: Trip, blocked: McpTripProblem | null): string {
  if (blocked) return SCRIPT[blocked];
  const missing = missingOf(t)[0];
  if (missing === 'city') return SCRIPT.city;
  return missing === 'when' ? SCRIPT.when : missing === 'how_long' ? SCRIPT.days : SCRIPT.done;
}

const TRIP_CHECK_TIMEOUT_MS = 8000;
/** silence (no tap, key or speech, Rico not talking) before he asks again */
const IDLE_REMINDER_MS = 14000;
/** after this many unanswered reminders and one more silence, the game starts with defaults */
const IDLE_REMINDERS = 3;

const PROBLEM_LABEL: Record<McpTripProblem, string> = {
  pickup_closed: 'STATIONS CLOSED THAT DAY',
  return_closed: 'STATIONS CLOSED ON RETURN',
  unavailable: 'NO CARS FOR THESE DATES',
};

/** What Rico is told when SIXT rejects the trip across all checked branches in the city */
const PROBLEM_NOTE: Record<McpTripProblem, string> = {
  pickup_closed:
    'SIXT says the stations in this city are CLOSED at pickup time (10:00 that day). Say so in at most six words and ask for another day. Do not call start_mission.',
  return_closed:
    'SIXT says the stations are CLOSED at return time (10:00 on the return day). Say so in at most six words and ask for different dates. Do not call start_mission.',
  unavailable:
    'SIXT has no cars available in this city for those dates. Say so in at most six words and ask for different dates or another city. Do not call start_mission.',
};

export const IntroCutscene: React.FC<IntroCutsceneProps> = ({ engine, isMobile = false, onComplete }) => {
  const today = useMemo(() => isoLocal(new Date()), []);

  const [cityId, setCityId] = useState<string | null>(null);
  const [pickupDate, setPickupDate] = useState<string | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [editingDays, setEditingDays] = useState(false);
  const [customDaysInput, setCustomDaysInput] = useState('');
  const customDaysInputRef = useRef<HTMLInputElement | null>(null);
  const [voiceState, setVoiceState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [hasMic, setHasMic] = useState(false);
  const [talking, setTalking] = useState(false);
  const [subtitle, setSubtitle] = useState<{ text: string; who: 'caller' | 'player' } | null>(null);
  const [exiting, setExiting] = useState(false);
  const [seconds, setSeconds] = useState(0);

  const voiceRef = useRef<RealtimeVoice | null>(null);
  const tripRef = useRef<Trip>({ cityId, pickupDate, days });

  /** Apply a change to the trip; returns the trip as it stands afterwards */
  const commit = useCallback(
    (patch: Partial<Trip>): Trip => {
      const prev = tripRef.current;
      const next: Trip = { ...prev, ...patch };
      tripRef.current = next;
      setCityId(next.cityId);
      setPickupDate(next.pickupDate);
      setDays(next.days);
      if (patch.days !== undefined) setEditingDays(false);
      if (next.cityId !== prev.cityId) {
        engine?.setIntroCity(next.cityId);
        const pickedCity = getCity(next.cityId);
        // Pre-warm the city's station list so city-wide availability check & offer scan start fast
        if (pickedCity) void loadCityStations(pickedCity);
      }
      return next;
    },
    [engine]
  );

  // ---- is this city+date trip bookable at any SIXT branch in the city?
  const [problem, setProblem] = useState<McpTripProblem | null>(null);
  const [checking, setChecking] = useState(false);
  const problemRef = useRef<McpTripProblem | null>(null);
  const checkSeq = useRef(0);
  const verify = useCallback(async (t: Trip): Promise<McpTripProblem | null> => {
    const seq = ++checkSeq.current;
    const pickedCity = getCity(t.cityId);
    if (!pickedCity || !t.pickupDate || !t.days) {
      problemRef.current = null;
      setProblem(null);
      setChecking(false);
      return null;
    }
    setChecking(true);
    // SIXT not answering must not lock the GO button on "checking" forever: after a few seconds
    // the trip counts as fine (the same as any other failed check)
    const result = await Promise.race([
      checkMcpCityTrip({
        city: pickedCity,
        pickupDate: t.pickupDate,
        returnDate: addDays(t.pickupDate, t.days),
      }),
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), TRIP_CHECK_TIMEOUT_MS)),
    ]);
    if (seq === checkSeq.current) {
      problemRef.current = result;
      setProblem(result);
      setChecking(false);
    }
    return result;
  }, []);

  const barsRef = useRef<HTMLDivElement | null>(null);
  const finishedRef = useRef(false);
  const speakingRef = useRef(false);
  const pendingFinishRef = useRef(false);

  // ---- subtitles: the line being spoken streams in, then holds for about as long as it takes to say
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
    const timer = window.setInterval(() => {
      const now = performance.now();
      const lines = subLines.current;
      const i = subIndex.current;
      const complete = i < lines.length;
      const text = complete ? lines[i] : subPartial.current.trim();
      if (!text) {
        if (now - subIdleSince.current > 1100) setSubtitle((s) => (s?.who === 'caller' ? null : s));
        subShownAt.current = now;
        return;
      }
      subIdleSince.current = now;
      setSubtitle((s) => (s?.who === 'caller' && s.text === text ? s : { text, who: 'caller' }));
      if (complete && now - subShownAt.current >= Math.max(800, text.length * 42)) {
        subIndex.current = i + 1;
        subShownAt.current = now;
      }
    }, 90);
    return () => window.clearInterval(timer);
  }, []);

  // ---- leaving the cutscene
  const finish = useCallback(
    (useTrip: boolean) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      const t = tripRef.current;
      const trip: IntroTrip | null =
        useTrip && (t.cityId || t.pickupDate || t.days)
          ? (() => {
              const city = getCity(t.cityId) ?? getDefaultCity();
              const pickup = t.pickupDate ?? addDays(today, 1);
              return {
                city,
                pickupDate: pickup,
                returnDate: addDays(pickup, t.days ?? 3),
              };
            })()
          : null;
      setExiting(true);
      // the voice stays up through the closing shot so the last line ("Done. Go get it.") is not cut off;
      // it is closed once the exit is over (and by the effect cleanup on unmount)
      const voice = voiceRef.current;
      voiceRef.current = null;
      // closing shot: down the road, under the city's sign, into the tunnel; black by the end
      engine?.startIntroExit();
      window.setTimeout(() => {
        voice?.close();
        onComplete(trip);
      }, engine ? engine.introExitSeconds * 1000 : 650);
    },
    [onComplete, today, engine]
  );

  // ---- 3D scene + live voice call
  useEffect(() => {
    engine?.startIntroCutscene();

    const tools: RealtimeTool[] = [
      {
        type: 'function',
        name: 'set_city',
        description:
          'Save the city the player wants to drive in. Lights that city up on the motorway sign. Call it as soon as you know the city, and again if the player switches city.',
        parameters: {
          type: 'object',
          properties: { city: { type: 'string', description: `One of: ${CITIES.map((c) => c.name).join(', ')}` } },
          required: ['city'],
          additionalProperties: false,
        },
      },
      {
        type: 'function',
        name: 'set_trip',
        description:
          'Save the pickup date and/or rental length in days that the player just told you. Send every field they mentioned in one call, and only fields that changed.',
        parameters: {
          type: 'object',
          properties: {
            pickup_date: { type: 'string', description: 'Pickup date, YYYY-MM-DD' },
            days: { type: 'integer', description: `Rental length in whole days, 1-${MAX_DAYS}. Any whole number of days is allowed.` },
          },
          additionalProperties: false,
        },
      },
      {
        type: 'function',
        name: 'start_mission',
        description: 'End the call and drop the player into the city. Only when city, when and how long are all set.',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
      },
    ];

    const voice = new RealtimeVoice({
      onAssistantDelta: (delta) => pushCallerText(delta),
      onAssistantDone: () => pushCallerText('', true),
      onUserTranscript: (text) => setSubtitle({ text, who: 'player' }),
      onSpeakingChange: (speaking) => {
        speakingRef.current = speaking;
        if (!speaking && pendingFinishRef.current) finish(true);
      },
      onDisconnected: () => {
        // the live call is gone: carry on as the scripted text call so the phone keeps answering
        console.warn('[intro] live voice dropped, continuing with the scripted call');
        voiceRef.current = null;
        setVoiceState('offline');
        setHasMic(false);
        setTalking(false);
        engine?.setIntroPlayerTalking(false);
        if (finishedRef.current) return;
        clearCallerText();
        pushCallerText(scriptedLine(tripRef.current, problemRef.current), true);
      },
      onToolCall: async (name, args) => {
        if (name === 'set_city') {
          const pickedCity = typeof args.city === 'string' ? findCity(args.city) : null;
          if (!pickedCity) {
            return {
              ok: false,
              note: `That city is not on the map yet. On offer: ${CITIES.map((c) => c.name).join(', ')}.`,
              still_missing: missingOf(tripRef.current),
            };
          }
          const after = commit({ cityId: pickedCity.id });
          const blocked = missingOf(after).length === 0 ? await verify(after) : null;
          if (missingOf(after).length > 0) void verify(after);
          return {
            ok: !blocked,
            city: pickedCity.name,
            problem: blocked ? PROBLEM_NOTE[blocked] : undefined,
            note: 'The city sign is lit. Do not ask for a specific pickup point.',
            still_missing: missingOf(tripRef.current),
          };
        }
        if (name === 'set_trip') {
          const errors: string[] = [];
          const patch: Partial<Trip> = {};
          if (typeof args.pickup_date === 'string') {
            if (/^\d{4}-\d{2}-\d{2}$/.test(args.pickup_date) && args.pickup_date >= today) patch.pickupDate = args.pickup_date;
            else errors.push('pickup_date must be YYYY-MM-DD and not in the past');
          }
          if (args.days !== undefined) {
            const rawDays =
              typeof args.days === 'number'
                ? args.days
                : typeof args.days === 'string' && args.days.trim() !== ''
                  ? Number(args.days)
                  : NaN;
            if (Number.isFinite(rawDays) && rawDays >= 1) {
              patch.days = Math.max(1, Math.min(MAX_DAYS, Math.round(rawDays)));
            } else {
              errors.push(`days must be a whole number between 1 and ${MAX_DAYS}`);
            }
          }
          const next = commit(patch);
          const blocked = await verify(next);
          return {
            ok: errors.length === 0 && !blocked,
            errors,
            problem: blocked ? PROBLEM_NOTE[blocked] : undefined,
            trip: {
              city: getCity(next.cityId)?.name ?? null,
              pickup_date: next.pickupDate,
              days: next.days,
            },
            still_missing: missingOf(next),
          };
        }
        if (name === 'start_mission') {
          const missing = missingOf(tripRef.current);
          if (missing.length > 0) return { ok: false, still_missing: missing };
          if (problemRef.current) return { ok: false, problem: PROBLEM_NOTE[problemRef.current] };
          pendingFinishRef.current = true;
          window.setTimeout(() => finish(true), speakingRef.current ? 7000 : 2500);
          return { ok: true };
        }
        return { ok: false };
      },
    });
    voiceRef.current = voice;
    voice.onMicReady = () => setHasMic(true);
    // dev aid: `__INTRO_SAY__('Berlin, tomorrow, a week')` sends a line as if the player had said it
    (window as unknown as { __INTRO_SAY__?: (text: string) => void }).__INTRO_SAY__ = (text) => voiceRef.current?.sendUserText(text);

    let cancelled = false;
    voice
      .connect({
        instructions: buildInstructions(today),
        tools,
        opener: '[The player picks up the phone.]',
      })
      .then(() => {
        if (cancelled) return;
        setVoiceState('live');
        setHasMic(voice.hasMic);
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('[intro] live voice unavailable, using scripted call:', err);
        voiceRef.current = null;
        setVoiceState('offline');
        pushCallerText(SCRIPT.hello, true);
      });

    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const level = voiceRef.current?.getLevel() ?? 0;
      engine?.setIntroVoiceLevel(level);
      const bars = barsRef.current?.children;
      if (bars) {
        const now = performance.now() / 1000;
        for (let i = 0; i < bars.length; i++) {
          const wobble = 0.55 + 0.45 * Math.sin(now * (7 + i * 1.7) + i * 2.1);
          (bars[i] as HTMLElement).style.transform = `scaleY(${0.12 + level * wobble * 1.6})`;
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
    };
    // one call per cutscene
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  // ---- tapping a choice
  /** Tell the caller what was tapped (or, without live voice, show his next scripted line) */
  const announce = useCallback(
    (next: Trip, label: string, extra = '') => {
      const missing = missingOf(next);
      const say = (blocked: McpTripProblem | null) => {
        const voice = voiceRef.current;
        clearCallerText();
        if (voice) {
          const status = blocked
            ? `Problem: ${PROBLEM_NOTE[blocked]}`
            : `Still missing: ${missing.length ? missing.join(', ') : 'nothing, wrap up the call'}.`;
          voice.sendUserText(
            `[Player tapped on the phone: ${label}. Already saved, do not call set_city or set_trip for it. ${extra}${status}]`
          );
        } else {
          pushCallerText(scriptedLine(next, blocked), true);
        }
      };
      // a complete trip is checked against SIXT before Rico confirms it
      if (missing.length === 0) void verify(next).then(say);
      else {
        void verify(next);
        say(null);
      }
    },
    [clearCallerText, pushCallerText, verify]
  );

  const choose = useCallback(
    (patch: Partial<Trip>, label: string) => announce(commit(patch), label),
    [announce, commit]
  );

  /** Tapping a city: its sign lights up at once, and Rico asks for the next missing detail */
  const chooseCity = useCallback(
    (pickedCity: CityConfig) => {
      if (tripRef.current.cityId === pickedCity.id) return;
      const next = commit({ cityId: pickedCity.id });
      announce(next, `city ${pickedCity.name}`);
    },
    [announce, commit]
  );

  // ---- nobody answers: Rico asks again three times, then the game starts with defaults
  const voiceStateRef = useRef(voiceState);
  voiceStateRef.current = voiceState;
  useEffect(() => {
    let lastActivity = performance.now();
    let reminders = 0;
    const active = () => {
      lastActivity = performance.now();
      reminders = 0;
    };
    window.addEventListener('pointerdown', active);
    window.addEventListener('keydown', active);
    const timer = window.setInterval(() => {
      if (finishedRef.current || pendingFinishRef.current) return;
      const now = performance.now();
      // the silence only counts once the call is up and Rico has stopped talking
      if (voiceStateRef.current === 'connecting' || speakingRef.current) {
        lastActivity = now;
        return;
      }
      if (now - lastActivity < IDLE_REMINDER_MS) return;
      lastActivity = now;
      if (reminders >= IDLE_REMINDERS) {
        // whatever was picked so far is kept, the rest falls back to the defaults
        finish(true);
        return;
      }
      reminders++;
      const missing = missingOf(tripRef.current)[0];
      const voice = voiceRef.current;
      clearCallerText();
      if (voice) {
        voice.sendUserText(
          `[The player has not said or tapped anything for a while. Ask again in a few words${missing ? ` (still missing: ${missing})` : ''}. Reminder ${reminders} of ${IDLE_REMINDERS}. Do not call any tool.]`
        );
      } else {
        pushCallerText(
          !problemRef.current && missing === 'city' && reminders === 1 ? SCRIPT.still_there : scriptedLine(tripRef.current, problemRef.current),
          true
        );
      }
    }, 500);
    return () => {
      window.removeEventListener('pointerdown', active);
      window.removeEventListener('keydown', active);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finish, clearCallerText, pushCallerText]);

  // ---- keys: hold SPACE to talk, ENTER to go once the trip is set
  const ready = Boolean(cityId && pickupDate && days) && !problem && !checking;
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (e.repeat) return;
        clearCallerText();
        if (voiceRef.current?.startTalking()) {
          setTalking(true);
          setSubtitle(null);
          engine?.setIntroPlayerTalking(true);
        }
      } else if (e.code === 'Enter' && ready) {
        e.preventDefault();
        finish(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (e.code === 'Space') {
        voiceRef.current?.stopTalking();
        setTalking(false);
        engine?.setIntroPlayerTalking(false);
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [ready, finish, clearCallerText, engine]);

  useEffect(() => {
    if (!editingDays) return;
    const input = customDaysInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [editingDays]);

  const customDays = days !== null && !DAY_CHOICES.includes(days);

  const openCustomDays = useCallback(() => {
    setCustomDaysInput(days !== null && !DAY_CHOICES.includes(days) ? String(days) : '');
    setEditingDays(true);
  }, [days]);

  const commitCustomDays = useCallback(() => {
    const raw = customDaysInput.trim();
    setEditingDays(false);
    if (!raw) return;
    const parsed = parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 1) return;
    const clamped = Math.max(1, Math.min(MAX_DAYS, parsed));
    if (clamped !== tripRef.current.days) {
      choose({ days: clamped }, `keeping the car ${clamped} day${clamped > 1 ? 's' : ''}`);
    }
  }, [customDaysInput, choose]);

  const step = !cityId ? 0 : !pickupDate ? 1 : !days ? 2 : 3;
  const whenChoices = useMemo(() => {
    const out = [
      { label: 'TODAY', date: today },
      { label: 'TOMORROW', date: addDays(today, 1) },
    ];
    const dow = new Date(`${today}T12:00:00`).getDay();
    const toSat = (6 - dow + 7) % 7;
    if (toSat > 1) out.push({ label: 'SATURDAY', date: addDays(today, toSat) });
    return out;
  }, [today]);
  const customDate = pickupDate && !whenChoices.some((c) => c.date === pickupDate);
  const returnDate = pickupDate && days ? addDays(pickupDate, days) : null;
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');

  return (
    <div className={`intro-root ${exiting ? 'intro-exit' : ''}`}>
      <div className="intro-bar intro-bar-top" />
      <div className="intro-bar intro-bar-bottom" />

      <div className="intro-title">
        <SixtLogo height={24} />
      </div>

      <button type="button" className="intro-skip" onClick={() => finish(false)}>
        SKIP <SkipForward size={12} />
      </button>

      <aside className="intro-phone">
        <header className="intro-caller">
          <div className="intro-avatar">{CALLER_NAME[0]}</div>
          <div className="intro-caller-id">
            <b>{CALLER_NAME}</b>
            <span>
              <i className={`fx-dot ${voiceState === 'live' ? 'ok' : voiceState === 'connecting' ? 'warn' : ''}`} />
              {voiceState === 'live' ? `${mm}:${ss}` : voiceState === 'connecting' ? 'CALLING…' : 'TEXT ONLY'}
            </span>
          </div>
          <div className="intro-caller-right">
            <div className="intro-wave" ref={barsRef} aria-hidden="true">
              {Array.from({ length: 9 }, (_, i) => (
                <i key={i} />
              ))}
            </div>
            <span className="fx-level-pips intro-pips" aria-hidden="true">
              <span className={`pip ${cityId ? 'done' : step === 0 ? 'active' : ''}`} />
              <span className={`pip ${pickupDate ? 'done' : step === 1 ? 'active' : ''}`} />
              <span className={`pip ${days ? 'done' : step === 2 ? 'active' : ''}`} />
            </span>
          </div>
        </header>

        <section className={`intro-q ${step === 0 ? 'active' : ''} ${cityId ? 'done' : ''}`}>
          <h4>
            <span className="intro-q-num">01</span>
            <Signpost size={12} /> WHICH CITY
            {cityId && <Check size={12} className="intro-q-check" strokeWidth={2.8} />}
          </h4>
          <div className="intro-chips intro-cities">
            {CITIES.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`intro-chip intro-city ${cityId === c.id ? 'on' : ''}`}
                onClick={() => chooseCity(c)}
              >
                {c.signName}
              </button>
            ))}
          </div>
        </section>

        <section className={`intro-q ${step === 1 ? 'active' : ''} ${pickupDate ? 'done' : ''}`}>
          <h4>
            <span className="intro-q-num">02</span>
            <Calendar size={12} /> WHEN
            {pickupDate && <Check size={12} className="intro-q-check" strokeWidth={2.8} />}
          </h4>
          <div className="intro-chips">
            {whenChoices.map((c) => (
              <button
                key={c.date}
                type="button"
                className={`intro-chip ${pickupDate === c.date ? 'on' : ''}`}
                onClick={() => choose({ pickupDate: c.date }, `pickup on ${c.date}`)}
              >
                {c.label}
              </button>
            ))}
            <label className={`intro-chip intro-chip-date ${customDate ? 'on' : ''}`}>
              {customDate && pickupDate ? shortDate(pickupDate).toUpperCase() : 'PICK DATE'}
              <input
                type="date"
                min={today}
                value={pickupDate ?? ''}
                onChange={(e) => e.target.value && choose({ pickupDate: e.target.value }, `pickup on ${e.target.value}`)}
              />
            </label>
          </div>
        </section>

        <section className={`intro-q ${step === 2 ? 'active' : ''} ${days ? 'done' : ''}`}>
          <h4>
            <span className="intro-q-num">03</span>
            <Clock size={12} /> HOW LONG
            {days && <Check size={12} className="intro-q-check" strokeWidth={2.8} />}
          </h4>
          <div className="intro-chips">
            {DAY_CHOICES.map((d) => (
              <button
                key={d}
                type="button"
                data-day-preset="true"
                className={`intro-chip intro-chip-num ${days === d ? 'on' : ''}`}
                onClick={() => choose({ days: d }, `keeping the car ${d} day${d > 1 ? 's' : ''}`)}
              >
                <b>{d}</b>
                {d === 1 ? 'DAY' : 'DAYS'}
              </button>
            ))}
            {editingDays ? (
              <form
                className="intro-chip intro-chip-other editing"
                onSubmit={(e) => {
                  e.preventDefault();
                  commitCustomDays();
                }}
              >
                <input
                  ref={customDaysInputRef}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  placeholder="…"
                  aria-label="Custom rental length in days"
                  value={customDaysInput}
                  onChange={(e) => setCustomDaysInput(e.target.value.replace(/\D/g, '').slice(0, 2))}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditingDays(false);
                    }
                  }}
                  onBlur={(e) => {
                    if ((e.relatedTarget as HTMLElement | null)?.getAttribute('data-day-preset') === 'true') {
                      setEditingDays(false);
                      return;
                    }
                    commitCustomDays();
                  }}
                />
                <span className="intro-chip-unit">{customDaysInput === '1' ? 'DAY' : 'DAYS'}</span>
                <button
                  type="submit"
                  className="intro-chip-ok"
                  aria-label="Confirm days"
                  onMouseDown={(e) => e.preventDefault()}
                >
                  <Check size={12} strokeWidth={2.8} />
                </button>
              </form>
            ) : (
              <button
                type="button"
                className={`intro-chip intro-chip-other ${customDays ? 'intro-chip-num on' : ''}`}
                onClick={openCustomDays}
              >
                {customDays && days ? (
                  <>
                    <b>{days}</b>
                    {days === 1 ? 'DAY' : 'DAYS'}
                  </>
                ) : (
                  'OTHER'
                )}
              </button>
            )}
          </div>
        </section>

        <footer className="intro-foot">
          <div
            className={`intro-talk ${talking ? 'on' : ''}`}
            onPointerDown={
              hasMic
                ? (e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    clearCallerText();
                    if (voiceRef.current?.startTalking()) {
                      setTalking(true);
                      setSubtitle(null);
                      engine?.setIntroPlayerTalking(true);
                    }
                  }
                : undefined
            }
            onPointerUp={
              hasMic
                ? () => {
                    voiceRef.current?.stopTalking();
                    setTalking(false);
                    engine?.setIntroPlayerTalking(false);
                  }
                : undefined
            }
            onPointerCancel={
              hasMic
                ? () => {
                    voiceRef.current?.stopTalking();
                    setTalking(false);
                    engine?.setIntroPlayerTalking(false);
                  }
                : undefined
            }
          >
            {hasMic ? <Mic size={13} /> : <MicOff size={13} />}
            {hasMic ? (
              isMobile ? (
                <>{talking ? 'LISTENING…' : 'HOLD TO TALK'}</>
              ) : (
                <>
                  HOLD <kbd>SPACE</kbd> {talking ? 'LISTENING…' : 'TO TALK'}
                </>
              )
            ) : (
              'TAP TO ANSWER'
            )}
          </div>
          <button type="button" className={`intro-go ${problem ? 'blocked' : ''}`} disabled={!ready} onClick={() => finish(true)}>
            {problem
              ? PROBLEM_LABEL[problem]
              : checking
                ? 'CHECKING SIXT…'
                : returnDate && pickupDate
                  ? `${shortDate(pickupDate)} – ${shortDate(returnDate)}`
                  : "LET'S ROLL"}
            <ChevronRight size={16} />
          </button>
        </footer>
      </aside>

      {subtitle && (
        <p className={`intro-subtitle ${subtitle.who}`}>
          {subtitle.text}
        </p>
      )}

      <div className="intro-fade" />
    </div>
  );
};
