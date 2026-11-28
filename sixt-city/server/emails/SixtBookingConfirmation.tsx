/** @jsxRuntime automatic */
/** @jsxImportSource react */
import type { CSSProperties } from 'react';
import {
  Body,
  Column,
  Container,
  Head,
  Heading,
  Html,
  Img,
  Preview,
  Row,
  Section,
  Text,
} from '@react-email/components';

export interface SixtBookingEmailInvoiceRow {
  desc: string;
  amount: string;
  discount?: boolean;
}

/** Display-ready view model; all formatting happens in bookingEmailTemplate.ts. */
export interface SixtBookingEmailProps {
  firstName: string;
  reservationCode: string;
  invoiceNumber: string;
  vehicleTitle: string;
  vehicleSubtitle?: string;
  vehicleImageUrl?: string | null;
  specs: string[];
  pickupLocation: string;
  returnLocation: string;
  pickupAddress?: string;
  returnAddress?: string;
  pickupHours?: string;
  returnHours?: string;
  pickupDateText: string;
  returnDateText: string;
  pickupTimeText?: string;
  returnTimeText?: string;
  daysLabel: string;
  protectionName: string;
  protectionStarsLabel: string;
  protectionDeductible?: string;
  mileageTitle: string;
  driverName: string;
  driverPhone?: string;
  invoiceRows: SixtBookingEmailInvoiceRow[];
  netLabel: string;
  vatLabel: string;
  totalLabel: string;
  paymentPlan: string;
}

const ORANGE = '#ff5f00';
const BLACK = '#111113';
const INK = '#111317';
const MUTED = '#6c7382';
const BORDER = '#e7e9ee';
const GREEN = '#0f7a38';
const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** React Email's <Text> ships with a 16px margin and 24px line-height; reset both. */
const text = (style: CSSProperties): CSSProperties => ({
  margin: 0,
  fontSize: 13,
  lineHeight: 1.4,
  color: INK,
  ...style,
});

const eyebrow = (color: string = ORANGE): CSSProperties =>
  text({
    fontSize: 10,
    fontWeight: 800,
    letterSpacing: '1.4px',
    textTransform: 'uppercase',
    color,
  });

const gutter: CSSProperties = { padding: '0 28px 22px 28px' };
const card: CSSProperties = {
  border: `1px solid ${BORDER}`,
  borderRadius: 10,
  overflow: 'hidden',
};
const cell: CSSProperties = { padding: '16px 18px', verticalAlign: 'top', width: '50%' };
const amountCell: CSSProperties = { textAlign: 'right', whiteSpace: 'nowrap' };

