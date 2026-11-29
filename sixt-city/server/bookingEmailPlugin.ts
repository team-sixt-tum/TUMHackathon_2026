import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { Resend } from 'resend';
import {
  BookingConfirmationEmailPayload,
  generateSixtBookingPdf,
} from './bookingInvoicePdf';
import { buildSixtConfirmationEmail } from './bookingEmailTemplate';
import { SIXT_LOGO_CID } from './emails/SixtBookingConfirmation';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

let cachedSixtLogoPng: Buffer | null | undefined;
function loadSixtLogoPng(): Buffer | null {
  if (cachedSixtLogoPng !== undefined) return cachedSixtLogoPng;
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const candidates = [
    path.resolve(appDir, 'public/branding/sixt-logo.png'),
    path.resolve(appDir, 'dist/branding/sixt-logo.png'),
  ];
  for (const logoPath of candidates) {
    try {
      cachedSixtLogoPng = fs.readFileSync(logoPath);
      return cachedSixtLogoPng;
    } catch {
      continue;
    }
  }
  cachedSixtLogoPng = null;
  return null;
}

function readEnvValue(names: string[]): string | null {
  for (const name of names) {
    const val = process.env[name];
    if (val && val.trim()) return val.trim();
  }
  // Local dev fallback: inspect sixt-city/.env and repo-root .env
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const candidates = [
    path.resolve(appDir, '.env'),
    path.resolve(appDir, '..', '.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  for (const envPath of candidates) {
    let raw = '';
    try {
      raw = fs.readFileSync(envPath, 'utf8');
    } catch {
      continue;
    }
    for (const name of names) {
      const re = new RegExp(`^\\s*${name}\\s*=\\s*["']?([^"'\\r\\n]+)`, 'm');
      const match = raw.match(re);
      if (match?.[1]?.trim()) return match[1].trim();
    }
  }
  return null;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 512 * 1024) {
        reject(new Error('Request payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/**
 * Vite dev & preview server plugin serving POST /api/booking/send-confirmation.
 * Generates an official SIXT-branded PDF Booking Confirmation & VAT Invoice and
 * dispatches it together with a branded HTML email via Resend.
 */
export function bookingEmailPlugin(): Plugin {
  const handleRequest = async (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void
  ): Promise<void> => {
    const url = req.url ?? '';
    const pathname = url.split('?')[0];
    if (pathname !== '/api/booking/send-confirmation') {
      next();
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed. Use POST.' });
      return;
    }

    try {
      const raw = await readBody(req);
      const payload = JSON.parse(raw || '{}') as BookingConfirmationEmailPayload;

      const toEmail = (payload.billingEmail || payload.driverEmail || '').trim();
      if (!EMAIL_RE.test(toEmail)) {
        sendJson(res, 400, { ok: false, error: 'Please provide a valid email address.' });
        return;
      }
      if (!payload.reservationCode || !payload.vehicleTitle) {
        sendJson(res, 400, { ok: false, error: 'Missing required booking confirmation fields.' });
        return;
      }

      const apiKey = readEnvValue(['RESEND_API_KEY', 'RESEND_KEY']);
      if (!apiKey) {
        sendJson(res, 200, {
          ok: false,
          skipped: true,
          reason: 'RESEND_API_KEY is not configured on the server.',
        });
        return;
      }

      const fromAddress =
        readEnvValue(['RESEND_FROM', 'RESEND_FROM_EMAIL']) ||
        'SIXT Rent a Car <onboarding@resend.dev>';

      const { subject, html, text, invoiceNumber } = await buildSixtConfirmationEmail(payload);
      const pdfBytes = await generateSixtBookingPdf({ ...payload, invoiceNumber });
      const safeFileCode = payload.reservationCode.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'SIXT';

      const sixtLogoPng = loadSixtLogoPng();
      const resend = new Resend(apiKey);
      const { data, error } = await resend.emails.send({
        from: fromAddress,
        to: [toEmail],
        subject,
        html,
        text,
        attachments: [
          ...(sixtLogoPng
            ? [
                {
                  filename: 'sixt-logo.png',
                  content: sixtLogoPng,
                  contentType: 'image/png',
                  contentId: SIXT_LOGO_CID,
                },
              ]
            : []),
          {
            filename: `SIXT-Buchungsbestaetigung-Rechnung-${safeFileCode}.pdf`,
            content: Buffer.from(pdfBytes),
          },
        ],
      });

      if (error) {
        console.warn('[booking-email] Resend rejected email:', error);
        sendJson(res, 502, {
          ok: false,
          error: error.message || 'Resend email delivery failed.',
        });
        return;
      }

      console.info(
        `[booking-email] Sent SIXT confirmation & PDF invoice (${invoiceNumber}) to ${toEmail} (id=${data?.id ?? 'ok'})`
      );
      sendJson(res, 200, {
        ok: true,
        id: data?.id ?? null,
        to: toEmail,
        invoiceNumber,
      });
    } catch (err) {
      console.error('[booking-email] Failed to send confirmation email:', err);
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Unexpected server error while sending email.',
      });
    }
  };

  return {
    name: 'sixt-booking-email-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => void handleRequest(req, res, next));
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => void handleRequest(req, res, next));
    },
  };
}
