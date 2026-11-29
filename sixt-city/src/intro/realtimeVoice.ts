import { voiceDucking } from '../audio/voiceDucking';
import { volumeSettings } from '../audio/volumeSettings';

/**
 * Thin WebRTC client for the OpenAI Realtime API ("ChatGPT live" voice).
 * The API key stays on the dev server: /api/intro/realtime-session hands out a
 * short-lived client secret that is only good for one call.
 */

let nextDuckTokenSeq = 0;
const SPEAKING_RELEASE_HOLD_MS = 400;

export interface RealtimeTool {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface RealtimeVoiceHandlers {
  /** streamed transcript of what the character is saying */
  onAssistantDelta: (delta: string) => void;
  onAssistantDone: () => void;
  /** transcript of what the player said into the mic */
  onUserTranscript: (text: string) => void;
  /** return value is sent back to the model as the tool result */
  onToolCall: (name: string, args: Record<string, unknown>) => unknown | Promise<unknown>;
  onSpeakingChange: (speaking: boolean) => void;
  /** fires when server VAD detects the player starting / stopping speech */
  onUserSpeakingChange?: (speaking: boolean) => void;
  /** the live call dropped after it was up (session limit, network): nothing sent from now on arrives */
  onDisconnected?: () => void;
}

interface ServerEvent {
  type: string;
  delta?: string;
  transcript?: string;
  error?: { message?: string };
  response?: {
    output?: Array<{ type?: string; name?: string; call_id?: string; arguments?: string }>;
  };
}

/** token request, SDP exchange and data channel each get this long before the call counts as failed */
const CONNECT_TIMEOUT_MS = 12000;

export class RealtimeVoice {
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private micTrack: MediaStreamTrack | null = null;
  private readonly audioEl: HTMLAudioElement;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private levelBuf: Uint8Array<ArrayBuffer> | null = null;
  private responding = false;
  private closed = false;
  private muted = false;
  private handsFree = false;
  private readonly duckId = `realtime-voice-${++nextDuckTokenSeq}`;
  private assistantSpeaking = false;
  private userTalking = false;
  private releaseHoldTimer: number | null = null;
  /** AI voice slider (settings) */
  private unsubscribeVolume: (() => void) | null = null;

  constructor(private readonly handlers: RealtimeVoiceHandlers) {
    this.audioEl = document.createElement('audio');
    this.audioEl.autoplay = true;
    this.audioEl.volume = volumeSettings.get().voice;
    this.unsubscribeVolume = volumeSettings.subscribe((v) => {
      this.audioEl.volume = v.voice;
    });
  }

  private syncDucking(): void {
    if (this.closed) return;
    if (this.assistantSpeaking || this.userTalking) {
      if (this.releaseHoldTimer !== null) {
        window.clearTimeout(this.releaseHoldTimer);
        this.releaseHoldTimer = null;
      }
      voiceDucking.acquire(this.duckId, 'speaking');
      return;
    }
    // Brief hold before relaxing from 'speaking' -> 'call' avoids pumping between phrases or PTT -> reply
    if (this.releaseHoldTimer === null) {
      this.releaseHoldTimer = window.setTimeout(() => {
        this.releaseHoldTimer = null;
        if (!this.closed && !this.assistantSpeaking && !this.userTalking) {
          voiceDucking.acquire(this.duckId, 'call');
        }
      }, SPEAKING_RELEASE_HOLD_MS);
    }
  }

  /** fires when the player has granted microphone access */
  public onMicReady: (() => void) | null = null;

  /** an answer is being made or spoken, or the player talks: a bad moment to cut in */
  public get busy(): boolean {
    return this.responding || this.assistantSpeaking || this.userTalking;
  }

  public get hasMic(): boolean {
    return this.micTrack !== null;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.micTrack && this.handsFree) {
      this.micTrack.enabled = !muted;
    }
  }

