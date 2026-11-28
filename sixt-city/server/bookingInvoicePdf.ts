import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';

export interface BookingEmailLineItem {
  description: string;
  amount: number;
  currency?: string;
}

export interface BookingEmailExtraItem {
  chargeCode?: string;
  name: string;
  quantity?: number;
  priceLabel?: string;
}

export interface BookingConfirmationEmailPayload {
  reservationCode: string;
  invoiceNumber?: string;
  vehicleTitle: string;
  vehicleSubtitle?: string;
  vehicleImageUrl?: string | null;
  acrissCode?: string;
  bodyStyle?: string;
  transmission?: string;
  seats?: number;
  bags?: number;
  pickupLocation: string;
  returnLocation: string;
  pickupAddress?: string;
  returnAddress?: string;
  pickupHours?: string;
  returnHours?: string;
  pickupDate: string;
  returnDate: string;
  pickupTime?: string;
  returnTime?: string;
  days: number;
  driverName: string;
  driverEmail: string;
  driverPhone?: string;
  additionalDrivers?: string[];
  billingName?: string;
  billingCompany?: string;
  billingEmail?: string;
  billingPhone?: string;
  billingAddress?: string;
  mileageTitle?: string;
  mileagePriceLabel?: string;
  protectionName?: string;
  protectionStars?: number;
  protectionDeductible?: string;
  protectionPriceLabel?: string;
  equippedItems?: BookingEmailExtraItem[];
  lineItems?: BookingEmailLineItem[];
  roadVoucherEur?: number;
  totalPriceLabel: string;
  totalAmountEur?: number;
  currency?: string;
  paymentPlan?: string;
  isLiveMcp?: boolean;
}

/**
 * Sanitizes text to WinAnsi-safe characters supported by PDF StandardFonts
 * (retains German umlauts äöüÄÖÜß and € while replacing exotic arrows/symbols).
 */
function pdfSafe(input: string | undefined | null): string {
  if (!input) return '';
  return String(input)
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/−|–|—/g, '-')
    .replace(/×/g, 'x')
    .replace(/·|•/g, '|')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/★/g, '*')
    .replace(/✓|✔/g, '[OK]')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF\u20AC]/g, '')
    .trim();
}

export function buildInvoiceNumber(reservationCode: string): string {
  const year = new Date().getFullYear();
  const digits = reservationCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(-8) || '000001';
  return `SIXT-${year}-${digits}`;
}

export function parseCurrencyAmount(label: string | undefined | null): number | null {
  if (!label) return null;
  const cleaned = label.replace(/\s/g, '').replace(',', '.');
  const match = cleaned.match(/-?\d+(?:\.\d{1,2})?/);
  if (!match) return null;
  const val = Number(match[0]);
  return Number.isFinite(val) ? val : null;
}

export function formatEur(amount: number, currency = 'EUR'): string {
  const abs = Math.abs(amount).toFixed(2).replace('.', ',');
  const sign = amount < 0 ? '-' : '';
  if (currency === 'EUR' || currency === '€') return `${sign}${abs} €`;
  return `${sign}${abs} ${currency}`;
}

