/**
 * Mints short-lived OpenAI Realtime client secrets for the two voice calls, so the browser can
 * open its WebRTC call without ever seeing the real API key.
 * Used by the serverless functions (api/intro, api/cara) and by the Vite dev / preview server.
 * The key comes from the environment: OPENAI_KEY or OPENAI_API_KEY.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REALTIME_MODEL = 'gpt-realtime-2.1';

/** Who is calling: an OpenAI preset voice and its speaking speed */
export const REALTIME_SESSIONS = {
  /** Rico, the fixer of the intro cutscene */
  intro: { voice: 'ash', speed: 1.0 },
  /** Cara, the SIXT concierge who calls while you drive */
  cara: { voice: 'marin', speed: 1.08 },
  /** Clara, the SIXT AI booking advisor */
  advisor: { voice: 'marin', speed: 1.0 },
};

function readOpenAiKey() {
  const fromEnv = process.env.OPENAI_KEY || process.env.OPENAI_API_KEY;
  if (fromEnv) return fromEnv.trim();
  // local development: sixt-city/.env or repo-root .env (gitignored, never present on a deployment);
  // found from this file, whatever directory the server was started in
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const candidates = [
    path.resolve(appDir, '..', '.env'),
    path.resolve(appDir, '.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  for (const envPath of candidates) {
    try {
      const match = fs.readFileSync(envPath, 'utf8').match(/^\s*OPENAI(?:_API)?_KEY\s*=\s*["']?([^"'\r\n]+)/im);
      if (match) return match[1].trim();
    } catch {
      // no such file
    }
  }
  return null;
}

/** Node / Vercel style handler for one caller */
export function realtimeSessionHandler(kind) {
  const session = REALTIME_SESSIONS[kind];
  return async function handler(req, res) {
    const send = (status, body) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'POST') return send(405, { error: 'Use POST' });
    const key = readOpenAiKey();
    if (!key) return send(503, { error: 'OPENAI_KEY is not set on the server (environment variable OPENAI_KEY or OPENAI_API_KEY)' });
    try {
      const upstream = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session: {
            type: 'realtime',
            model: REALTIME_MODEL,
            audio: {
              output: { voice: session.voice, speed: session.speed },
              input: {
                transcription: { model: 'gpt-4o-mini-transcribe' },
                // push-to-talk: the client commits the audio buffer itself
                turn_detection: null,
              },
            },
          },
        }),
      });
      const text = await upstream.text();
      let json = {};
      try {
        json = JSON.parse(text);
      } catch {
        // OpenAI answered with something that is not JSON
      }
      if (!upstream.ok || !json.value) {
        return send(502, { error: json.error?.message ?? `OpenAI HTTP ${upstream.status}` });
      }
      return send(200, { clientSecret: json.value, model: REALTIME_MODEL });
    } catch (err) {
      return send(502, { error: err instanceof Error ? err.message : 'OpenAI request failed' });
    }
  };
}
