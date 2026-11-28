import { BookingSuccessPayload } from '../types/booking';

export interface BookingEmailDispatchResult {
  ok: boolean;
  skipped?: boolean;
  to?: string;
  invoiceNumber?: string;
  id?: string | null;
  error?: string;
  reason?: string;
}

const inFlightOrSent = new Map<string, Promise<BookingEmailDispatchResult>>();

/**
 * Triggers the server-side Resend confirmation email + SIXT PDF invoice attachment.
 * Deduplicated per reservationCode so StrictMode mounts and cutscene replays never double-send.
 */
export function sendBookingConfirmationEmail(
  payload: BookingSuccessPayload
): Promise<BookingEmailDispatchResult> {
  const email = (payload.billingRecipient?.email || payload.driverEmail || '').trim();
  if (!email || !email.includes('@')) {
    return Promise.resolve({ ok: false, skipped: true, reason: 'No valid email address entered.' });
  }

  const dedupeKey = `${payload.reservationCode}::${email.toLowerCase()}`;
  const existing = inFlightOrSent.get(dedupeKey);
  if (existing) return existing;

  const lineItems = payload.priceBreakdown
    .filter((sec) => (sec.type || '').toUpperCase() !== 'TOTAL')
    .flatMap((sec) =>
      sec.lines.map((line) => ({
        description: line.description,
        amount: line.amount,
        currency: line.currency || 'EUR',
      }))
    );

  const resolvedCurrency =
    lineItems.find((l) => l.currency)?.currency ||
    (/\bUSD\b|\$/.test(payload.totalPriceLabel) ? 'USD' : 'EUR');

  const body = {
    reservationCode: payload.reservationCode,
    vehicleTitle: payload.vehicleTitle,
    vehicleSubtitle: payload.vehicleSubtitle,
    vehicleImageUrl: payload.vehicleImageUrl,
    acrissCode: payload.acrissCode,
    bodyStyle: payload.bodyStyle,
    transmission: payload.transmission,
    seats: payload.seats,
    bags: payload.bags,
    pickupLocation: payload.pickupLocation,
    returnLocation: payload.returnLocation,
    pickupAddress: payload.pickupAddress,
    returnAddress: payload.returnAddress,
    pickupHours: payload.pickupHours,
    returnHours: payload.returnHours,
    pickupDate: payload.pickupDate,
    returnDate: payload.returnDate,
    pickupTime: payload.pickupTime,
    returnTime: payload.returnTime,
    days: payload.days,
    driverName: payload.driverName,
    driverEmail: payload.driverEmail,
    driverPhone: payload.driverPhone,
    additionalDrivers: payload.additionalDrivers?.map((d) => d.name),
    billingName: payload.billingRecipient?.name,
    billingCompany: payload.billingRecipient?.company,
    billingEmail: email,
    billingPhone: payload.billingRecipient?.phone,
    billingAddress: payload.billingRecipient?.address,
    mileageTitle: payload.mileageTitle,
    mileagePriceLabel: payload.mileagePriceLabel,
    protectionName: payload.protectionName,
    protectionStars: payload.protectionStars,
    protectionDeductible: payload.protectionDeductible,
    protectionPriceLabel: payload.protectionPriceLabel,
    equippedItems: payload.equippedItems.map((it) => ({
      chargeCode: it.chargeCode,
      name: it.mcpName || it.gameName,
      quantity: it.quantity,
      priceLabel: it.priceLabel,
    })),
    lineItems,
    roadVoucherEur: payload.roadVoucherEur,
    totalPriceLabel: payload.totalPriceLabel,
    currency: resolvedCurrency,
    paymentPlan: payload.paymentPlan,
    isLiveMcp: payload.isLiveMcp,
  };

  const reqPromise: Promise<BookingEmailDispatchResult> = fetch('/api/booking/send-confirmation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
    .then(async (res) => {
      const data = (await res.json().catch(() => ({}))) as BookingEmailDispatchResult;
      if (!res.ok && !data.error) {
        return { ok: false, error: `Email server HTTP ${res.status}` };
      }
      return data;
    })
    .catch((err) => ({
      ok: false,
      error: err instanceof Error ? err.message : 'Network error sending email',
    }));

  inFlightOrSent.set(dedupeKey, reqPromise);
  return reqPromise;
}
