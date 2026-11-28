import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronRight, Clock, CornerDownLeft, MapPin, Mic, MicOff, SkipForward } from 'lucide-react';
import { GameEngine } from '../engine/GameEngine';
import { RealtimeTool, RealtimeVoice } from '../intro/realtimeVoice';
import { checkMcpTrip, McpTripProblem, searchMcpStations } from '../mcp/sixtMcpService';
import { McpFleetState, McpStation } from '../types/mcp';
import { SixtLogo } from './SixtLogo';

export interface IntroTrip {
  locationId: string;
  station: McpStation;
  /** null = the car comes back where it was picked up */
  returnStation: McpStation | null;
  pickupDate: string;
  returnDate: string;
}

interface IntroCutsceneProps {
  engine: GameEngine | null;
  mcpFleet: McpFleetState;
  onComplete: (trip: IntroTrip | null) => void;
}

/** The caller: an original character, voiced by an OpenAI Realtime preset voice */
const CALLER_NAME = 'RICO';

const FALLBACK_STATIONS: McpStation[] = [
  { locationId: 'BRANCH:11', title: 'Munich Airport', type: 'airport' },
];
const DAY_CHOICES = [1, 2, 3, 5, 7, 14];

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

function shortTitle(title: string): string {
  return title.replace(/^(Munich|München)\s+/i, '');
}