export function SixtBookingConfirmation(props: SixtBookingEmailProps) {
  const {
    firstName,
    reservationCode,
    invoiceNumber,
    vehicleTitle,
    vehicleSubtitle,
    vehicleImageUrl,
    specs,
    invoiceRows,
  } = props;

  return (
    <Html lang="de">
      <Head />
      <Preview>
        {`Reservierung #${reservationCode} bestätigt: ${vehicleTitle}, Abholung ${props.pickupDateText}`}
      </Preview>
      <Body style={{ margin: 0, padding: '24px 12px', backgroundColor: '#f2f3f6', fontFamily: FONT }}>
        <Container
          style={{
            maxWidth: 620,
            width: '100%',
            backgroundColor: '#ffffff',
            borderRadius: 14,
            overflow: 'hidden',
          }}
        >
          {/* Header */}
          <Section
            style={{
              backgroundColor: BLACK,
              padding: '24px 28px',
              borderBottom: `4px solid ${ORANGE}`,
            }}
          >
            <Row>
              <Column style={{ width: 92, verticalAlign: 'middle' }}>
                <Text
                  style={text({
                    display: 'inline-block',
                    backgroundColor: ORANGE,
                    padding: '7px 16px',
                    borderRadius: 4,
                    fontFamily: 'Helvetica,Arial,sans-serif',
                    fontSize: 24,
                    fontWeight: 900,
                    letterSpacing: '1.5px',
                    lineHeight: 1,
                    color: BLACK,
                  })}
                >
                  SIXT
                </Text>
              </Column>
              <Column style={{ verticalAlign: 'middle', paddingLeft: 12 }}>
                <Text style={{ ...eyebrow(), letterSpacing: '2px' }}>Rent a Car</Text>
                <Text style={text({ fontSize: 11, color: '#b4b8c2', marginTop: 2 })}>
                  Munich Premium Mobility
                </Text>
              </Column>
              <Column style={{ verticalAlign: 'middle', textAlign: 'right' }}>
                <Text
                  style={text({
                    display: 'inline-block',
                    backgroundColor: '#143822',
                    border: '1px solid #22c55e',
                    color: '#4ade80',
                    fontSize: 10,
                    fontWeight: 800,
                    letterSpacing: '1.2px',
                    padding: '6px 11px',
                    borderRadius: 999,
                    textTransform: 'uppercase',
                  })}
                >
                  ✓ Bestätigt
                </Text>
              </Column>
            </Row>
          </Section>

          {/* Intro */}
          <Section style={{ padding: '28px 28px 18px 28px' }}>
            <Text
              style={{ ...eyebrow(), fontSize: 11, fontWeight: 700, letterSpacing: '1.8px', marginBottom: 8 }}
            >
              Buchungsbestätigung &amp; Rechnung
            </Text>
            <Heading
              as="h1"
              style={{ margin: '0 0 10px 0', fontSize: 24, fontWeight: 800, lineHeight: 1.25, color: INK }}
            >
              Hallo {firstName}, Ihr Fahrzeug wartet auf Sie!
            </Heading>
            <Text style={text({ fontSize: 14, lineHeight: 1.6, color: '#4b515d' })}>
              Vielen Dank für Ihre Buchung bei <strong>SIXT</strong>. Ihre Reservierung ist verbindlich
              bestätigt. Die vollständige <strong>Buchungsbestätigung &amp; Rechnung als PDF</strong>{' '}
              finden Sie direkt im Anhang dieser E-Mail.
            </Text>
          </Section>

          {/* Reservation & invoice numbers */}
          <Section style={gutter}>
            <Row style={{ backgroundColor: BLACK, borderRadius: 10, overflow: 'hidden' }}>
              <Column style={{ padding: '16px 20px', borderLeft: `4px solid ${ORANGE}` }}>
                <Text style={{ ...eyebrow('#9ea4b0'), fontWeight: 700, letterSpacing: '1.6px' }}>
                  Reservierungsnummer
                </Text>
                <Text
                  style={text({
                    fontSize: 22,
                    fontWeight: 800,
                    letterSpacing: '0.6px',
                    color: '#ffffff',
                    marginTop: 3,
                  })}
                >
                  #{reservationCode}
                </Text>
              </Column>
              <Column style={{ padding: '16px 20px', textAlign: 'right' }}>
                <Text style={{ ...eyebrow('#9ea4b0'), fontWeight: 700 }}>Rechnungsnummer</Text>
                <Text style={text({ fontWeight: 700, color: ORANGE, marginTop: 5 })}>{invoiceNumber}</Text>
              </Column>
            </Row>
          </Section>

          {/* Vehicle card */}
          <Section style={{ ...gutter, paddingBottom: 20 }}>
            <Section
              style={{ ...card, borderRadius: 12, backgroundColor: '#f8f9fb' }}
            >
              {vehicleImageUrl ? (
                <Row>
                  <Column style={{ backgroundColor: '#ffffff', padding: '18px 20px 8px 20px' }}>
                    <Img
                      src={vehicleImageUrl}
                      alt={vehicleTitle}
                      width={340}
                      style={{ display: 'block', margin: '0 auto', maxWidth: '100%', height: 'auto', border: 0 }}
                    />
                  </Column>
                </Row>
              ) : null}
              <Row>
                <Column style={{ padding: '18px 20px' }}>
                  <Text style={{ ...eyebrow(), letterSpacing: '1.5px' }}>Ihr gebuchtes Fahrzeug</Text>
                  <Text style={text({ fontSize: 20, fontWeight: 800, marginTop: 4 })}>{vehicleTitle}</Text>
                  {vehicleSubtitle ? (
                    <Text style={text({ color: '#5c6270', marginTop: 2 })}>{vehicleSubtitle}</Text>
                  ) : null}
                  {specs.length > 0 ? (
                    <Text style={text({ fontSize: 12, fontWeight: 600, color: '#454b57', marginTop: 10 })}>
                      {specs.join('  •  ')}
                    </Text>
                  ) : null}
                </Column>
              </Row>
            </Section>
          </Section>

          {/* Pickup / return / protection / mileage */}
          <Section style={gutter}>
            <Section style={card}>
              <Row>
                <Column
                  style={{ ...cell, borderRight: `1px solid ${BORDER}`, borderBottom: `1px solid ${BORDER}` }}
                >
                  <Text style={eyebrow()}>Abholstation (Pickup Point)</Text>
                  <Text style={text({ fontSize: 14, fontWeight: 700, marginTop: 5 })}>
                    {props.pickupLocation}
                  </Text>
                  {props.pickupAddress ? (
                    <Text style={text({ fontSize: 12, color: MUTED, marginTop: 2 })}>
                      {props.pickupAddress}
                    </Text>
                  ) : null}
                  <Text style={text({ color: '#4b515d', marginTop: 3 })}>
                    {props.pickupDateText} · {props.pickupTimeText || '10:00'} Uhr
                    {props.pickupHours ? ` · Geöffnet ${props.pickupHours}` : ''}
                  </Text>
                </Column>
                <Column style={{ ...cell, borderBottom: `1px solid ${BORDER}` }}>
                  <Text style={eyebrow()}>Rückgabe ({props.daysLabel})</Text>
                  <Text style={text({ fontSize: 14, fontWeight: 700, marginTop: 5 })}>
                    {props.returnLocation}
                  </Text>
                  {props.returnAddress ? (
                    <Text style={text({ fontSize: 12, color: MUTED, marginTop: 2 })}>
                      {props.returnAddress}
                    </Text>
                  ) : null}
                  <Text style={text({ color: '#4b515d', marginTop: 3 })}>
                    {props.returnDateText} · {props.returnTimeText || '10:00'} Uhr
                    {props.returnHours ? ` · Geöffnet ${props.returnHours}` : ''}
                  </Text>
                </Column>
              </Row>
              <Row>
                <Column
                  style={{
                    ...cell,
                    padding: '14px 18px',
                    borderRight: `1px solid ${BORDER}`,
                    backgroundColor: '#fafbfc',
                  }}
                >
                  <Text style={eyebrow(MUTED)}>Schutzpaket</Text>
                  <Text style={text({ fontWeight: 700, marginTop: 4 })}>{props.protectionName}</Text>
                  <Text style={text({ fontSize: 12, color: ORANGE, marginTop: 2 })}>
                    {props.protectionStarsLabel}
                    {props.protectionDeductible ? (
                      <span style={{ color: MUTED }}> · {props.protectionDeductible}</span>
                    ) : null}
                  </Text>
                </Column>
                <Column style={{ ...cell, padding: '14px 18px', backgroundColor: '#fafbfc' }}>
                  <Text style={eyebrow(MUTED)}>Kilometer &amp; Fahrer</Text>
                  <Text style={text({ fontWeight: 700, marginTop: 4 })}>{props.mileageTitle}</Text>
                  <Text style={text({ fontSize: 12, color: '#5c6270', marginTop: 2 })}>
                    {props.driverName}
                    {props.driverPhone ? ` · ${props.driverPhone}` : ''}
                  </Text>
                </Column>
              </Row>
            </Section>
          </Section>

          {/* Invoice */}
          <Section style={{ ...gutter, paddingBottom: 24 }}>
            <Text
              style={text({
                fontSize: 11,
                fontWeight: 800,
                letterSpacing: '1.5px',
                textTransform: 'uppercase',
                marginBottom: 10,
              })}
            >
              Rechnungsübersicht
            </Text>
            <Section style={card}>
              <Row style={{ backgroundColor: BLACK }}>
                <Column style={{ padding: '10px 14px' }}>
                  <Text style={{ ...eyebrow('#ffffff'), fontWeight: 700, letterSpacing: '1.3px' }}>
                    Leistung
                  </Text>
                </Column>
                <Column style={{ padding: '10px 14px', ...amountCell }}>
                  <Text style={{ ...eyebrow('#ffffff'), fontWeight: 700, letterSpacing: '1.3px' }}>
                    Betrag
                  </Text>
                </Column>
              </Row>
              {invoiceRows.map((row, idx) => {
                const color = row.discount ? GREEN : '#1b1d22';
                const rowCell: CSSProperties = {
                  padding: '11px 14px',
                  borderBottom: '1px solid #eceef2',
                };
                return (
                  <Row key={idx} style={{ backgroundColor: idx % 2 === 1 ? '#fafafa' : '#ffffff' }}>
                    <Column style={rowCell}>
                      <Text style={text({ color })}>{row.desc}</Text>
                    </Column>
                    <Column style={{ ...rowCell, ...amountCell }}>
                      <Text style={text({ color, fontWeight: row.discount ? 700 : 600 })}>
                        {row.amount}
                      </Text>
                    </Column>
                  </Row>
                );
              })}
              <Row>
                <Column style={{ padding: '9px 14px 4px 14px' }}>
                  <Text style={text({ fontSize: 12, color: MUTED })}>Nettobetrag</Text>
                </Column>
                <Column style={{ padding: '9px 14px 4px 14px', ...amountCell }}>
                  <Text style={text({ fontSize: 12, color: '#4b515d' })}>{props.netLabel}</Text>
                </Column>
              </Row>
              <Row>
                <Column style={{ padding: '4px 14px 10px 14px', borderBottom: '1px solid #eceef2' }}>
                  <Text style={text({ fontSize: 12, color: MUTED })}>zzgl. 19 % USt. (MwSt.)</Text>
                </Column>
                <Column
                  style={{ padding: '4px 14px 10px 14px', borderBottom: '1px solid #eceef2', ...amountCell }}
                >
                  <Text style={text({ fontSize: 12, color: '#4b515d' })}>{props.vatLabel}</Text>
                </Column>
              </Row>
              <Row style={{ backgroundColor: '#fff5ee' }}>
                <Column style={{ padding: 14 }}>
                  <Text style={text({ fontSize: 14, fontWeight: 800 })}>
                    Gesamtbetrag (inkl. 19 % MwSt.)
                  </Text>
                  <Text style={text({ fontSize: 11, fontWeight: 500, color: MUTED, marginTop: 2 })}>
                    {props.paymentPlan} · 0,00 € heute fällig
                  </Text>
                </Column>
                <Column style={{ padding: 14, ...amountCell }}>
                  <Text style={text({ fontSize: 20, fontWeight: 900, color: ORANGE })}>
                    {props.totalLabel}
                  </Text>
                </Column>
              </Row>
            </Section>
          </Section>

          {/* Attachment callout & pickup checklist */}
          <Section style={{ ...gutter, paddingBottom: 26 }}>
            <Section
              style={{
                backgroundColor: '#f8f9fb',
                borderLeft: `4px solid ${ORANGE}`,
                borderRadius: 8,
                padding: '14px 16px',
              }}
            >
              <Text style={text({ fontSize: 12, fontWeight: 800, marginBottom: 4 })}>
                PDF im Anhang: Buchungsbestätigung &amp; Rechnung ({invoiceNumber})
              </Text>
              <Text style={text({ fontSize: 12, lineHeight: 1.55, color: '#525866' })}>
                Bitte bringen Sie zur Abholung Ihren gültigen <strong>Führerschein im Original</strong>{' '}
                sowie Ihren <strong>Personalausweis oder Reisepass</strong> mit. Gute Fahrt durch München!
              </Text>
            </Section>
          </Section>

          {/* Footer */}
          <Section style={{ backgroundColor: BLACK, padding: '20px 28px' }}>
            <Text style={text({ fontSize: 11, fontWeight: 800, color: '#ffffff', marginBottom: 4 })}>
              <span style={{ color: ORANGE }}>SIXT</span> Rent a Car · Don't dream it. Drive it.
            </Text>
            <Text style={text({ fontSize: 11, lineHeight: 1.6, color: '#9ea4b0' })}>
              Sixt GmbH &amp; Co. Autovermietung KG · Zugspitzstraße 1 · 82049 Pullach · Deutschland
              <br />
              Amtsgericht München HRA 49514 · USt-IdNr.: DE129457593 · Kundenservice: +49 (0) 89 66060060
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}

/** Sample data for the React Email preview server (`npx react-email dev --dir server/emails`). */
SixtBookingConfirmation.PreviewProps = {
  firstName: 'Erika',
  reservationCode: '9876543210',
  invoiceNumber: 'RE-2026-9876543210',
  vehicleTitle: 'BMW 3er Touring',
  vehicleSubtitle: 'oder ähnlich',
  vehicleImageUrl: null,
  specs: ['Kombi', 'ACRISS CWAR', 'Automatik', '5 Sitze', '3 Koffer'],
  pickupLocation: 'München Hauptbahnhof',
  returnLocation: 'München Flughafen',
  pickupDateText: '01.12.2026',
  returnDateText: '04.12.2026',
  daysLabel: '3 Tage',
  protectionName: 'Smart Protection',
  protectionStarsLabel: '★★☆',
  protectionDeductible: 'SB 950 €',
  mileageTitle: 'Unbegrenzte Kilometer',
  driverName: 'Erika Mustermann',
  driverPhone: '+49 89 000000',
  invoiceRows: [
    { desc: 'Fahrzeugmiete (3 Tage)', amount: '267,00 €' },
    { desc: 'Smart Protection', amount: '54,00 €' },
    { desc: 'SIXT City Road Voucher (Rabattgutschein)', amount: '-20,00 €', discount: true },
  ],
  netLabel: '252,94 €',
  vatLabel: '48,06 €',
  totalLabel: '301,00 €',
  paymentPlan: 'Pay on pickup',
} satisfies SixtBookingEmailProps;

export default SixtBookingConfirmation;