  public async connect(opts: {
    instructions: string;
    tools: RealtimeTool[];
    opener: string;
    /** endpoint that mints the client secret (it decides the voice); default: the intro caller */
    sessionUrl?: string;
    handsFree?: boolean;
  }): Promise<void> {
    this.handsFree = Boolean(opts.handsFree);
    voiceDucking.acquire(this.duckId, 'call');
    try {
      const sessionUrl = opts.sessionUrl ?? '/api/intro/realtime-session';
      const tokenRes = await fetch(sessionUrl, { method: 'POST', signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS) });
      const tokenText = await tokenRes.text();
      let token: { clientSecret?: string; model?: string; error?: string };
      try {
        token = JSON.parse(tokenText) as typeof token;
      } catch {
        // a static host answers unknown routes with an HTML page: the server part is not deployed
        throw new Error(`${sessionUrl} is not served by this deployment (HTTP ${tokenRes.status}, no JSON)`);
      }
      if (!tokenRes.ok || !token.clientSecret) {
        throw new Error(token.error ?? `Realtime session failed (HTTP ${tokenRes.status})`);
      }
      if (this.closed) {
        voiceDucking.release(this.duckId);
        return;
      }

      const pc = new RTCPeerConnection();
      this.pc = pc;

      pc.ontrack = (e) => {
        const stream = e.streams[0];
        this.audioEl.srcObject = stream;
        void this.audioEl.play().catch(() => undefined);
        try {
          this.audioCtx = new AudioContext();
          const src = this.audioCtx.createMediaStreamSource(stream);
          this.analyser = this.audioCtx.createAnalyser();
          this.analyser.fftSize = 256;
          this.levelBuf = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
          src.connect(this.analyser);
        } catch {
          // level meter is cosmetic
        }
      };

      // The call starts right away; the mic joins once (and if) the player allows it.
      // Without it the player answers by tapping the on-screen choices or typing.
      const transceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
      void navigator.mediaDevices
        ?.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        .then(async (mic) => {
          const track = mic.getAudioTracks()[0];
          if (!track || this.closed) {
            track?.stop();
            return;
          }
          track.enabled = this.handsFree ? !this.muted : false;
          await transceiver.sender.replaceTrack(track);
          this.micTrack = track;
          this.onMicReady?.();
        })
        .catch(() => undefined);

      const channel = pc.createDataChannel('oai-events');
      this.channel = channel;
      channel.onmessage = (e) => this.handleEvent(JSON.parse(String(e.data)) as ServerEvent);
      const opened = new Promise<void>((resolve, reject) => {
        channel.onopen = () => resolve();
        channel.onerror = () => reject(new Error('Realtime data channel failed'));
        window.setTimeout(() => reject(new Error('Realtime connection timed out')), CONNECT_TIMEOUT_MS);
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const sdpRes = await fetch(`https://api.openai.com/v1/realtime/calls?model=${token.model ?? 'gpt-realtime'}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token.clientSecret}`, 'Content-Type': 'application/sdp' },
        body: offer.sdp,
        signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
      });
      if (!sdpRes.ok) throw new Error(`Realtime call rejected (HTTP ${sdpRes.status})`);
      await pc.setRemoteDescription({ type: 'answer', sdp: await sdpRes.text() });
      await opened;
      if (this.closed) {
        voiceDucking.release(this.duckId);
        return;
      }

      // a call that dies later (OpenAI ends idle / long sessions, the network drops) must be
      // noticed: otherwise every tap and every word goes into a dead channel and nobody answers
      channel.onclose = () => this.dropped();
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.dropped();
      };