/** Free-text place box: Enter sends the text to the SIXT MCP station search */
const PlaceInput: React.FC<{
  placeholder: string;
  busy: boolean;
  miss: boolean;
  onSubmit: (query: string) => void;
}> = ({ placeholder, busy, miss, onSubmit }) => {
  const [value, setValue] = useState('');
  return (
    <form
      className={`intro-place ${miss ? 'miss' : ''}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || !value.trim()) return;
        onSubmit(value.trim());
        setValue('');
      }}
    >
      <input
        type="text"
        value={value}
        maxLength={60}
        placeholder={busy ? 'SEARCHING…' : miss ? 'NO STATION THERE' : placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </form>
  );
};

function buildInstructions(stations: McpStation[], today: string): string {
  const weekday = new Date(`${today}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long' });
  return [
    `You are ${CALLER_NAME}, a fictional character in the open-world crime-comedy game "SIXT City". You are the player's fixer: the guy who always knows a guy and always has the keys. Gravel in the voice, fast mouth, big swagger, dry street humour, a bit impatient, secretly loyal. You are on a phone call with the player, who just dropped into a car in Munich.`,
    `Voice: low, raspy, clipped, at a normal speaking pace. Casual street talk, mild swearing like "damn" is fine. No filler, no small talk.`,
    `Your first line is exactly: "${SCRIPT.hello}"`,
    `After that first line, HARD LIMIT: every turn is at most 6 words. Never repeat back what the player chose. Never explain. No lists, no emojis, no stage directions. Never mention rules, limits, tools or formats. Speak English unless the player speaks another language, then switch to it.`,
    `Call tools silently: never announce that you are saving, checking or locking something in before a tool call.`,
    `Your only job on this call is to learn three things so you can line up cars:`,
    `1. WHERE they pick the car up. Nearby SIXT stations: ${stations.map((s) => `"${s.title}" (location_id ${s.locationId})`).join(', ')}. Do not list them unless asked. The player may name ANY other place instead (a town like Erding, an airport, another city): then call find_station with just the place name. One match: save it with set_trip. Several: name up to three and let them pick. None: say there is no SIXT there and ask for another place. Never invent a location_id.`,
    `2. WHEN they pick it up. Today is ${weekday}, ${today}. Work out dates like "tomorrow" or "Friday" yourself. If they give a past date, roast them and ask again.`,
    `3. HOW LONG they keep it, in whole days (1 to 30). Convert "a week" to 7, "the weekend" to 2, and so on.`,
    `Your opener is open-ended so the player can give you all the trip info up front. After their reply, follow this order, skipping every step that is already answered: "Where?" -> "When?" -> "For how long?" -> wrap up. Ask for the first missing thing in those exact words, optionally after a one or two word acknowledgement ("Aight. Where?" / "Aight. When?" / "Cool. For how long?").`,
    `The player may answer several things in ONE sentence, even all three at once ("airport, tomorrow, for a week"). Listen for all three in every answer. Put EVERY value you heard into a single set_trip call (after find_station first if the place is not in your list). Never ask for something the player already said. The tool result lists what is still missing: ask only for the first missing thing, or wrap up if nothing is missing. If they gave everything at once, go straight to the wrap-up without any further question.`,
    `The player answers by voice or by tapping choices on their phone; taps arrive as text in [brackets] and are already saved.`,
    `The car is returned where it was picked up. Do not ask about drop-off. Only if the player brings up a different drop-off place: find it with find_station and save it with set_trip return_location_id ("same" resets it).`,
    `When all three are set: say at most four words like "Done. Go get it." and call start_mission in the same turn. Ask for nothing else: no name, no payment, no car type. If the player mentions a car type or model, ignore it and only save where, when and how long.`,
  ].join('\n');
}

const SCRIPT = {
  hello: 'Sup bro, what do you want?',
  still_there: 'You there? Where do you want it?',
  where: 'Where?',
  when: 'When?',
  days: 'For how long?',
  done: 'Done. Go get it.',
  pickup_closed: 'Closed then. Other day or spot?',
  return_closed: 'Drop-off closed. Change it.',
  unavailable: 'No cars. Change something.',
};

const TRIP_CHECK_TIMEOUT_MS = 8000;
/** silence (no tap, key or speech, Rico not talking) before he asks again */
const IDLE_REMINDER_MS = 14000;
/** after this many unanswered reminders and one more silence, the game starts with defaults */
const IDLE_REMINDERS = 3;

const PROBLEM_LABEL: Record<McpTripProblem, string> = {
  pickup_closed: 'PICKUP STATION CLOSED',
  return_closed: 'DROP-OFF STATION CLOSED',
  unavailable: 'NO CARS FOR THIS TRIP',
};

/** What Rico is told when SIXT rejects the trip */
const PROBLEM_NOTE: Record<McpTripProblem, string> = {
  pickup_closed:
    'SIXT says the pickup station is CLOSED at pickup time (10:00 that day). Say so in at most six words and ask for another day or station. Do not call start_mission.',
  return_closed:
    'SIXT says the drop-off station is CLOSED at return time (10:00 on the return day). Say so in at most six words and ask for a change. Do not call start_mission.',
  unavailable:
    'SIXT has no cars for this station and date combination. Say so in at most six words and ask for a change. Do not call start_mission.',
};

export const IntroCutscene: React.FC<IntroCutsceneProps> = ({ engine, mcpFleet, onComplete }) => {
  const stations = mcpFleet.stations.length > 0 ? mcpFleet.stations : FALLBACK_STATIONS;
  const today = useMemo(() => isoLocal(new Date()), []);

  const [locationId, setLocationId] = useState<string | null>(null);
  const [returnId, setReturnId] = useState<string | null>(null);
  /** stations found through the MCP search during this call */
  const [found, setFound] = useState<McpStation[]>([]);
  const [searching, setSearching] = useState<'pickup' | 'return' | null>(null);
  const [searchMiss, setSearchMiss] = useState<'pickup' | 'return' | null>(null);
  const [pickupDate, setPickupDate] = useState<string | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [voiceState, setVoiceState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [hasMic, setHasMic] = useState(false);
  const [talking, setTalking] = useState(false);
  const [subtitle, setSubtitle] = useState<{ text: string; who: 'caller' | 'player' } | null>(null);
  const [exiting, setExiting] = useState(false);
  const [seconds, setSeconds] = useState(0);

  const voiceRef = useRef<RealtimeVoice | null>(null);
  const tripRef = useRef({ locationId, returnId, pickupDate, days });
  tripRef.current = { locationId, returnId, pickupDate, days };
  const stationsRef = useRef(stations);
  stationsRef.current = stations;
  const knownRef = useRef(new Map<string, McpStation>());
  for (const st of stations) if (!knownRef.current.has(st.locationId)) knownRef.current.set(st.locationId, st);

  // ---- is this exact trip bookable? asked of the MCP as soon as where/when/how long are all set
  const [problem, setProblem] = useState<McpTripProblem | null>(null);
  const [checking, setChecking] = useState(false);
  const problemRef = useRef<McpTripProblem | null>(null);
  const checkSeq = useRef(0);
  type Trip = { locationId: string | null; returnId: string | null; pickupDate: string | null; days: number | null };

  const verify = useCallback(async (t: Trip): Promise<McpTripProblem | null> => {
    const seq = ++checkSeq.current;
    if (!t.locationId || !t.pickupDate || !t.days) {
      problemRef.current = null;
      setProblem(null);
      setChecking(false);
      return null;
    }
    setChecking(true);
    // SIXT not answering must not lock the GO button on "checking" forever: after a few seconds
    // the trip counts as fine (the same as any other failed check)
    const result = await Promise.race([
      checkMcpTrip({
        pickupId: t.locationId,
        returnId: t.returnId ?? t.locationId,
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

  /** Look a free-text place up in the SIXT MCP and remember what comes back */
  const lookUp = useCallback(async (query: string): Promise<McpStation[]> => {
    const matches = (await searchMcpStations(query)).slice(0, 5);
    for (const m of matches) knownRef.current.set(m.locationId, m);
    if (matches.length > 0) {
      setFound((prev) => [...prev, ...matches.filter((m) => !prev.some((p) => p.locationId === m.locationId))]);
    }
    return matches;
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
      const trip =
        useTrip && (t.locationId || t.pickupDate || t.days)
          ? (() => {
              const pickup = t.pickupDate ?? addDays(today, 1);
              const station = (t.locationId && knownRef.current.get(t.locationId)) || stationsRef.current[0];
              const back = t.returnId && t.returnId !== station.locationId ? knownRef.current.get(t.returnId) ?? null : null;
              return {
                locationId: station.locationId,
                station,
                returnStation: back,
                pickupDate: pickup,
                returnDate: addDays(pickup, t.days ?? 3),
              };
            })()
          : null;
      setExiting(true);
      voiceRef.current?.close();
      voiceRef.current = null;
      window.setTimeout(() => onComplete(trip), 650);
    },
    [onComplete, today]
  );

  const missingOf = (t: { locationId: string | null; pickupDate: string | null; days: number | null }) =>
    [!t.locationId && 'where', !t.pickupDate && 'when', !t.days && 'how_long'].filter(Boolean) as string[];

  // ---- 3D scene + live voice call
  useEffect(() => {
    engine?.startIntroCutscene();

    const tools: RealtimeTool[] = [
      {
        type: 'function',
        name: 'set_trip',
        description: 'Save what the player just told you about their rental. Send every field they mentioned in one call (one, two or all three), and only fields that changed.',
        parameters: {
          type: 'object',
          properties: {
            location_id: { type: 'string', description: 'location_id of the pickup station' },
            return_location_id: {
              type: 'string',
              description: 'location_id of a different drop-off station, or "same" to return at the pickup station',
            },
            pickup_date: { type: 'string', description: 'Pickup date, YYYY-MM-DD' },
            days: { type: 'integer', description: 'Rental length in days, 1-30' },
          },
          additionalProperties: false,
        },
      },
      {
        type: 'function',
        name: 'find_station',
        description:
          'Search SIXT stations by place name (town, city, airport, district) when the player names a place that is not in your list. Returns matching stations, best match first.',
        parameters: {
          type: 'object',
          properties: { query: { type: 'string', description: 'Place name only, e.g. "Erding"' } },
          required: ['query'],
          additionalProperties: false,
        },
      },
      {
        type: 'function',
        name: 'start_mission',
        description: 'End the call and drop the player into the city. Only when where, when and how long are all set.',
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
        const missing = missingOf(tripRef.current)[0];
        clearCallerText();
        pushCallerText(
          problemRef.current
            ? SCRIPT[problemRef.current]
            : missing === 'where' ? SCRIPT.where : missing === 'when' ? SCRIPT.when : missing === 'how_long' ? SCRIPT.days : SCRIPT.done,
          true
        );
      },
      onToolCall: async (name, args) => {
        if (name === 'find_station') {
          const query = typeof args.query === 'string' ? args.query : '';
          try {
            const matches = await lookUp(query);
            return {
              ok: matches.length > 0,
              matches: matches.map((m) => ({ location_id: m.locationId, title: m.title, type: m.type })),
              note: matches.length === 0 ? 'No SIXT station found for that place.' : undefined,
            };
          } catch {
            return { ok: false, matches: [], note: 'Station search is down. Offer the nearby stations instead.' };
          }
        }
        const next = { ...tripRef.current };
        if (name === 'set_trip') {
          const errors: string[] = [];
          const resolve = (value: unknown): McpStation | null => {
            if (typeof value !== 'string') return null;
            const all = [...knownRef.current.values()];
            return all.find((s) => s.locationId === value || s.title.toLowerCase() === value.toLowerCase()) ?? null;
          };
          if (typeof args.location_id === 'string') {
            const match = resolve(args.location_id);
            if (match) next.locationId = match.locationId;
            else errors.push('unknown location_id: use find_station first');
          }
          if (typeof args.return_location_id === 'string') {
            if (args.return_location_id.toLowerCase() === 'same') next.returnId = null;
            else {
              const match = resolve(args.return_location_id);
              if (match) next.returnId = match.locationId;
              else errors.push('unknown return_location_id: use find_station first');
            }
          }
          if (typeof args.pickup_date === 'string') {
            if (/^\d{4}-\d{2}-\d{2}$/.test(args.pickup_date) && args.pickup_date >= today) next.pickupDate = args.pickup_date;
            else errors.push('pickup_date must be YYYY-MM-DD and not in the past');
          }
          if (typeof args.days === 'number') {
            next.days = Math.max(1, Math.min(30, Math.round(args.days)));
          }
          tripRef.current = next;
          setLocationId(next.locationId);
          setReturnId(next.returnId);
          setPickupDate(next.pickupDate);
          setDays(next.days);
          const title = (id: string | null) => (id ? knownRef.current.get(id)?.title ?? id : null);
          const blocked = await verify(next);
          return {
            ok: errors.length === 0 && !blocked,
            errors,
            problem: blocked ? PROBLEM_NOTE[blocked] : undefined,
            trip: {
              pickup: title(next.locationId),
              drop_off: title(next.returnId) ?? 'same as pickup',
              pickup_date: next.pickupDate,
              days: next.days,
            },
            still_missing: missingOf(next),
          };
        }
        if (name === 'start_mission') {
          const missing = missingOf(next);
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

    let cancelled = false;
    voice
      .connect({
        instructions: buildInstructions(stationsRef.current, today),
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
  const choose = useCallback(
    (patch: { locationId?: string; returnId?: string | null; pickupDate?: string; days?: number }, label: string) => {
      const next = { ...tripRef.current, ...patch };
      tripRef.current = next;
      if (patch.locationId !== undefined) setLocationId(patch.locationId);
      if (patch.returnId !== undefined) setReturnId(patch.returnId);
      if (patch.pickupDate !== undefined) setPickupDate(patch.pickupDate);
      if (patch.days !== undefined) setDays(patch.days);
      const missing = missingOf(next);

      const say = (blocked: McpTripProblem | null) => {
        const voice = voiceRef.current;
        clearCallerText();
        if (voice) {
          const status = blocked
            ? `Problem: ${PROBLEM_NOTE[blocked]}`
            : `Still missing: ${missing.length ? missing.join(', ') : 'nothing, wrap up the call'}.`;
          voice.sendUserText(`[Player tapped on the phone: ${label}. Already saved, do not call set_trip for it. ${status}]`);
        } else {
          const line = blocked
            ? SCRIPT[blocked]
            : missing[0] === 'where' ? SCRIPT.where : missing[0] === 'when' ? SCRIPT.when : missing[0] === 'how_long' ? SCRIPT.days : SCRIPT.done;
          pushCallerText(line, true);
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
          problemRef.current
            ? SCRIPT[problemRef.current]
            : missing === 'where'
              ? reminders === 1 && !tripRef.current.pickupDate && !tripRef.current.days ? SCRIPT.still_there : SCRIPT.where
              : missing === 'when' ? SCRIPT.when : missing === 'how_long' ? SCRIPT.days : SCRIPT.done,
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

  // ---- typing a place: the MCP search picks the station, best match wins
  const searchPlace = useCallback(
    async (purpose: 'pickup' | 'return', query: string) => {
      if (!query.trim()) return;
      setSearching(purpose);
      setSearchMiss(null);
      try {
        const [best] = await lookUp(query);
        if (!best) {
          setSearchMiss(purpose);
          voiceRef.current?.sendUserText(`[Player typed "${query}" as ${purpose} place: no SIXT station found. Tell them in one line and ask for another place.]`);
        } else if (purpose === 'pickup') {
          choose({ locationId: best.locationId }, `pickup at ${best.title} (searched "${query}")`);
        } else {
          choose({ returnId: best.locationId }, `drop-off at ${best.title} (searched "${query}")`);
        }
      } catch {
        setSearchMiss(purpose);
      } finally {
        setSearching(null);
      }
    },
    [choose, lookUp]
  );

  // ---- keys: hold SPACE to talk, ENTER to go once the trip is set
  const ready = Boolean(locationId && pickupDate && days) && !problem && !checking;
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

  const step = !locationId ? 0 : !pickupDate ? 1 : !days ? 2 : 3;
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
  // default stations, plus whichever searched station is currently picked
  const pickupChips = useMemo(() => {
    const base = stations.slice(0, 5);
    const picked = locationId ? found.find((f) => f.locationId === locationId) : undefined;
    return picked && !base.some((b) => b.locationId === picked.locationId) ? [...base, picked] : base;
  }, [stations, found, locationId]);
  const returnStation = returnId && returnId !== locationId ? knownRef.current.get(returnId) ?? null : null;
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
        <span className="intro-title-text">PROLOGUE · THE CALL</span>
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
          <div className="intro-wave" ref={barsRef} aria-hidden="true">
            {Array.from({ length: 9 }, (_, i) => (
              <i key={i} />
            ))}
          </div>
        </header>

        <section className={`intro-q ${step === 0 ? 'active' : ''} ${locationId ? 'done' : ''}`}>
          <h4>
            <MapPin size={12} /> WHERE
          </h4>
          <div className="intro-chips">
            {pickupChips.map((s) => (
              <button
                key={s.locationId}
                type="button"
                className={`intro-chip ${locationId === s.locationId ? 'on' : ''}`}
                onClick={() => choose({ locationId: s.locationId }, `pickup at ${s.title}`)}
              >
                {shortTitle(s.title)}
              </button>
            ))}
            <PlaceInput
              placeholder="OTHER PLACE…"
              busy={searching === 'pickup'}
              miss={searchMiss === 'pickup'}
              onSubmit={(q) => void searchPlace('pickup', q)}
            />
          </div>
          <div className="intro-return">
            <span>
              <CornerDownLeft size={11} /> DROP-OFF
            </span>
            <button
              type="button"
              className={`intro-chip ${!returnStation ? 'on' : ''}`}
              onClick={() => returnStation && choose({ returnId: null }, 'drop-off at the pickup station again')}
            >
              SAME
            </button>
            {returnStation && (
              <button type="button" className="intro-chip on">
                {shortTitle(returnStation.title)}
              </button>
            )}
            <PlaceInput
              placeholder="ELSEWHERE…"
              busy={searching === 'return'}
              miss={searchMiss === 'return'}
              onSubmit={(q) => void searchPlace('return', q)}
            />
          </div>
        </section>

        <section className={`intro-q ${step === 1 ? 'active' : ''} ${pickupDate ? 'done' : ''}`}>
          <h4>
            <Calendar size={12} /> WHEN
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
            <Clock size={12} /> HOW LONG
          </h4>
          <div className="intro-chips">
            {DAY_CHOICES.map((d) => (
              <button
                key={d}
                type="button"
                className={`intro-chip intro-chip-num ${days === d ? 'on' : ''}`}
                onClick={() => choose({ days: d }, `keeping the car ${d} day${d > 1 ? 's' : ''}`)}
              >
                <b>{d}</b>
                {d === 1 ? 'DAY' : 'DAYS'}
              </button>
            ))}
          </div>
        </section>

        <footer className="intro-foot">
          <div className={`intro-talk ${talking ? 'on' : ''}`}>
            {hasMic ? <Mic size={13} /> : <MicOff size={13} />}
            {hasMic ? (
              <>
                HOLD <kbd>SPACE</kbd> {talking ? 'LISTENING…' : 'TO TALK'}
              </>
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
