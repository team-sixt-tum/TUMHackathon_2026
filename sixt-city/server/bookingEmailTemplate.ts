import {
  BookingConfirmationEmailPayload,
  buildInvoiceNumber,
  formatDateDe,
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

  const recipientDisplayName = (payload.billingName || payload.driverName || 'SIXT Gast').trim();
  const firstName = recipientDisplayName.split(/\s+/)[0];
  const allDriverNames = [payload.driverName, ...(payload.additionalDrivers ?? [])]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(', ');
  const pickupDateText = formatDateDe(payload.pickupDate);
  const returnDateText = formatDateDe(payload.returnDate);
  const daysLabel = `${payload.days} ${payload.days === 1 ? 'Tag' : 'Tage'}`;

  const specs = [
    payload.bodyStyle,
    payload.acrissCode ? `ACRISS ${payload.acrissCode}` : null,
    payload.transmission,
    payload.seats ? `${payload.seats} Sitze` : null,
    payload.bags ? `${payload.bags} Koffer` : null,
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
      desc: `Fahrzeugmiete: ${payload.vehicleTitle} (${daysLabel})`,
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
          amount: extra.priceLabel || 'Inklusive',
        });
      }
    }
  }

  if (voucherEur > 0) {
    invoiceRows.push({
      desc: 'SIXT City Road Voucher (Rabattgutschein)',
      amount: formatEur(-voucherEur, currency),
      discount: true,
    });
  }

  const safeVehicleImg =
    payload.vehicleImageUrl && /^https?:\/\//i.test(payload.vehicleImageUrl)
      ? payload.vehicleImageUrl
      : null;

  const subject = `SIXT Buchungsbestätigung & Rechnung #${payload.reservationCode} — ${payload.vehicleTitle}`;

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
      mileageTitle: payload.mileageTitle || 'Unbegrenzte Kilometer',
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
    'SIXT RENT A CAR — BUCHUNGSBESTÄTIGUNG & RECHNUNG',
    '================================================',
    `Hallo ${recipientDisplayName},`,
    '',
    'vielen Dank für Ihre Buchung bei SIXT! Ihre Reservierung ist bestätigt.',
    'Die vollständige Buchungsbestätigung & Rechnung finden Sie als PDF im Anhang.',
    '',
    `Reservierungsnummer: #${payload.reservationCode}`,
    `Rechnungsnummer:     ${invoiceNumber}`,
    `Fahrzeug:            ${payload.vehicleTitle}`,
    `Fahrer:              ${allDriverNames || payload.driverName}`,
    ...(payload.billingCompany ? [`Rechnungsempfänger:  ${payload.billingCompany}${payload.billingName ? ` (${payload.billingName})` : ''}`] : []),
    `Abholstation:        ${payload.pickupLocation}${payload.pickupAddress ? ` (${payload.pickupAddress})` : ''} — ${pickupDateText}, ${payload.pickupTime || '10:00'} Uhr`,
    `Rückgabe:            ${payload.returnLocation || payload.pickupLocation}${(payload.returnAddress || payload.pickupAddress) ? ` (${payload.returnAddress || payload.pickupAddress})` : ''} — ${returnDateText}, ${payload.returnTime || '10:00'} Uhr · ${daysLabel}`,
    `Schutzpaket:         ${payload.protectionName || 'Standard Protection'}`,
    `Kilometerpaket:      ${payload.mileageTitle || 'Unbegrenzte Kilometer'}`,
    '',
    'Rechnungsübersicht:',
    ...invoiceRows.map((r) => `  - ${r.desc}: ${r.amount}`),
    `  Netto:  ${formatEur(net, currency)}`,
    `  19% USt: ${formatEur(vat, currency)}`,
    `  GESAMT: ${displayTotal} (${payload.paymentPlan || 'Pay on pickup'})`,
    '',
    'Bitte bringen Sie zur Abholung Ihren Führerschein im Original sowie Ausweis/Reisepass mit.',
    'Sixt GmbH & Co. Autovermietung KG · Zugspitzstraße 1 · 82049 Pullach',
  ];

  return {
    subject,
    html,
    text: textLines.join('\n'),
    invoiceNumber,
  };
}
