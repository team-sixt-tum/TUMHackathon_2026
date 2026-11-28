import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { drivingTelemetryPlugin } from './server/drivingTelemetryPlugin';
import { bookingEmailPlugin } from './server/bookingEmailPlugin';
import { realtimeSessionHandler } from './lib/realtime.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_MODELS_DIR = path.resolve(__dirname, '../models');
const MCP_RESPONSES_DIR = path.resolve(__dirname, '../mcp-docs/responses');
const SIXT_MCP_ENDPOINT = new URL('https://hackatum26-mcp-stage.goorange.sixt.com/customer/mcp');

interface SnapshotOffer {
  offer_id: string;
  offer_matrix_id: string;
  group_type: string;
  title: string;
  subtitle?: string;
  body_style?: string;
  vehicle_images_v2?: Array<{
    key?: string;
    images?: Array<{ small_url?: string; medium_url?: string; large_url?: string }>;
  }>;
  transmission_type?: string;
  transmission_display?: string;
  passengers_count?: number;
  bags_count?: number;
  price_total?: { display_amount: { currency_code: string; value: number }; display_suffix?: string };
  price_per_day?: { display_amount: { currency_code: string; value: number }; display_suffix?: string };
  is_electric?: boolean;
  is_hybrid?: boolean;
}

interface SnapshotDraftState {
  bookingId: string;
  offer: SnapshotOffer;
  days: number;
  currency: string;
  baseTotal: number;
  mileagePlans: Array<{
    plan_number: string;
    title: string;
    description?: string;
    extra_mileage_cost?: string;
    price_label?: string;
    is_selected: boolean;
  }>;
  packages: Array<{
    id: string;
    name: string;
    features?: string[];
    price: number;
    price_label: string;
    deductible_text?: string;
    is_selected: boolean;
    stars?: number;
    icon_url?: string;
  }>;
  addons: Array<{
    charge_code: string;
    name?: string;
    title?: string;
    price_label: string;
    is_selected: boolean;
    quantity?: number;
    is_protection?: boolean;
    icon_url?: string;
  }>;
  driver: Record<string, string> | null;
}

