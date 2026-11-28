import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getSelectedMapId, MAP_LABELS } from '../world/GameMap';
import { Mic, MicOff, Phone, PhoneOff } from 'lucide-react';
import { voiceDucking } from '../audio/voiceDucking';
import { GameEngine } from '../engine/GameEngine';
import { RealtimeTool, RealtimeVoice } from '../intro/realtimeVoice';
import { sixtMcpStore } from '../mcp/sixtMcpService';
import { HudSnapshot, VehicleConfig } from '../types/game';
import { KIND_COLORS, UpsellItemDef, shortPrice } from '../upsell/upsellCatalog';
import { upsellIconImageUrl } from '../upsell/upsellIcons';
import { upsellStore } from '../upsell/upsellStore';
import { useUpsellVersion } from './UpsellHud';
import { Incident, carReport, incidentSince, lastEventNumber, pitchRules, readContext } from './caraContext';

/**
 * Cara, the SIXT concierge: a live voice call (OpenAI Realtime) while you are in the world.
 * She rings at random moments inside fixed time windows while you drive. You cannot ring her.
 * She asks about your trip ("bringing your dog?"); a yes books the matching option straight
 * into the car's SIXT MCP draft, and you drive through its token.
 * She sees the car live (caraContext): its health and damage, how you drive, what just happened.
 * That decides what she asks first and how, she answers questions about it, reacts to a crash
 * during the call and rings shortly after one.
 */

/**
 * Pick up / tap yes / hold to talk. Outside a call E enters / leaves the car and R is the radio:
 * while Cara rings or is on the line both keys belong to the phone (engine.setCallKeys).
 */
export const CARA_CALL_KEY = 'KeyE';
/** Decline the ring / hang up: Cara stops at once */
export const CARA_HANGUP_KEY = 'KeyR';

const CALLER_NAME = 'CARA';
const SESSION_URL = '/api/cara/realtime-session';

/**
 * When Cara rings: a random second inside the window, counted in seconds of driving since the
 * last call ended. ?cara=<seconds> in the URL sets the first call (demo).
 */
const CALL_WINDOWS: Record<'first' | 'next' | 'afterDecline' | 'afterIncident', [number, number]> = {
  first: [60, 90],
  next: [150, 210],
  afterDecline: [240, 330],
  /** a major crash, a rollover, a swim: she rings while it still hurts */
  afterIncident: [10, 16],
};
/** no second ring right after a call, incident or not */
const INCIDENT_CALL_GAP_S = 90;
/** a crash during the call is old news after this long */
const INCIDENT_NOTE_MAX_AGE_MS = 8000;
/** questions that take over the call when the car just got hurt */
const URGENT_ITEMS = new Set(['protection_all', 'protection_smart', 'roadside_help']);
const RING_SECONDS = 14;
const QUESTIONS_PER_CALL = 3;
/** holding the key this long opens the mic; shorter is a tap (yes) */
const TALK_HOLD_MS = 170;
const SYNC_WAIT_MS = 2600;

type Phase = 'idle' | 'ringing' | 'connecting' | 'live' | 'ended';

/** Options Cara can book, by the id the voice model uses */
const ITEM_KEYS: Record<string, string> = {
  pet: 'addon:VB',
  extra_driver: 'addon:AD',
  child_seat: 'addon:CS',
  baby_seat: 'addon:BS',
  booster_seat: 'addon:BO',
  gps: 'addon:NG',
  snow_chains: 'addon:SC',
  ski_rack: 'addon:SR',
  cross_border: 'addon:UF',
  roadside_help: 'addon:BC',
  interior_cover: 'addon:BQ',
  refuel_service: 'addon:FF',
  priority_service: 'addon:M1',
  terminal_dropoff: 'addon:C2',
  protection_basic: 'pkg:1',
  protection_smart: 'pkg:2',
  protection_all: 'pkg:3',
};
const CHECKOUT = 'checkout';

interface Pitch {
  /** item id (ITEM_KEYS) or CHECKOUT */
  id: string;
  /** the nudge: a question about the trip where "yes" means the option is needed */
  ask: string;
  /** declined together (the two protection questions) */
  group?: string;
}

/** Declined together: one "no" to cover is a no to every package */
const groupOf = (id: string) => (id.startsWith('protection_') ? 'protection' : id);

const CHECKOUT_PITCH: Pitch = { id: CHECKOUT, ask: 'Wanna seal the deal right now?' };

function randomIn([min, max]: [number, number]): number {
  return Math.round(min + Math.random() * (max - min));
}

function firstCallDelay(): number {
  const forced = Number(new URLSearchParams(window.location.search).get('cara'));
  return Number.isFinite(forced) && forced > 0 ? forced : randomIn(CALL_WINDOWS.first);
}

const heldTierOf = (vehicleId: string) => Math.max(0, ...upsellStore.getItems(vehicleId).map((i) => i.def.tier ?? 0));

