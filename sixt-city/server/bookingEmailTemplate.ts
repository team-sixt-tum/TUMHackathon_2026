import {
  BookingConfirmationEmailPayload,
  buildInvoiceNumber,
  formatDateEn,
  formatEur,
  parseCurrencyAmount,
} from './bookingInvoicePdf';
import { createElement } from 'react';
import { render } from '@react-email/components';
import { SixtBookingConfirmation } from './emails/SixtBookingConfirmation';

function renderStars(count: number): string {
  const n = Math.max(0, Math.min(3, Math.round(count)));
  if (n === 0) return 'Standard';
  return '★'.repeat(n) + '☆'.repeat(3 - n);
}

/**
 * Builds the view model for the React Email template (emails/SixtBookingConfirmation.tsx),
 * renders it to email-client-safe HTML, and adds a plain-text fallback.
 */
export async function buildSixtConfirmationEmail(payload: BookingConfirmationEmailPayload): Promise<{
  subject: string;
  html: string;
  text: string;
  invoiceNumber: string;
}> {
  const invoiceNumber = payload.invoiceNumber || buildInvoiceNumber(payload.reservationCode);
  const currency = payload.currency || 'EUR';
  const voucherEur = payload.roadVoucherEur && payload.roadVoucherEur > 0 ? payload.roadVoucherEur : 0;

  const parsedLabelTotal = payload.totalAmountEur ?? parseCurrencyAmount(payload.totalPriceLabel);
  const itemsSum = (payload.lineItems ?? []).reduce((acc, it) => acc + it.amount, 0);
  const gross =
    parsedLabelTotal !== null && parsedLabelTotal >= 0
      ? Math.max(0, parsedLabelTotal - voucherEur)
      : Math.max(0, itemsSum - voucherEur);
  const net = gross / 1.19;
  const vat = gross - net;
  const displayTotal = gross > 0 ? formatEur(gross, currency) : payload.totalPriceLabel;

  const recipientDisplayName = (payload.billingName || payload.driverName || 'SIXT Guest').trim();
  const firstName = recipientDisplayName.split(/\s+/)[0];
  const allDriverNames = [payload.driverName, ...(payload.additionalDrivers ?? [])]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(', ');
  const pickupDateText = formatDateEn(payload.pickupDate);
  const returnDateText = formatDateEn(payload.returnDate);
  const daysLabel = `${payload.days} ${payload.days === 1 ? 'Day' : 'Days'}`;

  const specs = [
    payload.bodyStyle,
    payload.acrissCode ? `ACRISS ${payload.acrissCode}` : null,
    payload.transmission,
    payload.seats ? `${payload.seats} Seats` : null,
    payload.bags ? `${payload.bags} Bags` : null,
  ].filter(Boolean) as string[];

  // Build itemized invoice rows
  const invoiceRows: Array<{ desc: string; amount: string; discount?: boolean }> = [];
  if (payload.lineItems && payload.lineItems.length > 0) {
    for (const item of payload.lineItems) {
      invoiceRows.push({
        desc: item.description,
        amount: formatEur(item.amount, item.currency || currency),
        discount: item.amount < 0,
      });
    }
  } else {
    invoiceRows.push({
      desc: `Vehicle Rental: ${payload.vehicleTitle} (${daysLabel})`,
      amount: displayTotal,
    });
  }

  if (payload.equippedItems && payload.equippedItems.length > 0) {
    const existingLower = invoiceRows.map((r) => r.desc.toLowerCase()).join(' ');
    for (const extra of payload.equippedItems) {
      const qtyPrefix = (extra.quantity ?? 1) > 1 ? `${extra.quantity}× ` : '';
      if (!existingLower.includes(extra.name.toLowerCase())) {
        invoiceRows.push({
          desc: `Extra: ${qtyPrefix}${extra.name}`,
          amount: extra.priceLabel || 'Included',
        });
      }
    }
  }

  if (voucherEur > 0) {
    invoiceRows.push({
      desc: `SIXT City Exploration Coin Discount (${voucherEur} × 1 €)`,
      amount: formatEur(-voucherEur, currency),
      discount: true,
    });
  }

  const safeVehicleImg =
    payload.vehicleImageUrl && /^https?:\/\//i.test(payload.vehicleImageUrl)
      ? payload.vehicleImageUrl
      : null;

  const subject = `SIXT Booking Confirmation & Invoice #${payload.reservationCode} — ${payload.vehicleTitle}`;

  const html = await render(
    createElement(SixtBookingConfirmation, {
      firstName,
      reservationCode: payload.reservationCode,
      invoiceNumber,
      vehicleTitle: payload.vehicleTitle,
      vehicleSubtitle: payload.vehicleSubtitle,
      vehicleImageUrl: safeVehicleImg,
      specs,
      pickupLocation: payload.pickupLocation,
      returnLocation: payload.returnLocation || payload.pickupLocation,
      pickupAddress: payload.pickupAddress,
      returnAddress: payload.returnAddress || payload.pickupAddress,
      pickupHours: payload.pickupHours,
      returnHours: payload.returnHours || payload.pickupHours,
      pickupDateText,
      returnDateText,
      pickupTimeText: payload.pickupTime || '10:00',
      returnTimeText: payload.returnTime || '10:00',
      daysLabel,
      protectionName: payload.protectionName || 'Standard Protection',
      protectionStarsLabel: renderStars(payload.protectionStars ?? 0),
      protectionDeductible: payload.protectionDeductible,
      mileageTitle: payload.mileageTitle || 'Unlimited Mileage',
      driverName: allDriverNames || payload.driverName,
      driverPhone: payload.driverPhone,
      invoiceRows,
      netLabel: formatEur(net, currency),
      vatLabel: formatEur(vat, currency),
      totalLabel: displayTotal,
      paymentPlan: payload.paymentPlan || 'Pay on pickup',
    })
  );

  const textLines = [
    'SIXT RENT A CAR — BOOKING CONFIRMATION & INVOICE',
    '================================================',
    `Hello ${recipientDisplayName},`,
    '',
    'Thank you for booking with SIXT! Your reservation is confirmed.',
    'You will find your complete Booking Confirmation & VAT Invoice attached as a PDF.',
    '',
    `Reservation Number: #${payload.reservationCode}`,
    `Invoice Number:     ${invoiceNumber}`,
    `Vehicle:            ${payload.vehicleTitle}`,
    `Driver:             ${allDriverNames || payload.driverName}`,
    ...(payload.billingCompany ? [`Billing Recipient:  ${payload.billingCompany}${payload.billingName ? ` (${payload.billingName})` : ''}`] : []),
    `Pickup Station:     ${payload.pickupLocation}${payload.pickupAddress ? ` (${payload.pickupAddress})` : ''} — ${pickupDateText}, ${payload.pickupTime || '10:00'}`,
    `Return Station:     ${payload.returnLocation || payload.pickupLocation}${(payload.returnAddress || payload.pickupAddress) ? ` (${payload.returnAddress || payload.pickupAddress})` : ''} — ${returnDateText}, ${payload.returnTime || '10:00'} · ${daysLabel}`,
    `Protection Package: ${payload.protectionName || 'Standard Protection'}`,
    `Mileage Plan:       ${payload.mileageTitle || 'Unlimited Mileage'}`,
    '',
    'Invoice Summary:',
    ...invoiceRows.map((r) => `  - ${r.desc}: ${r.amount}`),
    `  Net Amount: ${formatEur(net, currency)}`,
    `  VAT (19%):  ${formatEur(vat, currency)}`,
    `  TOTAL:      ${displayTotal} (${payload.paymentPlan || 'Pay on pickup'})`,
    '',
    "Please bring your valid original driver's license along with your national ID card or passport at pickup.",
    'Sixt GmbH & Co. Autovermietung KG · Zugspitzstraße 1 · 82049 Pullach · Germany',
  ];

  return {
    subject,
    html,
    text: textLines.join('\n'),
    invoiceNumber,
  };
}