function createMunichSnapshotResponder() {
  let cachedOffers: SnapshotOffer[] | null = null;
  let cachedSuggest: Record<string, unknown> | null = null;
  let cachedSelect: Record<string, unknown> | null = null;
  let cachedCreateTemplate: Record<string, unknown> | null = null;
  let cachedAddOnsTemplate: Record<string, unknown> | null = null;
  let cachedPackagesTemplate: Record<string, unknown> | null = null;
  const drafts = new Map<string, SnapshotDraftState>();
  const matrixDays = new Map<string, { pickupDate: string; returnDate: string; days: number }>();

  const loadJson = (fileName: string): Record<string, unknown> | null => {
    const full = path.join(MCP_RESPONSES_DIR, fileName);
    if (!fs.existsSync(full)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as {
        result?: { structuredContent?: Record<string, unknown> };
      };
      return parsed.result?.structuredContent ?? null;
    } catch {
      return null;
    }
  };

  const getAllOffers = (): SnapshotOffer[] => {
    if (cachedOffers) return cachedOffers;
    cachedOffers = [];
    if (!fs.existsSync(MCP_RESPONSES_DIR)) return cachedOffers;
    const files = fs
      .readdirSync(MCP_RESPONSES_DIR)
      .filter((f) => f.startsWith('03') && f.endsWith('.json'))
      .sort((a, b) => {
        const num = (name: string) => {
          const m = name.match(/page(\d+)/);
          return m ? Number(m[1]) : 1;
        };
        return num(a) - num(b);
      });
    for (const file of files) {
      const sc = loadJson(file);
      if (sc && Array.isArray(sc.offers)) {
        cachedOffers.push(...(sc.offers as SnapshotOffer[]));
      }
    }
    return cachedOffers;
  };

  const parsePriceNumber = (label?: string): { amount: number; perDay: boolean } => {
    if (!label) return { amount: 0, perDay: false };
    const m = label.match(/(\d+(?:\.\d+)?)/);
    const amount = m ? Number(m[1]) : 0;
    const perDay = /\/\s*day/i.test(label);
    return { amount, perDay };
  };

  const computeDraftTotal = (d: SnapshotDraftState): string => {
    let total = d.baseTotal;
    const selMileage = d.mileagePlans.find((m) => m.is_selected);
    if (selMileage?.price_label) {
      const p = parsePriceNumber(selMileage.price_label);
      total += p.perDay ? p.amount * d.days : p.amount;
    }
    const selPkg = d.packages.find((p) => p.is_selected);
    if (selPkg && selPkg.price > 0) {
      total += selPkg.price * d.days;
    }
    for (const addon of d.addons) {
      if (!addon.is_selected) continue;
      const qty = Math.max(1, addon.quantity ?? 1);
      const p = parsePriceNumber(addon.price_label);
      total += (p.perDay ? p.amount * d.days : p.amount) * qty;
    }
    return `${total.toFixed(2)} ${d.currency}`;
  };

  const wrapResult = (id: unknown, structuredContent: Record<string, unknown>) => ({
    jsonrpc: '2.0',
    id: id ?? 1,
    result: {
      content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
      structuredContent,
    },
  });

  return (bodyText: string): { status: number; text: string } => {
    const rpc = JSON.parse(bodyText) as {
      id?: unknown;
      params?: { name?: string; arguments?: Record<string, unknown> };
    };
    const tool = rpc.params?.name;
    const args = rpc.params?.arguments ?? {};

    if (tool === 'SuggestLocations') {
      cachedSuggest ??= loadJson('01_SuggestLocations.json') ?? {
        next_step: 'SelectLocation',
        suggestions: [
          {
            location: {
              is_sixt_branch: true,
              location_id: 'BRANCH:11',
              title: 'Munich Airport',
              type: 'airport',
            },
          },
        ],
      };
      return { status: 200, text: JSON.stringify(wrapResult(rpc.id, cachedSuggest)) };
    }

    if (tool === 'SelectLocation') {
      cachedSelect ??= loadJson('02_SelectLocation.json') ?? {
        formatted_address: 'Terminalstr. Mitte/MWZ temp, München, 85356, DE',
        is_branch: true,
        is_serviceable: true,
        location_selection_id: 'munich-snapshot-branch-11',
        title: 'Munich Airport',
        next_step: 'GetOffers',
      };
      return { status: 200, text: JSON.stringify(wrapResult(rpc.id, cachedSelect)) };
    }

    if (tool === 'GetOffers') {
      const all = getAllOffers();
      const pageSize = 8;
      const page = Math.max(1, Number(args.page ?? 1));
      const totalPages = Math.max(1, Math.ceil(all.length / pageSize));
      const pickupDate = String(args.pickup_date ?? '2026-12-10');
      const returnDate = String(args.return_date ?? '2026-12-13');
      const diffDays = Math.max(
        1,
        Math.round(
          (new Date(`${returnDate}T10:00:00Z`).getTime() -
            new Date(`${pickupDate}T10:00:00Z`).getTime()) /
            (1000 * 60 * 60 * 24)
        ) || 3
      );
      const matrixId = String(args.offer_matrix_id || `munich-snapshot-${pickupDate}-${returnDate}`);
      matrixDays.set(matrixId, { pickupDate, returnDate, days: diffDays });

      const slice = all.slice((page - 1) * pageSize, page * pageSize).map((offer) => {
        const dayVal = offer.price_per_day?.display_amount?.value ?? 50;
        const currency = offer.price_per_day?.display_amount?.currency_code ?? 'EUR';
        return {
          ...offer,
          offer_matrix_id: matrixId,
          price_total: {
            display_amount: {
              currency_code: currency,
              value: Number((dayVal * diffDays).toFixed(2)),
            },
            display_suffix: 'total',
          },
        };
      });

      return {
        status: 200,
        text: JSON.stringify(
          wrapResult(rpc.id, {
            offers: slice,
            offer_matrix_id: matrixId,
            pickup_location: 'Munich Airport',
            return_location: 'Munich Airport',
            pickup_date_time: `${pickupDate} ${args.pickup_time ?? '10:00'}`,
            return_date_time: `${returnDate} ${args.return_time ?? '10:00'}`,
            total_offers: all.length,
            page,
            page_size: pageSize,
            total_pages: totalPages,
            has_more: page < totalPages,
            next_step: 'CreateBooking',
          })
        ),
      };
    }

    if (tool === 'CreateBooking') {
      const offerId = String(args.offer_id ?? '');
      const matrixId = String(args.offer_matrix_id ?? '');
      const all = getAllOffers();
      const offer = all.find((o) => o.offer_id === offerId) ?? all[0];
      const trip = matrixDays.get(matrixId) ?? { pickupDate: '2026-12-10', returnDate: '2026-12-13', days: 3 };
      cachedCreateTemplate ??= loadJson('04_CreateBooking.json') ?? {};
      const bookingId = `snap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const currency = offer?.price_per_day?.display_amount?.currency_code ?? 'EUR';
      const baseTotal = Number(((offer?.price_per_day?.display_amount?.value ?? 50) * trip.days).toFixed(2));

      const draft: SnapshotDraftState = {
        bookingId,
        offer,
        days: trip.days,
        currency,
        baseTotal,
        mileagePlans: structuredClone(
          (cachedCreateTemplate.mileage_plans as SnapshotDraftState['mileagePlans']) ?? []
        ),
        packages: structuredClone(
          (cachedCreateTemplate.packages as SnapshotDraftState['packages']) ?? []
        ),
        addons: structuredClone(
          (cachedCreateTemplate.addons as SnapshotDraftState['addons']) ?? []
        ),
        driver: null,
      };
      drafts.set(bookingId, draft);

      return {
        status: 200,
        text: JSON.stringify(
          wrapResult(rpc.id, {
            booking_id: bookingId,
            vehicle: {
              title: offer?.title ?? 'SIXT Vehicle',
              sub_title: offer?.subtitle ?? '',
              group_type: offer?.group_type ?? 'SEDAN',
              transmission: offer?.transmission_type ?? 'automatic',
              passengers: offer?.passengers_count ?? 5,
            },
            mileage_plans: draft.mileagePlans,
            packages: draft.packages,
            addons: draft.addons,
            total_price: computeDraftTotal(draft),
            currency,
            missing_driver_fields: ['first_name', 'last_name', 'email', 'phone', 'birthdate'],
            next_step: 'ConfigureDriver',
          })
        ),
      };
    }

    if (tool === 'ConfigureMileagePlan') {
      const draft = drafts.get(String(args.booking_id ?? ''));
      if (!draft) {
        return { status: 404, text: JSON.stringify({ error: { code: -32004, message: 'Draft not found' } }) };
      }
      const planNumber = String(args.plan_number ?? '');
      for (const m of draft.mileagePlans) m.is_selected = m.plan_number === planNumber;
      return {
        status: 200,
        text: JSON.stringify(
          wrapResult(rpc.id, {
            booking_id: draft.bookingId,
            mileage_plans: draft.mileagePlans,
            packages: draft.packages,
            addons: draft.addons,
            total_price: computeDraftTotal(draft),
            currency: draft.currency,
            next_step: 'GetProtectionPackages',
          })
        ),
      };
    }

    if (tool === 'GetProtectionPackages') {
      const draft = drafts.get(String(args.booking_id ?? ''));
      if (!draft) {
        return { status: 404, text: JSON.stringify({ error: { code: -32004, message: 'Draft not found' } }) };
      }
      cachedPackagesTemplate ??= loadJson('07_GetProtectionPackages.json') ?? {};
      const tplPkgs = (cachedPackagesTemplate.packages as SnapshotDraftState['packages']) ?? [];
      const tplById = new Map(tplPkgs.map((p) => [p.id, p]));
      const packages = draft.packages.map((p) => {
        const rich = tplById.get(p.id);
        return rich
          ? {
              ...p,
              features: p.features?.length ? p.features : rich.features,
              deductible_text: p.deductible_text || rich.deductible_text,
              stars: p.stars ?? rich.stars,
            }
          : p;
      });
      return {
        status: 200,
        text: JSON.stringify(
          wrapResult(rpc.id, {
            booking_id: draft.bookingId,
            total_price: computeDraftTotal(draft),
            currency: draft.currency,
            packages,
            next_step: 'ConfigureAddOns',
          })
        ),
      };
    }

    if (tool === 'GetAddOns') {
      const draft = drafts.get(String(args.booking_id ?? ''));
      if (!draft) {
        return { status: 404, text: JSON.stringify({ error: { code: -32004, message: 'Draft not found' } }) };
      }
      cachedAddOnsTemplate ??= loadJson('09_GetAddOns.json') ?? {};
      const tplAddons =
        (cachedAddOnsTemplate.addons as Array<
          SnapshotDraftState['addons'][number] & { description?: string; max_quantity?: number }
        >) ?? [];
      const draftByCode = new Map(draft.addons.map((a) => [a.charge_code, a]));
      const addons = tplAddons.map((rich) => {
        const cur = draftByCode.get(rich.charge_code);
        return {
          ...rich,
          price_label: cur?.price_label || rich.price_label,
          is_selected: cur?.is_selected ?? false,
          quantity: cur?.quantity,
        };
      });
      return {
        status: 200,
        text: JSON.stringify(
          wrapResult(rpc.id, {
            booking_id: draft.bookingId,
            total_price: computeDraftTotal(draft),
            currency: draft.currency,
            addons,
            next_step: 'ConfigureAddOns',
          })
        ),
      };
    }

    if (tool === 'ConfigureAddOns') {
      const draft = drafts.get(String(args.booking_id ?? ''));
      if (!draft) {
        return { status: 404, text: JSON.stringify({ error: { code: -32004, message: 'Draft not found' } }) };
      }
      if (Array.isArray(args.packages)) {
        const selectedIds = new Set((args.packages as string[]).map(String));
        for (const p of draft.packages) p.is_selected = selectedIds.has(p.id);
      }
      if (Array.isArray(args.product_options)) {
        for (const opt of args.product_options as Array<{ charge_code: string; quantity: number }>) {
          const item = draft.addons.find((a) => a.charge_code === opt.charge_code);
          if (item) {
            item.is_selected = opt.quantity > 0;
            item.quantity = opt.quantity > 0 ? opt.quantity : 0;
          }
        }
      }
      return {
        status: 200,
        text: JSON.stringify(
          wrapResult(rpc.id, {
            booking_id: draft.bookingId,
            mileage_plans: draft.mileagePlans,
            packages: draft.packages,
            addons: draft.addons,
            total_price: computeDraftTotal(draft),
            currency: draft.currency,
            next_step: 'GetBookingSummary',
          })
        ),
      };
    }

    if (tool === 'ConfigureDriver') {
      const draft = drafts.get(String(args.booking_id ?? ''));
      if (!draft) {
        return { status: 404, text: JSON.stringify({ error: { code: -32004, message: 'Draft not found' } }) };
      }
      draft.driver = {
        first_name: String(args.first_name ?? ''),
        last_name: String(args.last_name ?? ''),
        email: String(args.email ?? ''),
        phone_number: String(args.phone_number ?? ''),
        date_of_birth: String(args.date_of_birth ?? ''),
      };
      return {
        status: 200,
        text: JSON.stringify(
          wrapResult(rpc.id, {
            driver: draft.driver,
            missing_driver_fields: [],
            total_price: computeDraftTotal(draft),
            currency: draft.currency,
            next_step: 'GetBookingSummary',
          })
        ),
      };
    }

    if (tool === 'GetBookingSummary') {
      const draft = drafts.get(String(args.booking_id ?? ''));
      if (!draft) {
        return { status: 404, text: JSON.stringify({ error: { code: -32004, message: 'Draft not found' } }) };
      }
      const totalStr = computeDraftTotal(draft);
      const totalNum = Number(totalStr.split(' ')[0]) || draft.baseTotal;
      const dayRate = Number((draft.baseTotal / Math.max(1, draft.days)).toFixed(2));
      const rentalLines: Array<{ description: string; amount: number; currency: string }> = [
        {
          description: `${draft.days} Rental day${draft.days === 1 ? '' : 's'} × €${dayRate.toFixed(2)}`,
          amount: draft.baseTotal,
          currency: draft.currency,
        },
      ];
      const selMileage = draft.mileagePlans.find((m) => m.is_selected);
      if (selMileage?.price_label) {
        const mp = parsePriceNumber(selMileage.price_label);
        const amt = Number((mp.perDay ? mp.amount * draft.days : mp.amount).toFixed(2));
        if (amt > 0) {
          rentalLines.push({
            description: `Mileage · ${selMileage.title}`,
            amount: amt,
            currency: draft.currency,
          });
        }
      }
      const selPkg = draft.packages.find((p) => p.is_selected);
      if (selPkg && selPkg.price > 0) {
        rentalLines.push({
          description: selPkg.name,
          amount: Number((selPkg.price * draft.days).toFixed(2)),
          currency: draft.currency,
        });
      }
      const selectedAddOns: Array<{ charge_code: string; name: string; price_label: string; quantity: number }> = [];
      for (const addon of draft.addons) {
        if (!addon.is_selected) continue;
        const qty = Math.max(1, addon.quantity ?? 1);
        const ap = parsePriceNumber(addon.price_label);
        const amt = Number(((ap.perDay ? ap.amount * draft.days : ap.amount) * qty).toFixed(2));
        const label = addon.name || addon.title || addon.charge_code;
        selectedAddOns.push({
          charge_code: addon.charge_code,
          name: label,
          price_label: addon.price_label,
          quantity: qty,
        });
        rentalLines.push({
          description: qty > 1 ? `${label} × ${qty}` : label,
          amount: amt,
          currency: draft.currency,
        });
      }
      return {
        status: 200,
        text: JSON.stringify(
          wrapResult(rpc.id, {
            total_price: totalStr,
            currency: draft.currency,
            pickup_location: 'Munich Airport',
            return_location: 'Munich Airport',
            mileage_plan: selMileage
              ? {
                  plan_number: selMileage.plan_number,
                  label: selMileage.title,
                  price_label: selMileage.price_label || 'Included',
                }
              : undefined,
            protection: selPkg
              ? { id: selPkg.id, name: selPkg.name, price_label: selPkg.price_label }
              : undefined,
            add_ons: selectedAddOns,
            payment_plan: 'Pay on pickup',
            missing_driver_fields: [],
            terms: [],
            price_breakdown: [
              {
                type: 'RENTAL_CHARGES',
                title: 'Rental & Gear Charges',
                lines: rentalLines,
              },
              {
                type: 'TOTAL',
                title: 'Total (incl. tax)',
                lines: [
                  {
                    description: 'Total (incl. VAT)',
                    amount: totalNum,
                    currency: draft.currency,
                  },
                ],
              },
            ],
            next_step: 'ConfirmBooking',
          })
        ),
      };
    }

    if (tool === 'ConfirmBooking') {
      const draft = drafts.get(String(args.booking_id ?? ''));
      const total = draft ? computeDraftTotal(draft) : String(args.agreed_total_price ?? '');
      const resId = `MUC-${Math.floor(10000000 + Math.random() * 90000000)}`;
      return {
        status: 200,
        text: JSON.stringify(
          wrapResult(rpc.id, {
            reservation_id: resId,
            total_price: total,
          })
        ),
      };
    }

    return {
      status: 400,
      text: JSON.stringify({ error: { code: -32601, message: `Unsupported snapshot tool: ${tool}` } }),
    };
  };
}

function postToSixtMcp(bodyText: string): Promise<{ status: number; contentType: string; text: string }> {
  return new Promise((resolve, reject) => {
    const bodyBuf = Buffer.from(bodyText, 'utf8');
    const upstreamReq = https.request(
      {
        hostname: SIXT_MCP_ENDPOINT.hostname,
        port: SIXT_MCP_ENDPOINT.port || 443,
        path: SIXT_MCP_ENDPOINT.pathname + SIXT_MCP_ENDPOINT.search,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': String(bodyBuf.length),
          Accept: 'application/json, text/event-stream',
          'User-Agent': 'mcp-explorer/1.0',
        },
        timeout: 20000,
      },
      (upstreamRes) => {
        const resChunks: Buffer[] = [];
        upstreamRes.on('data', (c: Buffer) => resChunks.push(c));
        upstreamRes.on('end', () => {
          resolve({
            status: upstreamRes.statusCode ?? 502,
            contentType: String(upstreamRes.headers['content-type'] ?? 'application/json'),
            text: Buffer.concat(resChunks).toString('utf8'),
          });
        });
      }
    );

    upstreamReq.on('timeout', () => {
      upstreamReq.destroy(new Error('SIXT MCP upstream request timed out after 20s'));
    });
    upstreamReq.on('error', reject);
    upstreamReq.write(bodyBuf);
    upstreamReq.end();
  });
}

/**
 * Proxies POST /api/sixt-mcp to the Sixt Customer MCP server.
 * Runs server-side inside Vite dev & preview servers to avoid browser CORS restrictions
 * and supply the Cloudflare-accepted User-Agent header (`mcp-explorer/1.0`).
 */
function sixtMcpProxyPlugin(): Plugin {
  const handleSnapshot = createMunichSnapshotResponder();

  const handleMcpRequest = (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    next: () => void
  ) => {
    const reqUrl = req.url?.split('?')[0];
    if (reqUrl !== '/api/sixt-mcp' && reqUrl !== '/api/sixt-mcp-snapshot') {
      next();
      return;
    }

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Method Not Allowed. Use POST.' }));
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', async () => {
      const bodyText = Buffer.concat(chunks).toString('utf8');

      if (reqUrl === '/api/sixt-mcp-snapshot') {
        try {
          const snap = handleSnapshot(bodyText);
          res.statusCode = snap.status;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('X-Sixt-Mcp-Source', 'snapshot');
          res.setHeader('Cache-Control', 'no-store');
          res.end(snap.text);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: { code: -32000, message: String(err) } }));
        }
        return;
      }

      try {
        const upstream = await postToSixtMcp(bodyText);
        if (upstream.status >= 400) {
          console.error(
            `[sixt-mcp-proxy] Upstream HTTP ${upstream.status}:`,
            upstream.text.slice(0, 300)
          );
        }
        res.statusCode = upstream.status;
        res.setHeader('Content-Type', upstream.contentType);
        res.setHeader('X-Sixt-Mcp-Source', 'live');
        res.setHeader('Cache-Control', 'no-store');
        res.end(upstream.text);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Upstream Sixt MCP request failed';
        console.error('[sixt-mcp-proxy] Error:', msg);
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            error: {
              code: -32000,
              message: msg,
            },
          })
        );
      }
    });
  };

  return {
    name: 'sixt-mcp-proxy',
    configureServer(server) {
      server.middlewares.use(handleMcpRequest);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handleMcpRequest);
    },
  };
}

/** Lighter copies made by tools/optimize-models.mjs (preferred when present) */
const OPTIMIZED_MODELS_DIR = path.resolve(__dirname, '.model-cache');

function resolveModel(fileName: string): string | null {
  const optimized = path.resolve(OPTIMIZED_MODELS_DIR, fileName);
  if (optimized.startsWith(OPTIMIZED_MODELS_DIR) && fs.existsSync(optimized)) return optimized;
  const shared = path.resolve(SHARED_MODELS_DIR, fileName);
  if (shared.startsWith(SHARED_MODELS_DIR) && fs.existsSync(shared)) return shared;
  return null;
}

/** public/models sub-folders whose GLBs have lighter copies in `.model-cache/<folder>/` */
const OPTIMIZED_PUBLIC_DIRS = ['police', 'npcs', 'character'];

function resolveOptimizedPublicModel(dir: string, fileName: string): string | null {
  const cacheDir = path.resolve(OPTIMIZED_MODELS_DIR, dir);
  const optimized = path.resolve(cacheDir, fileName);
  if (optimized.startsWith(cacheDir) && fs.existsSync(optimized)) return optimized;
  return null;
}

/**
 * Serves vehicle GLB/glTF assets from the repo-level `../models` folder under
 * `/models/vehicles/*` without duplicating large binary files in git, and serves
 * optimized copies of police and NPC models from `.model-cache/<folder>/*`.
 * Files placed in `public/models/vehicles/` still take precedence.
 */
function sharedParentModelsPlugin(): Plugin {
  const streamFile = (
    filePath: string,
    fileName: string,
    method: string | undefined,
    res: import('node:http').ServerResponse
  ) => {
    const stat = fs.statSync(filePath);
    const contentType = fileName.endsWith('.glb')
      ? 'model/gltf-binary'
      : fileName.endsWith('.gltf')
        ? 'model/gltf+json'
        : 'application/octet-stream';

    // let the browser cache the (large) models; revalidate cheaply with Last-Modified
    const lastModified = stat.mtime.toUTCString();
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.setHeader('Last-Modified', lastModified);
    const since = (res.req?.headers['if-modified-since'] as string | undefined) ?? '';
    if (since && new Date(since).getTime() >= Math.floor(stat.mtimeMs / 1000) * 1000) {
      res.statusCode = 304;
      res.end();
      return;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(stat.size));
    if (method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  };

  const serveFromSharedDir = (
    reqUrl: string | undefined,
    method: string | undefined,
    res: import('node:http').ServerResponse,
    next: () => void
  ) => {
    if (!reqUrl) {
      next();
      return;
    }

    const optimizedDir = OPTIMIZED_PUBLIC_DIRS.find((dir) => reqUrl.startsWith(`/models/${dir}/`));
    if (optimizedDir) {
      const fileName = path.basename(decodeURIComponent(reqUrl.split('?')[0]));
      const cached = resolveOptimizedPublicModel(optimizedDir, fileName);
      if (cached) {
        streamFile(cached, fileName, method, res);
        return;
      }
      next();
      return;
    }

    if (!reqUrl.startsWith('/models/vehicles/')) {
      next();
      return;
    }

    const fileName = path.basename(decodeURIComponent(reqUrl.split('?')[0]));
    const localPublicPath = path.resolve(__dirname, 'public/models/vehicles', fileName);
    if (fs.existsSync(localPublicPath)) {
      next();
      return;
    }

    const sharedPath = resolveModel(fileName);
    if (!sharedPath) {
      next();
      return;
    }

    streamFile(sharedPath, fileName, method, res);
  };

  return {
    name: 'shared-parent-models',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        serveFromSharedDir(req.url, req.method, res, next);
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        serveFromSharedDir(req.url, req.method, res, next);
      });
    },
    closeBundle() {
      if (fs.existsSync(SHARED_MODELS_DIR)) {
        const outDir = path.resolve(__dirname, 'dist/models/vehicles');
        fs.mkdirSync(outDir, { recursive: true });
        const registryPath = path.resolve(__dirname, 'src/config/vehicleRegistry.ts');
        const registryText = fs.existsSync(registryPath) ? fs.readFileSync(registryPath, 'utf8') : '';
        for (const file of fs.readdirSync(SHARED_MODELS_DIR)) {
          if (!file.endsWith('.glb') && !file.endsWith('.gltf')) continue;
          if (!registryText.includes(file)) continue;
          const dst = path.join(outDir, file);
          fs.copyFileSync(resolveModel(file) ?? path.join(SHARED_MODELS_DIR, file), dst);
        }
      }
      for (const dir of OPTIMIZED_PUBLIC_DIRS) {
        const cacheDir = path.resolve(OPTIMIZED_MODELS_DIR, dir);
        if (!fs.existsSync(cacheDir)) continue;
        const outDir = path.resolve(__dirname, 'dist/models', dir);
        fs.mkdirSync(outDir, { recursive: true });
        for (const file of fs.readdirSync(cacheDir)) {
          if (!file.endsWith('.glb')) continue;
          fs.copyFileSync(path.join(cacheDir, file), path.join(outDir, file));
        }
      }
    },
  };
}

/**
 * POST /api/intro/realtime-session (Rico, intro), /api/cara/realtime-session (Cara, in-game
 * calls): handlers from lib/realtime.js.
 */
const REALTIME_ROUTES: Record<string, ReturnType<typeof realtimeSessionHandler>> = {
  '/api/intro/realtime-session': realtimeSessionHandler('intro'),
  '/api/cara/realtime-session': realtimeSessionHandler('cara'),
};

function introRealtimePlugin(): Plugin {
  const handle = (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    next: () => void
  ) => {
    const route = REALTIME_ROUTES[req.url?.split('?')[0] ?? ''];
    if (!route) {
      next();
      return;
    }
    void route(req, res);
  };
  return {
    name: 'intro-realtime-session',
    configureServer(server) {
      server.middlewares.use(handle);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handle);
    },
  };
}

