import {
  BookingConfirmationEmailPayload,
  buildInvoiceNumber,
  formatDateDe,
  formatEur,
  parseCurrencyAmount,
} from './bookingInvoicePdf';

function esc(str: string | undefined | null): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderStars(count: number): string {
  const n = Math.max(0, Math.min(3, Math.round(count)));
  if (n === 0) return 'Standard';
  return '★'.repeat(n) + '☆'.repeat(3 - n);
}

/**
 * Renders an official-looking, email-client-safe SIXT HTML confirmation & invoice email
 * plus a clean plain-text fallback for maximum deliverability.
 */
export function buildSixtConfirmationEmail(payload: BookingConfirmationEmailPayload): {
  subject: string;
  html: string;
  text: string;
  invoiceNumber: string;
} {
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

  const firstName = (payload.driverName || 'SIXT Gast').trim().split(/\s+/)[0];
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

  const invoiceRowsHtml = invoiceRows
    .map(
      (r, idx) => `
      <tr style="background:${idx % 2 === 1 ? '#fafafa' : '#ffffff'};">
        <td style="padding:11px 14px;border-bottom:1px solid #eceef2;font-size:13px;color:${r.discount ? '#0f7a38' : '#1b1d22'};line-height:1.4;">
          ${esc(r.desc)}
        </td>
        <td align="right" style="padding:11px 14px;border-bottom:1px solid #eceef2;font-size:13px;font-weight:${r.discount ? '700' : '600'};color:${r.discount ? '#0f7a38' : '#1b1d22'};white-space:nowrap;">
          ${esc(r.amount)}
        </td>
      </tr>`
    )
    .join('');

  const safeVehicleImg =
    payload.vehicleImageUrl && /^https?:\/\//i.test(payload.vehicleImageUrl)
      ? payload.vehicleImageUrl
      : null;

  const subject = `SIXT Buchungsbestätigung & Rechnung #${payload.reservationCode} — ${payload.vehicleTitle}`;

  const html = `<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0" />
  <title>${esc(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f2f3f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111317;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f2f3f6;padding:24px 12px;">
    <tr>
      <td align="center">
        <!-- Main Container -->
        <table role="presentation" width="620" cellpadding="0" cellspacing="0" border="0" style="max-width:620px;width:100%;background-color:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 8px 30px rgba(17,19,23,0.08);">
          <!-- Official SIXT Black Header + Orange Wordmark Logo -->
          <tr>
            <td style="background-color:#111113;padding:24px 28px;border-bottom:4px solid #ff5f00;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" valign="middle">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="background-color:#ff5f00;padding:7px 16px;border-radius:4px;">
                          <span style="font-family:Helvetica,Arial,sans-serif;font-size:24px;font-weight:900;letter-spacing:1.5px;color:#111113;line-height:1;">SIXT</span>
                        </td>
                        <td style="padding-left:12px;">
                          <div style="font-size:10px;font-weight:800;letter-spacing:2px;color:#ff5f00;text-transform:uppercase;">RENT A CAR</div>
                          <div style="font-size:11px;color:#b4b8c2;margin-top:2px;">Munich Premium Mobility</div>
                        </td>
                      </tr>
                    </table>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;background-color:#143822;border:1px solid #22c55e;color:#4ade80;font-size:10px;font-weight:800;letter-spacing:1.2px;padding:6px 11px;border-radius:999px;text-transform:uppercase;">
                      &#10003; BESTÄTIGT
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Hero Intro & Reservation Stamp -->
          <tr>
            <td style="padding:28px 28px 18px 28px;">
              <div style="font-size:11px;font-weight:700;letter-spacing:1.8px;color:#ff5f00;text-transform:uppercase;margin-bottom:8px;">
                BUCHUNGSBESTÄTIGUNG &amp; RECHNUNG
              </div>
              <h1 style="margin:0 0 10px 0;font-size:24px;font-weight:800;line-height:1.25;color:#111317;">
                Hallo ${esc(firstName)}, Ihr Fahrzeug wartet auf Sie!
              </h1>
              <p style="margin:0;font-size:14px;line-height:1.6;color:#4b515d;">
                Vielen Dank für Ihre Buchung bei <strong>SIXT</strong>. Ihre Reservierung ist verbindlich bestätigt.
                Die vollständige <strong>Buchungsbestätigung &amp; Rechnung als PDF</strong> finden Sie direkt im Anhang dieser E-Mail.
              </p>
            </td>
          </tr>

          <!-- Reservation & Invoice Number Highlight Strip -->
          <tr>
            <td style="padding:0 28px 22px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#111113;border-radius:10px;overflow:hidden;">
                <tr>
                  <td style="padding:16px 20px;border-left:4px solid #ff5f00;">
                    <div style="font-size:10px;font-weight:700;letter-spacing:1.6px;color:#9ea4b0;text-transform:uppercase;">RESERVIERUNGSNUMMER</div>
                    <div style="font-size:22px;font-weight:800;letter-spacing:0.6px;color:#ffffff;margin-top:3px;">#${esc(payload.reservationCode)}</div>
                  </td>
                  <td align="right" style="padding:16px 20px;">
                    <div style="font-size:10px;font-weight:700;letter-spacing:1.4px;color:#9ea4b0;text-transform:uppercase;">RECHNUNGSNUMMER</div>
                    <div style="font-size:13px;font-weight:700;color:#ff5f00;margin-top:5px;">${esc(invoiceNumber)}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Booked Vehicle Card -->
          <tr>
            <td style="padding:0 28px 20px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8f9fb;border:1px solid #e7e9ee;border-radius:12px;overflow:hidden;">
                ${
                  safeVehicleImg
                    ? `<tr>
                        <td align="center" style="background:linear-gradient(180deg,#ffffff 0%,#f3f4f7 100%);padding:18px 20px 8px 20px;">
                          <img src="${esc(safeVehicleImg)}" alt="${esc(payload.vehicleTitle)}" width="340" style="display:block;max-width:100%;height:auto;border:0;" />
                        </td>
                      </tr>`
                    : ''
                }
                <tr>
                  <td style="padding:18px 20px;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:1.5px;color:#ff5f00;text-transform:uppercase;">IHR GEBUCHTES FAHRZEUG</div>
                    <div style="font-size:20px;font-weight:800;color:#111317;margin-top:4px;">${esc(payload.vehicleTitle)}</div>
                    ${
                      payload.vehicleSubtitle
                        ? `<div style="font-size:13px;color:#5c6270;margin-top:2px;">${esc(payload.vehicleSubtitle)}</div>`
                        : ''
                    }
                    ${
                      specs.length > 0
                        ? `<div style="margin-top:10px;font-size:12px;font-weight:600;color:#454b57;">${esc(specs.join('  •  '))}</div>`
                        : ''
                    }
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Pickup / Return & Protection Grid -->
          <tr>
            <td style="padding:0 28px 22px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e7e9ee;border-radius:10px;overflow:hidden;">
                <tr>
                  <td width="50%" valign="top" style="padding:16px 18px;border-right:1px solid #e7e9ee;border-bottom:1px solid #e7e9ee;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:1.4px;color:#ff5f00;text-transform:uppercase;">ABHOLUNG</div>
                    <div style="font-size:14px;font-weight:700;color:#111317;margin-top:5px;">${esc(payload.pickupLocation)}</div>
                    <div style="font-size:13px;color:#4b515d;margin-top:3px;">${esc(pickupDateText)} · 10:00 Uhr</div>
                  </td>
                  <td width="50%" valign="top" style="padding:16px 18px;border-bottom:1px solid #e7e9ee;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:1.4px;color:#ff5f00;text-transform:uppercase;">RÜCKGABE (${esc(daysLabel)})</div>
                    <div style="font-size:14px;font-weight:700;color:#111317;margin-top:5px;">${esc(payload.returnLocation || payload.pickupLocation)}</div>
                    <div style="font-size:13px;color:#4b515d;margin-top:3px;">${esc(returnDateText)} · 10:00 Uhr</div>
                  </td>
                </tr>
                <tr>
                  <td width="50%" valign="top" style="padding:14px 18px;border-right:1px solid #e7e9ee;background-color:#fafbfc;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:1.4px;color:#6c7382;text-transform:uppercase;">SCHUTZPAKET</div>
                    <div style="font-size:13px;font-weight:700;color:#111317;margin-top:4px;">${esc(payload.protectionName || 'Standard Protection')}</div>
                    <div style="font-size:12px;color:#ff5f00;margin-top:2px;">${esc(renderStars(payload.protectionStars ?? 0))}${payload.protectionDeductible ? ` <span style="color:#6c7382;">· ${esc(payload.protectionDeductible)}</span>` : ''}</div>
                  </td>
                  <td width="50%" valign="top" style="padding:14px 18px;background-color:#fafbfc;">
                    <div style="font-size:10px;font-weight:800;letter-spacing:1.4px;color:#6c7382;text-transform:uppercase;">KILOMETER &amp; FAHRER</div>
                    <div style="font-size:13px;font-weight:700;color:#111317;margin-top:4px;">${esc(payload.mileageTitle || 'Unbegrenzte Kilometer')}</div>
                    <div style="font-size:12px;color:#5c6270;margin-top:2px;">${esc(payload.driverName)}${payload.driverPhone ? ` · ${esc(payload.driverPhone)}` : ''}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Invoice Breakdown Table -->
          <tr>
            <td style="padding:0 28px 24px 28px;">
              <div style="font-size:11px;font-weight:800;letter-spacing:1.5px;color:#111317;text-transform:uppercase;margin-bottom:10px;">
                RECHNUNGSÜBERSICHT
              </div>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e7e9ee;border-radius:10px;overflow:hidden;">
                <tr style="background-color:#111113;">
                  <th align="left" style="padding:10px 14px;font-size:10px;font-weight:700;letter-spacing:1.3px;color:#ffffff;text-transform:uppercase;">Leistung</th>
                  <th align="right" style="padding:10px 14px;font-size:10px;font-weight:700;letter-spacing:1.3px;color:#ffffff;text-transform:uppercase;">Betrag</th>
                </tr>
                ${invoiceRowsHtml}
                <tr style="background-color:#ffffff;">
                  <td style="padding:9px 14px 4px 14px;font-size:12px;color:#6c7382;">Nettobetrag</td>
                  <td align="right" style="padding:9px 14px 4px 14px;font-size:12px;color:#4b515d;">${esc(formatEur(net, currency))}</td>
                </tr>
                <tr style="background-color:#ffffff;">
                  <td style="padding:4px 14px 10px 14px;font-size:12px;color:#6c7382;border-bottom:1px solid #eceef2;">zzgl. 19 % USt. (MwSt.)</td>
                  <td align="right" style="padding:4px 14px 10px 14px;font-size:12px;color:#4b515d;border-bottom:1px solid #eceef2;">${esc(formatEur(vat, currency))}</td>
                </tr>
                <tr style="background-color:#fff5ee;">
                  <td style="padding:14px 14px;font-size:14px;font-weight:800;color:#111317;">
                    Gesamtbetrag (inkl. 19 % MwSt.)
                    <div style="font-size:11px;font-weight:500;color:#6c7382;margin-top:2px;">${esc(payload.paymentPlan || 'Pay on pickup')} · 0,00 € heute fällig</div>
                  </td>
                  <td align="right" style="padding:14px 14px;font-size:20px;font-weight:900;color:#ff5f00;white-space:nowrap;">
                    ${esc(displayTotal)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Attachment Callout & Pickup Checklist -->
          <tr>
            <td style="padding:0 28px 26px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8f9fb;border-left:4px solid #ff5f00;border-radius:8px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:12px;font-weight:800;color:#111317;margin-bottom:4px;">
                      PDF im Anhang: Buchungsbestätigung &amp; Rechnung (${esc(invoiceNumber)})
                    </div>
                    <div style="font-size:12px;line-height:1.55;color:#525866;">
                      Bitte bringen Sie zur Abholung Ihren gültigen <strong>Führerschein im Original</strong> sowie Ihren <strong>Personalausweis oder Reisepass</strong> mit. Gute Fahrt durch München!
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Official SIXT Footer -->
          <tr>
            <td style="background-color:#111113;padding:20px 28px;color:#9ea4b0;font-size:11px;line-height:1.6;">
              <div style="font-weight:800;color:#ffffff;margin-bottom:4px;">
                <span style="color:#ff5f00;">SIXT</span> Rent a Car · Don't dream it. Drive it.
              </div>
              Sixt GmbH &amp; Co. Autovermietung KG · Zugspitzstraße 1 · 82049 Pullach · Deutschland<br />
              Amtsgericht München HRA 49514 · USt-IdNr.: DE129457593 · Kundenservice: +49 (0) 89 66060060
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines = [
    'SIXT RENT A CAR — BUCHUNGSBESTÄTIGUNG & RECHNUNG',
    '================================================',
    `Hallo ${payload.driverName},`,
    '',
    'vielen Dank für Ihre Buchung bei SIXT! Ihre Reservierung ist bestätigt.',
    'Die vollständige Buchungsbestätigung & Rechnung finden Sie als PDF im Anhang.',
    '',
    `Reservierungsnummer: #${payload.reservationCode}`,
    `Rechnungsnummer:     ${invoiceNumber}`,
    `Fahrzeug:            ${payload.vehicleTitle}`,
    `Abholung:            ${payload.pickupLocation} (${pickupDateText}, 10:00 Uhr)`,
    `Rückgabe:            ${payload.returnLocation || payload.pickupLocation} (${returnDateText}, 10:00 Uhr · ${daysLabel})`,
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