export function formatDateDe(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('de-DE', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = pdfSafe(text);
  if (!safe) return [''];
  const words = safe.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generates an executive, official SIXT-branded A4 PDF containing both the
 * Booking Confirmation (Buchungsbestätigung) and VAT Invoice (Rechnung).
 */
export async function generateSixtBookingPdf(
  payload: BookingConfirmationEmailPayload
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const invoiceNo = payload.invoiceNumber || buildInvoiceNumber(payload.reservationCode);
  const currency = payload.currency || 'EUR';

  doc.setTitle(`SIXT Buchungsbestätigung & Rechnung #${payload.reservationCode}`);
  doc.setAuthor('Sixt GmbH & Co. Autovermietung KG');
  doc.setSubject(`Reservation #${payload.reservationCode} — ${payload.vehicleTitle}`);
  doc.setCreator('SIXT City Munich');

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  // A4 Portrait (595.28 x 841.89 pt)
  const page: PDFPage = doc.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();
  const margin = 42;
  const contentW = width - margin * 2;

  // Official SIXT Color Palette
  const sixtOrange = rgb(1, 0.373, 0); // #FF5F00
  const sixtBlack = rgb(0.067, 0.067, 0.075); // #111113
  const darkText = rgb(0.11, 0.12, 0.14);
  const mutedText = rgb(0.42, 0.44, 0.48);
  const borderGray = rgb(0.87, 0.88, 0.9);
  const softCard = rgb(0.965, 0.968, 0.974);
  const softOrangeBg = rgb(1, 0.955, 0.925);
  const greenBadgeBg = rgb(0.9, 0.97, 0.925);
  const greenBadgeText = rgb(0.06, 0.45, 0.22);
  const white = rgb(1, 1, 1);

  const drawTextRight = (text: string, rightX: number, y: number, font: PDFFont, size: number, color = darkText) => {
    const safe = pdfSafe(text);
    const w = font.widthOfTextAtSize(safe, size);
    page.drawText(safe, { x: rightX - w, y, size, font, color });
  };

  // ==================== 1. TOP SIXT BRAND HEADER ====================
  const headerH = 92;
  page.drawRectangle({ x: 0, y: height - headerH, width, height: headerH, color: sixtBlack });
  // Signature orange bottom accent bar
  page.drawRectangle({ x: 0, y: height - headerH - 4, width, height: 4, color: sixtOrange });

  // Official SIXT 2023 vector logo (white wordmark + SIXT orange wave swoosh)
  const logoX = margin;
  const logoTopY = height - 24;
  const logoScale = 0.095; // ~95 pt wide x 39 pt tall
  const SIXT_WORDMARK_PATH =
    'M1000,64.3486862v84.5219345h-95.2709351v252.7862091h-99.5255127V148.8706207h-74.5170898l-65.0908813,92.5158997l127.5218506,160.2667694H669.3632202l-69.3630371-94.046936l-72.9190063,94.046936l-213.0421143,0.00354V190.5054321h97.5005188v203.3267822l125.5004578-152.445694l-51.6677246-63.997345c7.6235046-2.5435333,16.0619202-5.8243561,23.2832642-8.8723755c23.7313232-10.0188751,44.5698853-25.2941437,63.2211914-40.5835037l28.1234131,40.1813431l75.8929443-103.7659531H1000z M134.3661499,410c97.6028442-0.440979,161.247345-30.2647705,161.247345-110.5075073c0-143.5592499-199.9646301-82.3382568-199.9646301-138.7579498c0-19.3815918,21.1101761-27.1850281,52.5779114-27.1850281c38.5479431,0,88.2718964,12.9645538,126.8304138,25.4528809v-81.449234C243.035614,68.3632965,197.4109497,57.910511,147.9374847,57.910511c-111.4317169,0-147.8100891,52.4192009-147.937088,109.1599121c-0.3210258,144.0284271,196.6414948,82.6945648,196.6414948,138.6450653c0,18.8383179-20.8843994,27.3014221-62.6779022,27.3331909c-41.137352,0-85.1145477-9.9836121-130.2947083-24.8884583v81.4316101C28.4518681,399.6565552,67.6136551,410,134.3661499,410';
  const SIXT_SWOOSH_PATH =
    'M392.2088318,78.2566071c-22.76474,2.9633179-53.3857727,2.9492111-78.1648254,2.7375565v81.8302383h46.2702332c63.235321,0,216.3617249-13.6207428,262.1486511-162.8244019h-97.69104C495.9676514,56.7865753,446.7869873,71.2751541,392.2088318,78.2566071';
  page.drawSvgPath(SIXT_WORDMARK_PATH, { x: logoX, y: logoTopY, scale: logoScale, color: white });
  page.drawSvgPath(SIXT_SWOOSH_PATH, { x: logoX, y: logoTopY, scale: logoScale, color: sixtOrange });
  const logoW = 96;

  // Tagline beside logo
  page.drawText('RENT A CAR', {
    x: logoX + logoW + 14,
    y: height - 42,
    size: 10,
    font: fontBold,
    color: sixtOrange,
  });
  page.drawText('MUNICH PREMIUM MOBILITY', {
    x: logoX + logoW + 14,
    y: height - 56,
    size: 8.5,
    font: fontRegular,
    color: rgb(0.75, 0.77, 0.8),
  });

  // Right-side document title
  drawTextRight('BUCHUNGSBESTÄTIGUNG & RECHNUNG', width - margin, height - 41, fontBold, 11.5, white);
  drawTextRight('BOOKING CONFIRMATION & INVOICE', width - margin, height - 55, fontRegular, 8.5, rgb(0.68, 0.7, 0.74));
  drawTextRight(`Reservierung #${payload.reservationCode}`, width - margin, height - 71, fontBold, 9.5, sixtOrange);

  let y = height - headerH - 26;

  // ==================== 2. SENDER / CUSTOMER & INVOICE META ====================
  // Sender micro-line
  page.drawText(
    pdfSafe('Sixt GmbH & Co. Autovermietung KG  |  Zugspitzstraße 1  |  82049 Pullach  |  Deutschland'),
    { x: margin, y, size: 7.5, font: fontRegular, color: mutedText }
  );
  y -= 16;

  const metaTopY = y;
  // Left column: Invoice recipient / Customer details
  const recipientName = (payload.billingName || payload.driverName || 'SIXT Customer').trim();
  const recipientCompany = (payload.billingCompany || '').trim();
  const recipientEmail = (payload.billingEmail || payload.driverEmail || '').trim();
  const recipientPhone = (payload.billingPhone || payload.driverPhone || '').trim();
  const recipientAddress = (payload.billingAddress || '').trim();
  const separateRecipient =
    Boolean(recipientCompany) ||
    recipientName.toLowerCase() !== (payload.driverName || '').trim().toLowerCase() ||
    recipientEmail.toLowerCase() !== (payload.driverEmail || '').trim().toLowerCase();

  page.drawText('RECHNUNGSEMPFÄNGER / MIETER', {
    x: margin,
    y,
    size: 7.5,
    font: fontBold,
    color: mutedText,
  });
  y -= 14;
  if (recipientCompany) {
    page.drawText(pdfSafe(recipientCompany), {
      x: margin,
      y,
      size: 11,
      font: fontBold,
      color: darkText,
    });
    y -= 13;
  }
  if (recipientName && recipientName !== recipientCompany) {
    page.drawText(pdfSafe(recipientName), {
      x: margin,
      y,
      size: recipientCompany ? 10 : 12,
      font: recipientCompany ? fontRegular : fontBold,
      color: darkText,
    });
    y -= 13;
  }
  if (recipientAddress) {
    page.drawText(pdfSafe(recipientAddress), {
      x: margin,
      y,
      size: 9,
      font: fontRegular,
      color: darkText,
    });
    y -= 12;
  }
  page.drawText(pdfSafe(recipientEmail), {
    x: margin,
    y,
    size: 9,
    font: fontRegular,
    color: darkText,
  });
  if (recipientPhone) {
    y -= 12;
    page.drawText(pdfSafe(recipientPhone), {
      x: margin,
      y,
      size: 9,
      font: fontRegular,
      color: mutedText,
    });
  }
  if (separateRecipient || (payload.additionalDrivers && payload.additionalDrivers.length > 0)) {
    const allDrivers = [payload.driverName, ...(payload.additionalDrivers ?? [])]
      .map((s) => (s || '').trim())
      .filter(Boolean)
      .join(', ');
    if (allDrivers) {
      y -= 12;
      page.drawText(pdfSafe(`Fahrer: ${allDrivers}`), {
        x: margin,
        y,
        size: 8.5,
        font: fontRegular,
        color: mutedText,
      });
    }
  }

  // Right column: Invoice metadata box
  const metaBoxW = 228;
  const metaBoxX = width - margin - metaBoxW;
  const metaBoxH = 82;
  const metaBoxY = metaTopY - metaBoxH + 10;
  page.drawRectangle({
    x: metaBoxX,
    y: metaBoxY,
    width: metaBoxW,
    height: metaBoxH,
    color: softCard,
    borderColor: borderGray,
    borderWidth: 0.75,
  });

  const todayStr = new Date().toLocaleDateString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const metaRows: Array<[string, string, boolean?]> = [
    ['Reservierungs-Nr.:', `#${payload.reservationCode}`, true],
    ['Rechnungs-Nr.:', invoiceNo, false],
    ['Rechnungsdatum:', todayStr, false],
    ['Zahlungsart:', payload.paymentPlan || 'Pay on pickup', false],
  ];
  let my = metaBoxY + metaBoxH - 16;
  for (const [label, val, accent] of metaRows) {
    page.drawText(pdfSafe(label), { x: metaBoxX + 10, y: my, size: 8, font: fontRegular, color: mutedText });
    drawTextRight(val, metaBoxX + metaBoxW - 10, my, accent ? fontBold : fontRegular, 8.5, accent ? sixtOrange : darkText);
    my -= 14.5;
  }

  // Confirmed Status Pill on bottom of meta area
  const badgeText = 'BESTÄTIGT / CONFIRMED';
  const badgeW = fontBold.widthOfTextAtSize(pdfSafe(badgeText), 7.5) + 14;
  const badgeY = Math.min(metaBoxY + 2, y - 22);
  page.drawRectangle({
    x: margin,
    y: badgeY,
    width: badgeW,
    height: 16,
    color: greenBadgeBg,
  });
  page.drawText(pdfSafe(badgeText), {
    x: margin + 7,
    y: badgeY + 4.5,
    size: 7.5,
    font: fontBold,
    color: greenBadgeText,
  });

  y = Math.min(metaBoxY, badgeY) - 20;

  // ==================== 3. VEHICLE & RENTAL DETAILS CARD ====================
  const hasStopAddress = Boolean(payload.pickupAddress || payload.returnAddress);
  const cardH = hasStopAddress ? 136 : 122;
  const cardY = y - cardH;
  page.drawRectangle({
    x: margin,
    y: cardY,
    width: contentW,
    height: cardH,
    color: softCard,
    borderColor: borderGray,
    borderWidth: 0.75,
  });
  // Left SIXT orange stripe
  page.drawRectangle({ x: margin, y: cardY, width: 4, height: cardH, color: sixtOrange });

  // Vehicle headline
  const cardTop = cardY + cardH - 18;
  page.drawText('GEBUCHTES FAHRZEUG / RESERVED VEHICLE', {
    x: margin + 16,
    y: cardTop,
    size: 7.5,
    font: fontBold,
    color: sixtOrange,
  });

  page.drawText(pdfSafe(payload.vehicleTitle), {
    x: margin + 16,
    y: cardTop - 18,
    size: 15,
    font: fontBold,
    color: darkText,
  });

  const specParts = [
    payload.bodyStyle,
    payload.acrissCode ? `ACRISS ${payload.acrissCode}` : null,
    payload.transmission,
    payload.seats ? `${payload.seats} Sitze` : null,
    payload.bags ? `${payload.bags} Gepäckstücke` : null,
  ].filter(Boolean);
  if (specParts.length > 0) {
    page.drawText(pdfSafe(specParts.join('  |  ')), {
      x: margin + 16,
      y: cardTop - 32,
      size: 8.5,
      font: fontRegular,
      color: mutedText,
    });
  }

  // Horizontal divider inside card
  page.drawLine({
    start: { x: margin + 16, y: cardTop - 44 },
    end: { x: width - margin - 14, y: cardTop - 44 },
    thickness: 0.6,
    color: borderGray,
  });

  // 3-column rental grid: Abholung | Rückgabe | Tarif & Schutz
  const col1X = margin + 16;
  const col2X = margin + 190;
  const col3X = margin + 358;
  const gridTop = cardTop - 58;

  page.drawText('ABHOLUNG / PICKUP POINT', { x: col1X, y: gridTop, size: 7, font: fontBold, color: mutedText });
  const pickupLines = wrapText(payload.pickupLocation, fontBold, 8.8, 162);
  page.drawText(pickupLines[0] || '', { x: col1X, y: gridTop - 13, size: 8.8, font: fontBold, color: darkText });
  let pY = gridTop - 25;
  if (payload.pickupAddress) {
    const addrLines = wrapText(payload.pickupAddress, fontRegular, 7.4, 162);
    page.drawText(addrLines[0] || '', { x: col1X, y: pY, size: 7.4, font: fontRegular, color: mutedText });
    pY -= 11;
  }
  page.drawText(pdfSafe(`${formatDateDe(payload.pickupDate)}, ${payload.pickupTime || '10:00'} Uhr`), {
    x: col1X,
    y: pY,
    size: 8.2,
    font: fontRegular,
    color: darkText,
  });
  page.drawText(
    pdfSafe(
      `Mietdauer: ${payload.days} ${payload.days === 1 ? 'Tag' : 'Tage'}${payload.pickupHours ? ` | ${payload.pickupHours}` : ''}`
    ),
    {
      x: col1X,
      y: pY - 12,
      size: 7.8,
      font: fontRegular,
      color: mutedText,
    }
  );

  page.drawText('RÜCKGABE / RETURN', { x: col2X, y: gridTop, size: 7, font: fontBold, color: mutedText });
  const returnLines = wrapText(payload.returnLocation || payload.pickupLocation, fontBold, 8.8, 158);
  page.drawText(returnLines[0] || '', { x: col2X, y: gridTop - 13, size: 8.8, font: fontBold, color: darkText });
  let rY = gridTop - 25;
  const retAddr = payload.returnAddress || payload.pickupAddress;
  if (retAddr) {
    const retAddrLines = wrapText(retAddr, fontRegular, 7.4, 158);
    page.drawText(retAddrLines[0] || '', { x: col2X, y: rY, size: 7.4, font: fontRegular, color: mutedText });
    rY -= 11;
  }
  page.drawText(pdfSafe(`${formatDateDe(payload.returnDate)}, ${payload.returnTime || '10:00'} Uhr`), {
    x: col2X,
    y: rY,
    size: 8.2,
    font: fontRegular,
    color: darkText,
  });

  page.drawText('SCHUTZ & KILOMETER', { x: col3X, y: gridTop, size: 7, font: fontBold, color: mutedText });
  const protLines = wrapText(payload.protectionName || 'Standard Protection', fontBold, 8.8, 145);
  page.drawText(protLines[0] || '', { x: col3X, y: gridTop - 13, size: 8.8, font: fontBold, color: darkText });
  page.drawText(pdfSafe(payload.mileageTitle || 'Unbegrenzte Kilometer'), {
    x: col3X,
    y: gridTop - 26,
    size: 8.2,
    font: fontRegular,
    color: darkText,
  });
  if (payload.protectionDeductible) {
    const dedLines = wrapText(payload.protectionDeductible, fontRegular, 7.6, 145);
    page.drawText(dedLines[0] || '', { x: col3X, y: gridTop - 38, size: 7.6, font: fontRegular, color: mutedText });
  }

  y = cardY - 24;

  // ==================== 4. ITEMIZED INVOICE TABLE ====================
  page.drawText('RECHNUNGSAUFSTELLUNG / INVOICE BREAKDOWN', {
    x: margin,
    y,
    size: 9,
    font: fontBold,
    color: darkText,
  });
  y -= 10;

  // Table header bar
  const thH = 22;
  const thY = y - thH;
  page.drawRectangle({ x: margin, y: thY, width: contentW, height: thH, color: sixtBlack });
  page.drawText('POS.', { x: margin + 10, y: thY + 7.5, size: 7.8, font: fontBold, color: white });
  page.drawText('LEISTUNG / BESCHREIBUNG', { x: margin + 46, y: thY + 7.5, size: 7.8, font: fontBold, color: white });
  drawTextRight('BETRAG (BRUTTO)', width - margin - 10, thY + 7.5, fontBold, 7.8, white);

  // Build clean invoice rows from MCP priceBreakdown or sensible defaults
  const rows: Array<{ desc: string; amountText: string; isDiscount?: boolean }> = [];
  let sumAmounts = 0;

  if (payload.lineItems && payload.lineItems.length > 0) {
    for (const item of payload.lineItems) {
      sumAmounts += item.amount;
      rows.push({
        desc: item.description,
        amountText: formatEur(item.amount, item.currency || currency),
        isDiscount: item.amount < 0,
      });
    }
  } else {
    const parsedTotal = payload.totalAmountEur ?? parseCurrencyAmount(payload.totalPriceLabel) ?? 0;
    sumAmounts = parsedTotal;
    rows.push({
      desc: `Fahrzeugmiete: ${payload.vehicleTitle} (${payload.days} ${payload.days === 1 ? 'Tag' : 'Tage'})`,
      amountText: formatEur(parsedTotal, currency),
    });
    if (payload.protectionName) {
      rows.push({
        desc: `Schutzpaket: ${payload.protectionName}`,
        amountText: payload.protectionPriceLabel || 'Inklusive',
      });
    }
    if (payload.mileageTitle) {
      rows.push({
        desc: `Kilometerpaket: ${payload.mileageTitle}`,
        amountText: payload.mileagePriceLabel || 'Inklusive',
      });
    }
  }

  // Append selected extras that are not already listed in lineItems
  if (payload.equippedItems && payload.equippedItems.length > 0) {
    const existingLower = rows.map((r) => r.desc.toLowerCase()).join(' ');
    for (const extra of payload.equippedItems) {
      const qtyPrefix = (extra.quantity ?? 1) > 1 ? `${extra.quantity}x ` : '';
      const label = `${qtyPrefix}${extra.name}`;
      if (!existingLower.includes(extra.name.toLowerCase())) {
        rows.push({
          desc: `Extra: ${label}`,
          amountText: extra.priceLabel || 'Inklusive',
        });
      }
    }
  }

  // Optional Road Voucher credit
  const voucherEur = payload.roadVoucherEur && payload.roadVoucherEur > 0 ? payload.roadVoucherEur : 0;
  if (voucherEur > 0) {
    rows.push({
      desc: 'SIXT City Road Voucher (Rabattgutschein)',
      amountText: formatEur(-voucherEur, currency),
      isDiscount: true,
    });
  }

  // Compute exact gross, net, and 19% German MwSt
  const parsedLabelTotal = payload.totalAmountEur ?? parseCurrencyAmount(payload.totalPriceLabel);
  const rawGross =
    parsedLabelTotal !== null && parsedLabelTotal >= 0
      ? Math.max(0, parsedLabelTotal - voucherEur)
      : Math.max(0, sumAmounts - voucherEur);
  const netAmount = rawGross / 1.19;
  const vatAmount = rawGross - netAmount;

  let rowY = thY;
  const maxRows = Math.min(rows.length, 12);
  for (let i = 0; i < maxRows; i++) {
    const r = rows[i];
    const rowH = 22;
    rowY -= rowH;
    if (i % 2 === 1) {
      page.drawRectangle({ x: margin, y: rowY, width: contentW, height: rowH, color: rgb(0.985, 0.986, 0.99) });
    }
    page.drawLine({
      start: { x: margin, y: rowY },
      end: { x: width - margin, y: rowY },
      thickness: 0.45,
      color: borderGray,
    });

    page.drawText(String(i + 1).padStart(2, '0'), {
      x: margin + 10,
      y: rowY + 7.5,
      size: 8.5,
      font: fontRegular,
      color: mutedText,
    });
    const descLines = wrapText(r.desc, fontRegular, 8.8, contentW - 155);
    page.drawText(descLines[0] || '', {
      x: margin + 46,
      y: rowY + 7.5,
      size: 8.8,
      font: fontRegular,
      color: r.isDiscount ? greenBadgeText : darkText,
    });
    drawTextRight(
      r.amountText,
      width - margin - 10,
      rowY + 7.5,
      r.isDiscount ? fontBold : fontRegular,
      8.8,
      r.isDiscount ? greenBadgeText : darkText
    );
  }

  // ==================== 5. TOTALS & VAT SUMMARY ====================
  const totalsW = 246;
  const totalsX = width - margin - totalsW;
  let ty = rowY - 18;

  page.drawText('Nettobetrag (Net):', { x: totalsX, y: ty, size: 8.8, font: fontRegular, color: mutedText });
  drawTextRight(formatEur(netAmount, currency), width - margin - 10, ty, fontRegular, 8.8, darkText);
  ty -= 16;

  page.drawText('zzgl. 19 % USt. (VAT 19%):', { x: totalsX, y: ty, size: 8.8, font: fontRegular, color: mutedText });
  drawTextRight(formatEur(vatAmount, currency), width - margin - 10, ty, fontRegular, 8.8, darkText);
  ty -= 12;

  // Highlighted Grand Total Box
  const totalBoxH = 30;
  const totalBoxY = ty - totalBoxH;
  page.drawRectangle({
    x: totalsX - 8,
    y: totalBoxY,
    width: totalsW + 8,
    height: totalBoxH,
    color: softOrangeBg,
    borderColor: sixtOrange,
    borderWidth: 1,
  });
  page.drawText('GESAMTBETRAG (INKL. MWST.)', {
    x: totalsX,
    y: totalBoxY + 11,
    size: 8.5,
    font: fontBold,
    color: darkText,
  });
  drawTextRight(
    rawGross > 0 ? formatEur(rawGross, currency) : payload.totalPriceLabel,
    width - margin - 10,
    totalBoxY + 10,
    fontBold,
    12.5,
    sixtOrange
  );

  // Payment status note on the left beside totals
  const payNoteY = rowY - 18;
  page.drawText('ZAHLUNGSHINWEIS / PAYMENT', {
    x: margin,
    y: payNoteY,
    size: 7.5,
    font: fontBold,
    color: mutedText,
  });
  page.drawText(pdfSafe(`${payload.paymentPlan || 'Pay on pickup'} - 0,00 € heute fällig`), {
    x: margin,
    y: payNoteY - 14,
    size: 8.5,
    font: fontBold,
    color: darkText,
  });
  page.drawText(pdfSafe('Die Abrechnung erfolgt bei Fahrzeugübernahme an der SIXT Station.'), {
    x: margin,
    y: payNoteY - 27,
    size: 7.8,
    font: fontRegular,
    color: mutedText,
  });

  // ==================== 6. PICKUP CHECKLIST & OFFICIAL SIXT FOOTER ====================
  const infoY = Math.min(totalBoxY - 28, 152);
  page.drawRectangle({
    x: margin,
    y: infoY - 46,
    width: contentW,
    height: 52,
    color: softCard,
    borderColor: borderGray,
    borderWidth: 0.6,
  });
  page.drawText('WICHTIGE HINWEISE FÜR IHRE ABHOLUNG IN MÜNCHEN', {
    x: margin + 12,
    y: infoY - 8,
    size: 7.8,
    font: fontBold,
    color: sixtOrange,
  });
  page.drawText(
    pdfSafe('1. Bitte bringen Sie Ihren gültigen Führerschein im Original sowie Personalausweis oder Reisepass mit.'),
    { x: margin + 12, y: infoY - 22, size: 7.8, font: fontRegular, color: darkText }
  );
  page.drawText(
    pdfSafe('2. Zeigen Sie Ihre Reservierungsnummer am SIXT Counter vor oder nutzen Sie den digitalen SIXT App Check-in.'),
    { x: margin + 12, y: infoY - 35, size: 7.8, font: fontRegular, color: darkText }
  );

  // Bottom footer divider & SIXT legal details
  const footY = 48;
  page.drawLine({
    start: { x: margin, y: footY + 18 },
    end: { x: width - margin, y: footY + 18 },
    thickness: 0.75,
    color: sixtOrange,
  });
  page.drawText(
    pdfSafe('Sixt GmbH & Co. Autovermietung KG  |  Zugspitzstraße 1, 82049 Pullach  |  Sitz: Pullach, AG München HRA 49514'),
    { x: margin, y: footY + 5, size: 7, font: fontRegular, color: mutedText }
  );
  page.drawText(
    pdfSafe('USt-IdNr.: DE129457593  |  Kundenservice: +49 (0) 89 66060060  |  www.sixt.de  |  SIXT City Munich Experience'),
    { x: margin, y: footY - 6, size: 7, font: fontRegular, color: mutedText }
  );

  return doc.save();
}