/**
 * Production (vite preview): sends the .br / .gz files written by tools/precompress.mjs and sets
 * cache headers (hashed assets are immutable). Falls through to the normal static server.
 */
function precompressedStatic(): Plugin {
  const dist = path.resolve(__dirname, 'dist');
  const TYPES: Record<string, string> = {
    '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
    '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream',
    '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
  };
  return {
    name: 'precompressed-static',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        let rel: string;
        try {
          rel = decodeURIComponent((req.url ?? '/').split('?')[0]);
        } catch {
          return next();
        }
        if (rel.endsWith('/')) rel += 'index.html';
        const file = path.join(dist, rel);
        if (!file.startsWith(dist + path.sep)) return next();
        const type = TYPES[path.extname(file).toLowerCase()];
        if (!type) return next();
        const accept = String(req.headers['accept-encoding'] ?? '');
        const enc = /\bbr\b/.test(accept) && fs.existsSync(file + '.br') ? 'br' : /\bgzip\b/.test(accept) && fs.existsSync(file + '.gz') ? 'gzip' : null;
        if (!enc) return next();
        const src = file + (enc === 'br' ? '.br' : '.gz');
        const stat = fs.statSync(src);
        const size = stat.size;
        // cheap revalidation once max-age is over (big models: 304 instead of a new download)
        const etag = `"${enc}-${size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
        res.setHeader('ETag', etag);
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : rel.endsWith('.html') ? 'no-cache' : 'public, max-age=3600');
        if (req.headers['if-none-match'] === etag) {
          res.statusCode = 304;
          return res.end();
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', type);
        res.setHeader('Content-Encoding', enc);
        res.setHeader('Content-Length', String(size));
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(src).pipe(res);
      });
    },
  };
}

/**
 * Exposes lightweight runtime feature flags from process.env / .env (GET /api/runtime-config)
 * so Docker / Cloud Run deployments can toggle features like VITE_CAR_NPCS without rebuilding.
 */
function runtimeConfigPlugin(): Plugin {
  const readEnvFlag = (names: string[]): string | undefined => {
    for (const name of names) {
      const v = process.env[name];
      if (v !== undefined && v.trim() !== '') return v.trim();
    }
    const envPath = path.resolve(__dirname, '.env');
    if (fs.existsSync(envPath)) {
      try {
        const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
        for (const raw of lines) {
          const line = raw.trim();
          if (!line || line.startsWith('#')) continue;
          const eq = line.indexOf('=');
          if (eq <= 0) continue;
          const key = line.slice(0, eq).trim();
          if (!names.includes(key)) continue;
          return line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        }
      } catch {
        // ignore unreadable .env
      }
    }
    return undefined;
  };

  const handle = (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    next: () => void
  ) => {
    if (req.url?.split('?')[0] !== '/api/runtime-config') {
      next();
      return;
    }
    const rawCarNpcs = readEnvFlag(['VITE_CAR_NPCS', 'CAR_NPCS']);
    const carNpcs =
      rawCarNpcs === undefined
        ? null
        : !['0', 'false', 'off', 'no'].includes(rawCarNpcs.toLowerCase());
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ carNpcs }));
  };

  return {
    name: 'runtime-config',
    configureServer(server) {
      server.middlewares.use(handle);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handle);
    },
  };
}

export default defineConfig({
  plugins: [
    precompressedStatic(),
    react(),
    runtimeConfigPlugin(),
    sharedParentModelsPlugin(),
    sixtMcpProxyPlugin(),
    introRealtimePlugin(),
    drivingTelemetryPlugin(),
    bookingEmailPlugin(),
  ],
  server: {
    port: 5173,
    host: true,
    allowedHosts: true,
  },
  // the deployed preview server answers on its Cloud Run hostname
  preview: {
    allowedHosts: true,
  },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat'],
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
});