/** Questions still worth asking for this car, the one that fits its state and the driving best first */
function pitchQueue(vehicle: VehicleConfig, hud: HudSnapshot, declined: Set<string>): Pitch[] {
  const ctx = readContext(hud);
  if (!ctx || ctx.vehicle.id !== vehicle.id) return [];
  const catalog = upsellStore.getCatalog(vehicle.id);
  const heldKeys = new Set(upsellStore.getItems(vehicle.id).map((i) => i.def.key));
  const heldTier = heldTierOf(vehicle.id);
  const month = new Date(`${sixtMcpStore.getState().pickupDate}T12:00:00`).getMonth();
  return pitchRules(Number.isNaN(month) ? new Date().getMonth() : month)
    .map((rule) => ({ rule, score: rule.score(ctx) }))
    .filter(({ rule, score }) => {
      const def = catalog.get(ITEM_KEYS[rule.id]);
      if (score <= 0 || !def || heldKeys.has(def.key)) return false;
      if (declined.has(`${vehicle.id}:${groupOf(rule.id)}`)) return false;
      if (def.tier && heldTier >= def.tier) return false;
      if (def.isProtectionAddon && heldTier === 3) return false;
      // no snow chains in summer (same rule as the booking store)
      if (def.code === 'SC' && month >= 4 && month <= 8) return false;
      return true;
    })
    .sort((x, y) => y.score - x.score)
    .map(({ rule }) => ({ id: rule.id, group: rule.group, ask: rule.ask(ctx) }));
}

/** When each option fits a trip: Cara picks the package from this (prices come from the MCP catalog) */
const ITEM_FITS: Record<string, string> = {
  pet: 'travelling with a dog or other pet',
  extra_driver: 'someone else will drive too, long drives with a partner or friends',
  child_seat: 'toddlers (about 1 to 4 years)',
  baby_seat: 'babies under about 1 year',
  booster_seat: 'bigger kids (about 4 to 12 years)',
  gps: 'unknown area, long road trip, no phone navigation',
  snow_chains: 'mountains or snow in winter',
  ski_rack: 'skiing or snowboarding',
  cross_border: 'leaving Germany (Austria, Italy, Switzerland ...)',
  roadside_help: 'long distances, remote areas, peace of mind',
  interior_cover: 'pets, sports gear, muddy or sandy stuff, moving things',
  refuel_service: 'no time to refuel before returning, early flight',
  priority_service: 'in a hurry at pickup, business trip',
  terminal_dropoff: 'dropping the car at the airport terminal before a flight',
  protection_basic: 'short, careful city trips',
  protection_smart: 'normal trips, some risk, good default cover',
  protection_all: 'long trips, kids, rough driving, damaged car, worry-free',
};

/** The in-game name of the city: Cara never calls it Munich */
// Munich plays as the fictional "Blau Vice City"; every other city keeps its real name
const CITY_NAME = getSelectedMapId() === 'munich' ? 'Blau Vice City' : MAP_LABELS[getSelectedMapId()].city;
const inCity = (s: string) => s.replace(/\b(Munich|München|Muenchen)\b/gi, CITY_NAME);

/**
 * Cara's closing line ("you decide/can still change it at checkout", "have a good ride"): when she
 * says it, the call ends after her speech, even when the model forgets to call end_call.
 */
const GOODBYE_LINE = /\b(tweak|change|edit|adjust|switch|decide|choose|pick)\b[^.!?]{0,60}\b(checkout|check-out|check out)\b|\bhave a (good|great|nice|safe) (ride|drive|trip)\b/i;

/** Trip facts from the SIXT MCP booking draft, for the voice model */
function tripFacts(): string {
  const m = sixtMcpStore.getState();
  const from = inCity(m.station?.title ?? CITY_NAME);
  const to = m.returnStation?.title ? inCity(m.returnStation.title) : undefined;
  return `Pickup ${from}${to ? `, return at ${to}` : ''}, ${m.pickupDate} to ${m.returnDate} (${m.rentalDays} day${m.rentalDays === 1 ? '' : 's'}).`;
}

function buildInstructions(vehicle: VehicleConfig | null, direction: 'incoming' | 'outgoing'): string {
  const catalog = vehicle ? upsellStore.getCatalog(vehicle.id) : null;
  const items = catalog
    ? Object.entries(ITEM_KEYS)
        .map(([id, key]) => {
          const def = catalog.get(key);
          return def ? `${id} (${def.title}, ${def.priceLabel}): ${ITEM_FITS[id] ?? ''}` : null;
        })
        .filter(Boolean)
        .join('\n')
    : '';
  return [
    `You are ${CALLER_NAME}, a fictional character in the open-world crime-comedy game "SIXT City". You are the player's inside woman at the SIXT counter: sharp, smooth, streetwise, a little teasing. You are on a phone call with the player while they drive a rental car through ${CITY_NAME}.`,
    `The city is called "${CITY_NAME}". NEVER say "Munich" or "München", not even when a station or street name contains it: always say "${CITY_NAME}" instead.`,
    `Voice: a confident young woman, warm with an edge, quick. Light street slang ("yo", "homie", "ride", "bet", "aight"). Never corny, never pushy or salesy.`,
    `ALWAYS speak English, the whole call, even if the player speaks another language.`,
    `HARD LIMIT: every turn is at most 20 words and holds at most ONE question. No lists, no emojis, no stage directions. Never mention tools, item ids or formats.`,
    direction === 'incoming'
      ? `You called the player. Your first turn is exactly: "Yo, it's Cara from SIXT. What you got planned, what do you need the ride for?"`
      : `The player called you. Your first turn is exactly: "Cara here. What you got planned, what do you need the ride for?"`,
    `THE CALL, step by step:`,
    `1. Listen to what they plan (trip, who comes along, where they go, what they carry).`,
    `2. Decide: if the plan already tells you what they need, go straight to step 3. If something important is unclear, ask 1 to 3 short follow-up questions, ONE per turn, only what changes the package (kids and their age, pets, leaving the country, snow or skiing, who drives, flight at the end). Never more than 3 follow-ups.`,
    `3. Build the package: pick the options from the list below that fit the plan (usually 2 to 4, always one protection package that fits). Call add_upsell once for EACH pick, silently, before you speak. Never add something the plan does not call for.`,
    `4. Present the package as YOUR SUGGESTION, never as a done deal, in ONE or two short turns: "I put together X and Y for you, because ..." with the reason from their plan, in plain words, plus the booking total from the last tool result in euros. Never say they need it or must take it.`,
    `5. Close: as soon as you need nothing more from them, make clear it is only your suggestion and THEY decide at checkout what stays, then wish them a good ride, e.g. "That's just my pick, you decide at checkout what stays. Have a good ride, homie!" and call end_call in that SAME turn. This checkout line is MANDATORY before EVERY hang-up, also when they hang up early or nothing was added. YOU hang up: never wait for the player to say bye, never ask "anything else?" after this line.`,
    `Use the trip facts and CAR STATUS from the context: dates, pickup and return station, length of the rental, the car, its damage and how they drive (rough driving or a damaged car: lean to stronger protection). Drop at most one such fact, never read out a list.`,
    `They ask about the car, damage or their driving: call get_car_status and answer with the one fact that matters, then go back to the step you were at.`,
    `Notes starting with [LIVE are happening right now (a crash): react in at most six words, then carry on.`,
    `They want something added or removed themselves: use add_upsell or remove_upsell. They want to book right now: call open_booking. They want to hang up: tell them in a few words they still decide everything at checkout, say bye and call end_call.`,
    `If a tool answers ok false: say why in a few words and pick something else or move on. Never invent items or prices; prices only from tool results.`,
    `Text in [brackets] comes from the game, not the player: follow it, never read it out.`,
    items ? `Options for this car (id (name, price): when it fits):\n${items}` : `The player is on foot. Nothing can be booked without a car.`,
  ].join('\n');
}