      this.send({
        type: 'session.update',
        session: { type: 'realtime', instructions: opts.instructions, tools: opts.tools, tool_choice: 'auto' },
      });
      this.sendUserText(opts.opener);
    } catch (err) {
      voiceDucking.release(this.duckId);
      throw err;
    }
  }

  private dropped(): void {
    if (this.closed) return;
    this.close();
    this.handlers.onSpeakingChange(false);
    this.handlers.onDisconnected?.();
  }

  private send(event: Record<string, unknown>): void {
    if (this.channel?.readyState === 'open') this.channel.send(JSON.stringify(event));
  }

  private handleEvent(ev: ServerEvent): void {
    switch (ev.type) {
      case 'response.created':
        this.responding = true;
        break;
      case 'response.output_audio_transcript.delta':
      case 'response.audio_transcript.delta':
        if (ev.delta) this.handlers.onAssistantDelta(ev.delta);
        break;
      case 'response.output_audio_transcript.done':
      case 'response.audio_transcript.done':
        this.handlers.onAssistantDone();
        break;
      case 'output_audio_buffer.started':
        this.assistantSpeaking = true;
        this.syncDucking();
        this.handlers.onSpeakingChange(true);
        break;
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared':
        this.assistantSpeaking = false;
        this.syncDucking();
        this.handlers.onSpeakingChange(false);
        break;
      case 'input_audio_buffer.speech_started':
        this.userTalking = true;
        this.syncDucking();
        this.handlers.onUserSpeakingChange?.(true);
        break;
      case 'input_audio_buffer.speech_stopped':
        this.userTalking = false;
        this.syncDucking();
        this.handlers.onUserSpeakingChange?.(false);
        break;
      case 'conversation.item.input_audio_transcription.completed':
        if (ev.transcript?.trim()) this.handlers.onUserTranscript(ev.transcript.trim());
        break;
      case 'response.done': {
        this.responding = false;
        const calls = (ev.response?.output ?? []).filter((o) => o.type === 'function_call');
        if (calls.length > 0) void this.runToolCalls(calls);
        break;
      }
      case 'error':
        console.warn('[intro voice]', ev.error?.message);
        break;
      default:
        break;
    }
  }

  private async runToolCalls(calls: Array<{ name?: string; call_id?: string; arguments?: string }>): Promise<void> {
    for (const call of calls) {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(call.arguments || '{}') as Record<string, unknown>;
      } catch {
        // model sent malformed JSON: treat as an empty call
      }
      let result: unknown;
      try {
        result = await this.handlers.onToolCall(call.name ?? '', args);
      } catch (err) {
        result = { ok: false, error: err instanceof Error ? err.message : 'tool failed' };
      }
      this.send({
        type: 'conversation.item.create',
        item: { type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result ?? {}) },
      });
    }
    if (!this.closed) this.send({ type: 'response.create' });
  }

  private interrupt(): void {
    if (this.responding) this.send({ type: 'response.cancel' });
    this.send({ type: 'output_audio_buffer.clear' });
  }

  /** Something the player did or typed; the character answers out loud */
  public sendUserText(text: string): void {
    this.interrupt();
    this.send({
      type: 'conversation.item.create',
      item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
    });
    this.send({ type: 'response.create' });
  }

  /** Push-to-talk: open the mic */
  public startTalking(): boolean {
    if (!this.micTrack || this.channel?.readyState !== 'open') return false;
    this.interrupt();
    this.send({ type: 'input_audio_buffer.clear' });
    this.micTrack.enabled = true;
    this.userTalking = true;
    this.syncDucking();
    return true;
  }

  /** Push-to-talk: close the mic and let the character answer */
  public stopTalking(): void {
    if (!this.micTrack || !this.micTrack.enabled) return;
    this.micTrack.enabled = false;
    this.userTalking = false;
    this.syncDucking();
    this.send({ type: 'input_audio_buffer.commit' });
    this.send({ type: 'response.create' });
  }

  /** Push-to-talk: close the mic and throw away what was recorded (a key tap, not speech) */
  public cancelTalking(): void {
    if (!this.micTrack || !this.micTrack.enabled) return;
    this.micTrack.enabled = false;
    this.userTalking = false;
    this.syncDucking();
    this.send({ type: 'input_audio_buffer.clear' });
  }

  /** 0..1 loudness of the character's voice right now */
  public getLevel(): number {
    if (!this.analyser || !this.levelBuf) return 0;
    this.analyser.getByteTimeDomainData(this.levelBuf);
    let sum = 0;
    for (let i = 0; i < this.levelBuf.length; i++) {
      const v = (this.levelBuf[i] - 128) / 128;
      sum += v * v;
    }
    return Math.min(1, Math.sqrt(sum / this.levelBuf.length) * 4);
  }

  public close(): void {
    this.closed = true;
    this.assistantSpeaking = false;
    this.userTalking = false;
    if (this.releaseHoldTimer !== null) {
      window.clearTimeout(this.releaseHoldTimer);
      this.releaseHoldTimer = null;
    }
    voiceDucking.release(this.duckId);
    this.unsubscribeVolume?.();
    this.unsubscribeVolume = null;
    this.micTrack?.stop();
    this.micTrack = null;
    this.channel?.close();
    this.pc?.close();
    this.pc = null;
    this.audioEl.srcObject = null;
    void this.audioCtx?.close().catch(() => undefined);
    this.audioCtx = null;
    this.analyser = null;
  }
}