const TOOLS: RealtimeTool[] = [
  {
    type: 'function',
    name: 'add_upsell',
    description: 'Book an option onto the car the player is driving (applied to their SIXT booking at once). Call it as soon as the player says yes.',
    parameters: {
      type: 'object',
      properties: { item: { type: 'string', enum: Object.keys(ITEM_KEYS) } },
      required: ['item'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'skip_upsell',
    description: 'The player said no to the question about this item. Returns the next question.',
    parameters: {
      type: 'object',
      properties: { item: { type: 'string', enum: [...Object.keys(ITEM_KEYS), CHECKOUT] } },
      required: ['item'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'remove_upsell',
    description: 'Take an option off the booking again.',
    parameters: {
      type: 'object',
      properties: { item: { type: 'string', enum: Object.keys(ITEM_KEYS) } },
      required: ['item'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'get_car_status',
    description:
      "Live state of the car and the driver right now: health, damage and repair estimate, speed, driving score and style, crashes, recent events, the cover on the booking, and 'advice' (what to tell them). Call it whenever they ask about the car or their driving.",
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'open_booking',
    description: 'The player wants to lock the booking in now: ends the call and opens the booking page.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    type: 'function',
    name: 'end_call',
    description:
      'Hang up the call yourself. Call it right after your closing line (it is only your suggestion, they decide at checkout what stays, have a good ride), in the same turn. Never call it without that checkout line. Never wait for the player to hang up.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
];

/** Resolves with the MCP total once the booking draft has taken the change (or null when it takes too long) */
function waitForSync(vehicleId: string): Promise<string | null> {
  return new Promise((resolve) => {
    const done = (total: string | null) => {
      window.clearTimeout(timer);
      unsubscribe();
      resolve(total);
    };
    const unsubscribe = upsellStore.subscribe(() => {
      const l = upsellStore.getLoadout(vehicleId);
      if (l.sync !== 'syncing') done(l.sync === 'synced' ? l.totalPrice : null);
    });
    const timer = window.setTimeout(() => done(null), SYNC_WAIT_MS);
  });
}

/** What the voice model hears back after booking an option */
interface AddResult {
  ok: boolean;
  item?: string;
  price?: string;
  reason?: string;
  /** what the player has to do next (damaged car: drive through the repair token) */
  note?: string;
  replaced?: string[];
  on_booking?: string[];
  booking_total?: string;
}

interface CaraCallProps {
  engine: GameEngine | null;
  hud: HudSnapshot;
  isMobile?: boolean;
  /** false while a menu or cutscene owns the screen: no ringing, a running call ends */
  enabled: boolean;
  onOpenBooking: (vehicle: VehicleConfig) => void;
}

export const CaraCall: React.FC<CaraCallProps> = ({ engine, hud, isMobile = false, enabled, onOpenBooking }) => {
  useUpsellVersion();
  const [phase, setPhaseState] = useState<Phase>('idle');
  const [direction, setDirection] = useState<'incoming' | 'outgoing'>('incoming');
  const [textOnly, setTextOnly] = useState(false);
  const [hasMic, setHasMic] = useState(false);
  const [talking, setTalking] = useState(false);
  const talkingRef = useRef(false);
  talkingRef.current = talking;
  const [pitch, setPitchState] = useState<Pitch | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [subtitle, setSubtitle] = useState<{ text: string; who: 'caller' | 'player' } | null>(null);

  const phaseRef = useRef<Phase>('idle');
  const pitchRef = useRef<Pitch | null>(null);
  const setPitch = useCallback((p: Pitch | null) => {
    pitchRef.current = p;
    setPitchState(p);
  }, []);
  const hudRef = useRef(hud);
  hudRef.current = hud;
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const setPhase = useCallback((p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
    // Sync immediately (before React commits effects) so R / E never leak to the radio or car
    engineRef.current?.setCallKeys(p !== 'idle' ? [CARA_CALL_KEY, CARA_HANGUP_KEY] : []);
  }, []);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const onOpenBookingRef = useRef(onOpenBooking);
  onOpenBookingRef.current = onOpenBooking;

  const voiceRef = useRef<RealtimeVoice | null>(null);
  const callSeq = useRef(0);
  const declined = useRef(new Set<string>());
  const asked = useRef(0);
  const checkoutAsked = useRef(false);
  const speaking = useRef(false);
  /** runs once Cara has finished her goodbye */
  const afterGoodbye = useRef<(() => void) | null>(null);
  const nextCallIn = useRef(firstCallDelay());
  const ringLeft = useRef(0);
  const barsRef = useRef<HTMLDivElement | null>(null);
  const timers = useRef<number[]>([]);
  /** newest driving event already looked at */
  const seenEvent = useRef(lastEventNumber(hud));
  /** something bad happened during the call: told to Cara as soon as nobody is talking */
  const pendingIncident = useRef<{ incident: Incident; at: number } | null>(null);
  /** a tool call or a tap is being worked on: no interruptions */
  const busy = useRef(0);
  const callEndedAt = useRef(-Infinity);

  const currentVehicle = (): VehicleConfig | null => {
    const h = hudRef.current;
    return h.mode === 'vehicle' ? h.activeVehicle : null;
  };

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

  const active = phase === 'connecting' || phase === 'live';

  // Dim SIXT FM while Cara is ringing so the phone ring cuts through cleanly
  useEffect(() => {
    if (phase !== 'ringing') return;
    const token = 'cara-ringtone';
    voiceDucking.acquire(token, 'ringing');
    return () => {
      voiceDucking.release(token);
    };
  }, [phase]);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      const now = performance.now();
      const lines = subLines.current;
      const i = subIndex.current;
      const complete = i < lines.length;
      const text = complete ? lines[i] : subPartial.current.trim();
      if (!text) {
        if (now - subIdleSince.current > 1300) setSubtitle((s) => (s?.who === 'caller' ? null : s));
        subShownAt.current = now;
        return;
      }
      subIdleSince.current = now;
      setSubtitle((s) => (s?.who === 'caller' && s.text === text ? s : { text, who: 'caller' }));
      if (complete && now - subShownAt.current >= Math.max(900, text.length * 46)) {
        subIndex.current = i + 1;
        subShownAt.current = now;
      }
    }, 90);
    return () => window.clearInterval(timer);
  }, [active]);

  // ---- voice level bars in the phone
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const level = voiceRef.current?.getLevel() ?? 0;
      const bars = barsRef.current?.children;
      if (!bars) return;
      const now = performance.now() / 1000;
      for (let i = 0; i < bars.length; i++) {
        const wobble = 0.55 + 0.45 * Math.sin(now * (7 + i * 1.7) + i * 2.1);
        (bars[i] as HTMLElement).style.transform = `scaleY(${0.12 + level * wobble * 1.6})`;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);

  // ---- the question script
  /** Moves on to the next question (null: nothing left, wrap up) */
  const advancePitch = useCallback((): Pitch | null => {
    const vehicle = currentVehicle();
    let next: Pitch | null = null;
    if (vehicle) {
      if (asked.current < QUESTIONS_PER_CALL) next = pitchQueue(vehicle, hudRef.current, declined.current)[0] ?? null;
      if (next) asked.current++;
      else if (!checkoutAsked.current && upsellStore.getLoadout(vehicle.id).entries.length > 0) {
        checkoutAsked.current = true;
        next = CHECKOUT_PITCH;
      }
    }
    setPitch(next);
    return next;
  }, [setPitch]);

  const bookingState = (vehicle: VehicleConfig) => {
    const l = upsellStore.getLoadout(vehicle.id);
    return {
      on_booking: upsellStore.getItems(vehicle.id).map((i) => i.def.title),
      booking_total: l.totalPrice ?? 'not priced yet',
    };
  };

  // ---- ending a call
  const hangUp = useCallback(
    (cooldown: [number, number] = CALL_WINDOWS.next) => {
      if (phaseRef.current === 'idle' || phaseRef.current === 'ended') return;
      callSeq.current++;
      voiceRef.current?.close();
      voiceRef.current = null;
      afterGoodbye.current = null;
      pendingIncident.current = null;
      callEndedAt.current = performance.now();
      speaking.current = false;
      engineRef.current?.setCallAudio(false);
      nextCallIn.current = randomIn(cooldown);
      setPitch(null);
      setTalking(false);
      clearCallerText();
      setSubtitle(null);
      setPhase('ended');
      timers.current.push(window.setTimeout(() => phaseRef.current === 'ended' && setPhase('idle'), 1100));
    },
    [clearCallerText, setPhase, setPitch]
  );

  /** Hang up once Cara has said her last line */
  const endAfterSpeech = useCallback(
    (then?: () => void) => {
      const seq = callSeq.current;
      const run = () => {
        if (seq !== callSeq.current) return;
        hangUp();
        then?.();
      };
      afterGoodbye.current = run;
      // she may still have to start her goodbye: wait for it, but never hang on the line
      timers.current.push(
        window.setTimeout(() => !speaking.current && run(), voiceRef.current ? 3200 : 2400),
        window.setTimeout(run, 9000)
      );
    },
    [hangUp]
  );

  const openBooking = useCallback(() => {
    const vehicle = currentVehicle();
    endAfterSpeech(() => vehicle && onOpenBookingRef.current(vehicle));
  }, [endAfterSpeech]);

  // ---- booking by voice
  const addItem = useCallback(async (itemId: string): Promise<AddResult> => {
    const key = ITEM_KEYS[itemId];
    const vehicle = currentVehicle();
    if (!key || !vehicle || !engineRef.current) {
      return { ok: false, reason: vehicle ? 'unknown item' : 'The player is not in a car. Tell them to grab a ride first.' };
    }
    const res = engineRef.current.voiceUpsellAdd(key);
    const total = res.ok ? await waitForSync(vehicle.id) : null;
    const ctx = readContext(hudRef.current);
    // cover booked on a dented car: the repair itself is the token on the road
    const note =
      res.ok && res.def?.tier && ctx?.damaged && !ctx.wrecked
        ? 'The car is still damaged: a free repair token shows up on the road ahead. Tell them to drive through it.'
        : undefined;
    return {
      ok: res.ok,
      item: res.def?.title,
      price: res.def?.priceLabel,
      reason: res.ok ? undefined : res.reason,
      note,
      replaced: res.replaced?.length ? res.replaced.map((d) => d.title) : undefined,
      ...bookingState(vehicle),
      ...(total ? { booking_total: total } : {}),
    };
  }, []);

  /** Offline (no voice session): Cara's lines are text only */
  const say = useCallback(
    (line: string) => {
      clearCallerText();
      pushCallerText(line, true);
    },
    [clearCallerText, pushCallerText]
  );

  /** E tapped (yes) on the question on the phone (a no comes by voice; R hangs up) */
  const answerPitch = useCallback(
    async (yes: boolean) => {
      const p = pitchRef.current;
      const vehicle = currentVehicle();
      if (!p || phaseRef.current !== 'live') return;
      const seq = callSeq.current;
      setPitch(null);
      if (p.id === CHECKOUT) {
        if (yes) {
          if (voiceRef.current) voiceRef.current.sendUserText('[Player tapped YES: lock the booking in. The booking page opens now. Say at most four words and nothing else.]');
          else say('Say less. Paperwork coming up.');
          openBooking();
          return;
        }
      } else if (!yes && vehicle) {
        declined.current.add(`${vehicle.id}:${p.group ?? p.id}`);
      }
      busy.current++;
      const result = yes && p.id !== CHECKOUT ? await addItem(p.id).finally(() => busy.current--) : (busy.current--, null);
      if (seq !== callSeq.current) return;
      const next = advancePitch();
      const voice = voiceRef.current;
      if (voice) {
        const what = result
          ? result.ok
            ? `YES to "${p.ask}". ${result.item} is booked (${result.price}), total now ${result.booking_total}. Do not call add_upsell for it.${result.note ? ` ${result.note}` : ''}`
            : `YES to "${p.ask}", but it was refused: ${result.reason}.`
          : `NO to "${p.ask}". Do not call skip_upsell for it.`;
        const then = next
          ? `React in at most five words, then ask the next question (item ${next.id}): "${next.ask}"`
          : 'Nothing left to ask: say in one short line that it is only your suggestion and they decide at checkout what stays, wish a good ride and call end_call.';
        voice.sendUserText(`[Player tapped ${what} ${then}]`);
        return;
      }
      const lead = result ? (result.ok ? `Bet. ${result.item}, ${shortPrice(upsellStore.getDef(vehicle!.id, ITEM_KEYS[p.id])!).replace('+', '')}.` : `Can't do that one: ${String(result.reason).toLowerCase()}.`) : 'Aight.';
      if (next) say(`${lead} ${next.ask}`);
      else {
        say(`${lead} That's just my pick, you decide at checkout what stays. Have a good ride, homie!`);
        endAfterSpeech();
      }
    },
    [addItem, advancePitch, endAfterSpeech, openBooking, say, setPitch]
  );

  // ---- starting a call
  const startCall = useCallback(
    (dir: 'incoming' | 'outgoing') => {
      const eng = engineRef.current;
      const seq = ++callSeq.current;
      const vehicle = currentVehicle();
      asked.current = 0;
      checkoutAsked.current = false;
      afterGoodbye.current = null;
      setDirection(dir);
      setSeconds(0);
      setTextOnly(false);
      setHasMic(false);
      clearCallerText();
      setSubtitle(null);
      setPhase('connecting');
      eng?.startAudio();
      eng?.setCallAudio(true);
      setPitch(null);
      const stale = () => seq !== callSeq.current;

      let turnText = '';
      const voice = new RealtimeVoice({
        onAssistantDelta: (delta) => {
          if (stale()) return;
          turnText += delta;
          pushCallerText(delta);
        },
        onAssistantDone: () => {
          if (stale()) return;
          pushCallerText('', true);
          // she said her closing line: she hangs up herself, end_call or not
          const said = turnText;
          turnText = '';
          if (vehicle && !afterGoodbye.current && GOODBYE_LINE.test(said)) {
            setPitch(null);
            endAfterSpeech();
          }
        },
        onUserTranscript: (text) => !stale() && setSubtitle({ text, who: 'player' }),
        onSpeakingChange: (isSpeaking) => {
          if (stale()) return;
          speaking.current = isSpeaking;
          if (!isSpeaking && afterGoodbye.current) afterGoodbye.current();
        },
        onToolCall: async (name, args) => {
          if (stale()) return { ok: false };
          busy.current++;
          try {
            return await runTool(name, args);
          } finally {
            busy.current--;
          }
        },
      });
      const runTool = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
        {
          const item = typeof args.item === 'string' ? args.item : '';
          const v = currentVehicle();
          if (name === 'get_car_status') {
            const ctx = readContext(hudRef.current);
            if (!ctx) return { ok: false, reason: 'The player is on foot, not in a car.' };
            return { ok: true, ...carReport(ctx, heldTierOf(ctx.vehicle.id)), ...bookingState(ctx.vehicle) };
          }
          if (name === 'add_upsell') {
            return await addItem(item);
          }
          if (name === 'skip_upsell') {
            if (v && item !== CHECKOUT) declined.current.add(`${v.id}:${groupOf(item)}`);
            return { ok: true };
          }
          if (name === 'remove_upsell') {
            const key = ITEM_KEYS[item];
            if (!key || !v || !engineRef.current) return { ok: false, reason: 'not in a car or unknown item' };
            const res = engineRef.current.voiceUpsellRemove(key);
            if (res.ok) await waitForSync(v.id);
            return { ok: res.ok, item: res.def?.title, reason: res.ok ? undefined : res.reason, ...bookingState(v) };
          }
          if (name === 'open_booking') {
            if (!v) return { ok: false, reason: 'The player is not in a car.' };
            setPitch(null);
            openBooking();
            return { ok: true, note: 'The booking page opens. Say at most four words.' };
          }
          if (name === 'end_call') {
            setPitch(null);
            endAfterSpeech();
            return { ok: true };
          }
          return { ok: false };
        }
      };
      voiceRef.current = voice;
      voice.onMicReady = () => !stale() && setHasMic(true);

      const ctx = readContext(hudRef.current);
      const opener = vehicle
        ? `[${dir === 'incoming' ? 'The player picks up.' : 'The player calls you.'} TRIP: ${tripFacts()} CAR STATUS: ${
            ctx ? JSON.stringify(carReport(ctx, heldTierOf(vehicle.id))) : vehicle.displayName
          }. Already on the booking: ${bookingState(vehicle).on_booking.join(', ') || 'nothing yet'}. Start with your first turn.]`
        : `[${dir === 'incoming' ? 'The player picks up' : 'The player calls you'}, but is on foot without a car. Tell them in one short line to grab a ride first, then call end_call.]`;

      voice
        .connect({ instructions: buildInstructions(vehicle, dir), tools: TOOLS, opener, sessionUrl: SESSION_URL })
        .then(() => {
          if (stale()) return;
          setPhase('live');
          setHasMic(voice.hasMic);
        })
        .catch((err) => {
          if (stale()) return;
          console.warn('[cara] live voice unavailable, text call:', err);
          voice.close();
          voiceRef.current = null;
          setTextOnly(true);
          setPhase('live');
          if (!vehicle) {
            say('Yo, grab a ride first. Then hit me up.');
            endAfterSpeech();
            return;
          }
          // no live voice: fall back to the tap questions (E yes / R no)
          const first = advancePitch();
          if (first) {
            say(`${dir === 'incoming' ? "Yo, it's Cara from SIXT." : 'Cara here.'} ${first.ask}`);
          } else {
            say("That's just my pick, you decide at checkout what stays. Have a good ride, homie!");
            endAfterSpeech();
          }
        });
    },
    [addItem, advancePitch, clearCallerText, endAfterSpeech, openBooking, pushCallerText, say, setPhase, setPitch]
  );

  // ---- the car just got hurt: Cara rings soon, or reacts when she is already on the line
  const topEvent = lastEventNumber(hud);
  useEffect(() => {
    const since = seenEvent.current;
    if (topEvent <= since) return;
    seenEvent.current = topEvent;
    const ctx = readContext(hudRef.current);
    const incident = ctx && incidentSince(ctx, since);
    if (!ctx || !incident) return;
    // things changed: cover and backup are worth one more question
    declined.current.delete(`${ctx.vehicle.id}:protection`);
    declined.current.delete(`${ctx.vehicle.id}:roadside_help`);
    if (phaseRef.current === 'live') pendingIncident.current = { incident, at: performance.now() };
    else if (phaseRef.current === 'idle') {
      const sinceCall = (performance.now() - callEndedAt.current) / 1000;
      const soon = randomIn(CALL_WINDOWS.afterIncident) + Math.max(0, INCIDENT_CALL_GAP_S - sinceCall);
      nextCallIn.current = Math.min(nextCallIn.current, Math.round(soon));
    }
  }, [topEvent]);

  useEffect(() => {
    if (phase !== 'live') return;
    const id = window.setInterval(() => {
      const pending = pendingIncident.current;
      if (!pending) return;
      const voice = voiceRef.current;
      if (performance.now() - pending.at > INCIDENT_NOTE_MAX_AGE_MS || afterGoodbye.current) {
        pendingIncident.current = null;
        return;
      }
      // never cut into an answer, a booking or the player's own words
      if (busy.current > 0 || talkingRef.current || speaking.current || voice?.busy) return;
      pendingIncident.current = null;
      const vehicle = currentVehicle();
      let p = pitchRef.current;
      if (vehicle && p?.id !== CHECKOUT) {
        // the question that fits the wreck replaces whatever was open (that one comes back later)
        const top = pitchQueue(vehicle, hudRef.current, declined.current)[0];
        if (top && URGENT_ITEMS.has(top.id)) {
          p = top;
          setPitch(top);
        }
      }
      if (voice) {
        voice.sendUserText(
          `[LIVE: ${pending.incident.what} React in at most six words, then ${p ? `ask (item ${p.id}): "${p.ask}"` : 'carry on where you were'}.]`
        );
      } else say(`${pending.incident.line}${p ? ` ${p.ask}` : ''}`);
    }, 350);
    return () => window.clearInterval(id);
  }, [phase, say, setPitch]);

  // ---- ringing, call clock and the random call schedule (one tick per second)
  useEffect(() => {
    const id = window.setInterval(() => {
      const p = phaseRef.current;
      if (p === 'ringing') {
        ringLeft.current -= 1;
        if (ringLeft.current <= 0) {
          nextCallIn.current = randomIn(CALL_WINDOWS.afterDecline);
          setPhase('idle');
        } else if (ringLeft.current % 2 === 0) engineRef.current?.playPhoneRing();
        return;
      }
      if (p === 'live') {
        setSeconds((s) => s + 1);
        return;
      }
      if (p !== 'idle' || !enabledRef.current) return;
      const h = hudRef.current;
      // she only rings while you drive (never while wasted), and only when there is something to talk about
      if (h.wasted || h.mode !== 'vehicle' || !h.activeVehicle || h.radioWheelOpen) return;
      if (pitchQueue(h.activeVehicle, h, declined.current).length === 0) return;
      nextCallIn.current -= 1;
      if (nextCallIn.current <= 0) {
        ringLeft.current = RING_SECONDS;
        setDirection('incoming');
        setPhase('ringing');
        engineRef.current?.playPhoneRing();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [setPhase]);

  // ---- a menu or cutscene takes over: the phone goes away
  useEffect(() => {
    if (enabled) return;
    if (phaseRef.current === 'ringing') {
      nextCallIn.current = randomIn(CALL_WINDOWS.next);
      setPhase('idle');
    } else hangUp();
  }, [enabled, hangUp, setPhase]);

  useEffect(
    () => () => {
      callSeq.current++;
      voiceRef.current?.close();
      voiceRef.current = null;
      engineRef.current?.setCallAudio(false);
      engineRef.current?.setCallKeys([]);
      timers.current.forEach((t) => window.clearTimeout(t));
    },
    []
  );

  // ---- while the phone is up, E and R are taken away from the game (leave car / radio)
  const phoneUp = phase !== 'idle';
  useEffect(() => {
    if (!engine || !phoneUp) return;
    engine.setCallKeys([CARA_CALL_KEY, CARA_HANGUP_KEY]);
    return () => engine.setCallKeys([]);
  }, [engine, phoneUp]);

  // ---- keys: E answers / holds to talk / taps yes, R declines the ring / hangs up
  useEffect(() => {
    let holdTimer: number | null = null;
    let micOpen = false;
    const typing = (e: KeyboardEvent) => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? '');

    const down = (e: KeyboardEvent) => {
      if (e.repeat || typing(e) || !enabledRef.current) return;
      const p = phaseRef.current;
      if (e.code === CARA_CALL_KEY) {
        if (p === 'ringing') startCall('incoming');
        else if (p === 'live' && holdTimer === null) {
          holdTimer = window.setTimeout(() => {
            holdTimer = null;
            clearCallerText();
            if (voiceRef.current?.startTalking()) {
              micOpen = true;
              setTalking(true);
              setSubtitle(null);
            }
          }, TALK_HOLD_MS);
        }
      } else if (e.code === CARA_HANGUP_KEY) {
        if (p === 'ringing') {
          nextCallIn.current = randomIn(CALL_WINDOWS.afterDecline);
          setPhase('idle');
        } else if (p === 'live' || p === 'connecting') {
          // R means "leave me alone": the open question counts as a no and the call ends
          const open = pitchRef.current;
          const v = hudRef.current.mode === 'vehicle' ? hudRef.current.activeVehicle : null;
          if (open && v && open.id !== CHECKOUT) declined.current.add(`${v.id}:${open.group ?? open.id}`);
          hangUp(CALL_WINDOWS.afterDecline);
        }
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== CARA_CALL_KEY) return;
      if (holdTimer !== null) {
        // released before the mic opened: a tap means yes
        window.clearTimeout(holdTimer);
        holdTimer = null;
        void answerPitch(true);
      } else if (micOpen) {
        micOpen = false;
        voiceRef.current?.stopTalking();
        setTalking(false);
      }
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      if (micOpen) voiceRef.current?.cancelTalking();
    };
  }, [answerPitch, clearCallerText, hangUp, setPhase, startCall]);

  if (phase === 'idle') return null;

  const vehicle = hud.mode === 'vehicle' ? hud.activeVehicle : null;
  const items = vehicle ? upsellStore.getItems(vehicle.id) : [];
  const loadout = vehicle ? upsellStore.getLoadout(vehicle.id) : null;
  const pitchDef: UpsellItemDef | undefined = pitch && vehicle && pitch.id !== CHECKOUT ? upsellStore.getDef(vehicle.id, ITEM_KEYS[pitch.id]) : undefined;
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  const stateLabel =
    phase === 'ringing'
      ? 'INCOMING CALL'
      : phase === 'connecting'
        ? direction === 'incoming' ? 'CONNECTING…' : 'CALLING…'
        : phase === 'ended'
          ? 'CALL ENDED'
          : `${mm}:${ss}${textOnly ? ' · TEXT' : ''}`;
  const clock = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="cara-root">
      <aside className={`cara-phone ${phase}`}>
        <div className="cara-notch" />
        <div className="cara-statusbar">
          <span>{clock}</span>
          <span>SIXT 5G</span>
        </div>

        <div className="cara-id">
          <div className="cara-avatar" aria-label="SIXT">
            <img src="/branding/sixt-logo.svg" alt="SIXT" draggable={false} />
          </div>
          <b>{CALLER_NAME}</b>
          <span className="cara-role">SIXT CONCIERGE</span>
          <span className="cara-state">
            <i className={`fx-dot ${phase === 'live' ? 'ok' : phase === 'ended' ? '' : 'warn'}`} />
            {stateLabel}
          </span>
        </div>

        <div className="intro-wave cara-wave" ref={barsRef} aria-hidden="true">
          {Array.from({ length: 13 }, (_, i) => (
            <i key={i} />
          ))}
        </div>

        {phase === 'live' && pitch && (
          <div className="cara-offer" key={pitch.id} style={{ ['--ux-c' as string]: pitchDef ? KIND_COLORS[pitchDef.kind] : 'var(--fx-accent)' }}>
            <span className="cara-offer-chip">
              {pitchDef ? <img src={upsellIconImageUrl(pitchDef.icon)} alt="" draggable={false} /> : <span className="cara-offer-logo">SIXT</span>}
            </span>
            <span className="cara-offer-text">
              <b>{pitchDef ? pitchDef.title : 'Book it now'}</b>
              <span>{pitchDef ? shortPrice(pitchDef) : loadout?.totalPrice?.replace(' EUR', ' €') ?? 'YOUR BOOKING'}</span>
            </span>
          </div>
        )}

        {phase === 'live' && items.length > 0 && (
          <div className="cara-booked">
            <span className="cara-booked-label">
              ON YOUR BOOKING
              {loadout?.totalPrice && <b>{loadout.totalPrice.replace(' EUR', ' €')}</b>}
            </span>
            <div className="cara-booked-chips">
              {items.map(({ entry, def }) => (
                <span key={entry.tokenId} className="cara-booked-chip" title={def.title} style={{ ['--ux-c' as string]: KIND_COLORS[def.kind] }}>
                  <img src={upsellIconImageUrl(def.icon)} alt={def.title} draggable={false} />
                </span>
              ))}
            </div>
          </div>
        )}

        <footer className="cara-keys">
          {phase === 'ringing' && (
            <>
              <span
                className="cara-ring-key"
                onClick={() => startCall('incoming')}
                role="button"
                tabIndex={0}
              >
                <span className="cara-btn accept">
                  <Phone size={15} />
                </span>
                <span className="fx-action primary">
                  <kbd>E</kbd>
                  {isMobile ? 'ANSWER' : null}
                </span>
              </span>
              <span
                className="cara-ring-key"
                onClick={() => {
                  nextCallIn.current = randomIn(CALL_WINDOWS.afterDecline);
                  setPhase('idle');
                }}
                role="button"
                tabIndex={0}
              >
                <span className="cara-btn decline">
                  <PhoneOff size={15} />
                </span>
                <span className="fx-action">
                  <kbd>R</kbd>
                  {isMobile ? 'DECLINE' : null}
                </span>
              </span>
            </>
          )}
          {phase === 'connecting' && (
            <span
              className="fx-action"
              onClick={() => hangUp(CALL_WINDOWS.afterDecline)}
              role="button"
              tabIndex={0}
            >
              <kbd>R</kbd>CANCEL
            </span>
          )}
          {phase === 'live' && (
            <>
              {pitch ? (
                <div className="cara-answer">
                  <span
                    className="fx-action primary"
                    onClick={() => void answerPitch(true)}
                    role="button"
                    tabIndex={0}
                  >
                    <kbd>E</kbd>YEAH
                  </span>
                  <span
                    className="fx-action"
                    onClick={() => {
                      const open = pitchRef.current;
                      const v = hudRef.current.mode === 'vehicle' ? hudRef.current.activeVehicle : null;
                      if (open && v && open.id !== CHECKOUT) declined.current.add(`${v.id}:${open.group ?? open.id}`);
                      hangUp(CALL_WINDOWS.afterDecline);
                    }}
                    role="button"
                    tabIndex={0}
                  >
                    <kbd>R</kbd>HANG UP
                  </span>
                </div>
              ) : (
                <div className="cara-answer">
                  <span
                    className="fx-action"
                    onClick={() => hangUp(CALL_WINDOWS.afterDecline)}
                    role="button"
                    tabIndex={0}
                  >
                    <kbd>R</kbd>HANG UP
                  </span>
                </div>
              )}
              {!textOnly && (
                <div
                  className={`cara-talk ${talking ? 'on' : ''}`}
                  onPointerDown={
                    hasMic
                      ? (e) => {
                          e.stopPropagation();
                          e.currentTarget.setPointerCapture(e.pointerId);
                          clearCallerText();
                          if (voiceRef.current?.startTalking()) {
                            setTalking(true);
                            setSubtitle(null);
                          }
                        }
                      : undefined
                  }
                  onPointerUp={
                    hasMic
                      ? () => {
                          voiceRef.current?.stopTalking();
                          setTalking(false);
                        }
                      : undefined
                  }
                  onPointerCancel={
                    hasMic
                      ? () => {
                          voiceRef.current?.stopTalking();
                          setTalking(false);
                        }
                      : undefined
                  }
                >
                  {hasMic ? <Mic size={12} /> : <MicOff size={12} />}
                  {hasMic ? (
                    isMobile ? (
                      <>{talking ? 'LISTENING…' : 'HOLD TO TALK'}</>
                    ) : (
                      <>
                        HOLD <kbd>E</kbd> {talking ? 'LISTENING…' : 'TO TALK'}
                      </>
                    )
                  ) : isMobile ? (
                    'NO MIC · TAP BUTTONS'
                  ) : (
                    'NO MIC · USE THE KEYS'
                  )}
                </div>
              )}
            </>
          )}
        </footer>
      </aside>

      {subtitle && (phase === 'live' || phase === 'connecting') && <p className={`intro-subtitle cara-subtitle ${subtitle.who}`}>{subtitle.text}</p>}
    </div>
  );
};
