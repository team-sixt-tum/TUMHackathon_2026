import React, { useEffect, useState } from 'react';
import { getSelectedMapId, MAP_LABELS } from '../world/GameMap';
import {
  Baby,
  Briefcase,
  Calendar,
  Check,
  ChevronRight,
  Clock,
  Copy,
  CornerDownLeft,
  Crown,
  Eye,
  EyeOff,
  Fuel,
  Gauge,
  Globe,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  Navigation,
  Package,
  PawPrint,
  RotateCcw,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Star,
  UserCheck,
  Users,
} from 'lucide-react';
import { sendBookingConfirmationEmail } from '../booking/bookingEmailClient';
import { WorldItemIconKey } from '../inventory/collectedItems';
import { BookingSuccessPayload } from '../types/booking';
import { addonImageUrl } from '../upsell/upsellIcons';
import { SixtLogo } from './SixtLogo';

interface BookingSuccessOutroProps {
  payload: BookingSuccessPayload;
  onReplay: () => void;
  onBookAnother: () => void;
}

function renderItemIcon(key: WorldItemIconKey, size = 15): React.ReactNode {
  switch (key) {
    case 'baby':
      return <Baby size={size} />;
    case 'users':
      return <Users size={size} />;
    case 'navigation':
      return <Navigation size={size} />;
    case 'globe':
      return <Globe size={size} />;
    case 'snowflake':
      return <Snowflake size={size} />;
    case 'fuel':
      return <Fuel size={size} />;
    case 'crown':
      return <Crown size={size} />;
    case 'paw':
      return <PawPrint size={size} />;
    default:
      return <Sparkles size={size} />;
  }
}

function formatDateNice(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function formatAmount(amount: number, currency: string): string {
  const sym = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : `${currency} `;
  const sign = amount < 0 ? '−' : '';
  return `${sign}${sym}${Math.abs(amount).toFixed(2)}`;
}

export const BookingSuccessOutro: React.FC<BookingSuccessOutroProps> = ({
  payload,
  onReplay,
  onBookAnother,
}) => {
  // Phase 0: initial flash + GTA "MISSION PASSED" slam over the launching car
  // Phase 1 (2.5s+): Final Booking Overview Dossier glides in cleanly on the right
  const [dossierOpen, setDossierOpen] = useState(false);
  const [cinemaOnly, setCinemaOnly] = useState(false);
  const [bannerSettled, setBannerSettled] = useState(false);
  const [copied, setCopied] = useState(false);
  const [replayEpoch, setReplayEpoch] = useState(0);
  const [emailState, setEmailState] = useState<{
    status: 'sending' | 'sent' | 'skipped' | 'error';
    detail?: string;
  }>({ status: 'sending' });

  useEffect(() => {
    let active = true;
    setEmailState({ status: 'sending' });
    void sendBookingConfirmationEmail(payload).then((res) => {
      if (!active) return;
      if (res.ok) {
        setEmailState({
          status: 'sent',
          detail: res.invoiceNumber ? `PDF ${res.invoiceNumber}` : undefined,
        });
      } else if (res.skipped) {
        setEmailState({ status: 'skipped', detail: res.reason });
      } else {
        setEmailState({ status: 'error', detail: res.error });
      }
    });
    return () => {
      active = false;
    };
  }, [payload]);

  useEffect(() => {
    setDossierOpen(false);
    setBannerSettled(false);
    const tBanner = window.setTimeout(() => setBannerSettled(true), 2150);
    const tDossier = window.setTimeout(() => setDossierOpen(true), 2550);
    return () => {
      window.clearTimeout(tBanner);
      window.clearTimeout(tDossier);
    };
  }, [replayEpoch]);

  const handleCopyCode = () => {
    void navigator.clipboard?.writeText(payload.reservationCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleReplayClick = () => {
    setCinemaOnly(false);
    setReplayEpoch((n) => n + 1);
    onReplay();
  };

  const pickedUpCount = payload.equippedItems.filter((i) => i.pickedUpInWorld).length;
  const coinDiscountEur = payload.roadVoucherEur && payload.roadVoucherEur > 0 ? payload.roadVoucherEur : 0;
  const parsedGrandTotal = parseFloat(payload.totalPriceLabel.replace(/[^0-9.,]/g, '').replace(',', '.'));
  const displayFinalTotal =
    coinDiscountEur > 0 && Number.isFinite(parsedGrandTotal)
      ? `${Math.max(0, parsedGrandTotal - coinDiscountEur).toFixed(2)} EUR`
      : payload.totalPriceLabel;

  return (
    <div className="outro-root" key={replayEpoch}>
      {/* Momentary cinematic white shutter flash on cut-in */}
      <div className="outro-flash" />

      {/* Widescreen GTA cinema bars */}
      <div className="outro-bar outro-bar-top" />
      <div className="outro-bar outro-bar-bottom" />

      {/* Top-left persistent badge once the center slam settles */}
      <div className={`outro-corner-brand ${bannerSettled ? 'visible' : ''}`}>
        <SixtLogo height={26} />
        <div className="outro-corner-meta">
          <span className="outro-corner-eyebrow">MISSION PASSED · KEYS ISSUED</span>
          <strong className="outro-corner-code">#{payload.reservationCode}</strong>
        </div>
      </div>

      {/* Top-right quick cinema controls */}
      <div className={`outro-top-controls ${bannerSettled ? 'visible' : ''}`}>
        <button
          type="button"
          className={`outro-ctrl-btn ${cinemaOnly ? 'active' : ''}`}
          onClick={() => setCinemaOnly((v) => !v)}
          title={cinemaOnly ? 'Show Booking Overview' : 'Hide Overview for Cinema View'}
        >
          {cinemaOnly ? <Eye size={13} /> : <EyeOff size={13} />}
          <span>{cinemaOnly ? 'SHOW OVERVIEW' : 'CINEMA VIEW'}</span>
        </button>
        <button
          type="button"
          className="outro-ctrl-btn"
          onClick={handleReplayClick}
          title="Replay drive-off cutscene"
        >
          <RotateCcw size={13} />
          <span>REPLAY</span>
        </button>
      </div>

      {/* Phase 1: Dramatic GTA "MISSION PASSED" slam over the car launching down Ludwigstraße */}
      <div className={`outro-slam ${bannerSettled ? 'settled' : ''}`}>
        <div className="outro-slam-kicker">
          <span className="outro-live-dot" />
          SIXT RESERVATION · {payload.paymentPlan.toUpperCase()}
        </div>
        <h1 className="outro-slam-title">KEYS LOCKED IN</h1>
        <div className="outro-slam-sub">
          <span>{payload.vehicleTitle}</span>
          <i className="outro-slam-sep" />
          <span className="outro-slam-code">#{payload.reservationCode}</span>
        </div>
      </div>

      {/* Bottom-left live drive-off caption */}
      <div className={`outro-caption ${bannerSettled ? 'visible' : ''}`}>
        <div className="outro-caption-route">
          <MapPin size={12} />
          <span>{MAP_LABELS[getSelectedMapId()].outroRoute}</span>
        </div>
        <p className="outro-caption-line">
          {payload.driverName} is rolling out in the {payload.vehicleTitle}.
        </p>
      </div>

      {/* Phase 2: Final In-Game Booking Overview Dossier (right side — keeps 3D car clearly visible!) */}
      <aside
        className={`outro-dossier ${dossierOpen && !cinemaOnly ? 'open' : ''}`}
        aria-label="Final Booking Overview"
      >
        <div className="outro-dossier-scroll">
          {/* Header stamp */}
          <header className="outro-dossier-head">
            <div className="outro-stamp-row">
              <span className="outro-passed-pill">
                <KeyRound size={11} /> CONFIRMED
              </span>
            </div>
            <div className="outro-code-block">
              <div>
                <span className="outro-micro-label">RESERVATION CODE</span>
                <div className="outro-res-number">#{payload.reservationCode}</div>
              </div>
              <button
                type="button"
                className={`outro-copy-btn ${copied ? 'copied' : ''}`}
                onClick={handleCopyCode}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
                <span>{copied ? 'COPIED' : 'COPY'}</span>
              </button>
            </div>
          </header>

          {/* The Booked Vehicle */}
          <section className="outro-section outro-car-box">
            {payload.vehicleImageUrl && (
              <div className="outro-car-thumb">
                <img src={payload.vehicleImageUrl} alt={payload.vehicleTitle} />
              </div>
            )}
            <div className="outro-car-details">
              <div className="outro-car-tags">
                <span>{payload.bodyStyle}</span>
              </div>
              <h3>{payload.vehicleTitle}</h3>
              <div className="outro-car-specs">
                <span>
                  <Users size={11} /> {payload.seats} SEATS
                </span>
                <span>
                  <Briefcase size={11} /> {payload.bags} BAGS
                </span>
                <span>{payload.transmission}</span>
              </div>
            </div>
          </section>

          {/* Route: both ends of the trip in full — station, address, opening hours, date & time */}
          <section className="outro-section outro-route" aria-label="Pickup and return">
            <div className="outro-route-origin">
              <div className="outro-route-stop">
                <i className="outro-route-node" />
                <div className="outro-route-body">
                  <span className="outro-micro-label">
                    <MapPin size={10} /> PICKUP POINT
                  </span>
                  <strong>{payload.pickupLocation}</strong>
                  {payload.pickupAddress && <span className="outro-route-addr">{payload.pickupAddress}</span>}
                  {payload.pickupHours && (
                    <span className="outro-route-hours">
                      <Clock size={9} /> OPEN {payload.pickupHours}
                    </span>
                  )}
                </div>
                <div className="outro-route-when">
                  <strong>{formatDateNice(payload.pickupDate)}</strong>
                  <span>{payload.pickupTime}</span>
                </div>
              </div>

              <div className="outro-route-leg">
                <span className="outro-route-days">
                  <Calendar size={10} /> {payload.days} {payload.days === 1 ? 'DAY' : 'DAYS'}
                </span>
                <span className={`outro-route-kind ${payload.isOneWay ? 'oneway' : ''}`}>
                  {payload.isOneWay ? 'ONE-WAY' : 'SAME STATION'}
                </span>
              </div>
            </div>

            <div className="outro-route-stop return">
              <i className="outro-route-node" />
              <div className="outro-route-body">
                <span className="outro-micro-label">
                  <CornerDownLeft size={10} /> RETURN
                </span>
                <strong>{payload.returnLocation}</strong>
                {payload.returnAddress && <span className="outro-route-addr">{payload.returnAddress}</span>}
                {payload.returnHours && (
                  <span className="outro-route-hours">
                    <Clock size={9} /> OPEN {payload.returnHours}
                  </span>
                )}
              </div>
              <div className="outro-route-when">
                <strong>{formatDateNice(payload.returnDate)}</strong>
                <span>{payload.returnTime}</span>
              </div>
            </div>
          </section>

          {/* Collected In-World Items & Add-Ons */}
          <section className="outro-section">
            <div className="outro-sec-title">
              <Package size={12} />
              <span>EXTRAS &amp; ADD-ONS</span>
              {pickedUpCount > 0 && (
                <em className="outro-sec-chip">{pickedUpCount} COLLECTED</em>
              )}
            </div>

            {payload.equippedItems.length > 0 ? (
              <div className="outro-gear-list">
                {payload.equippedItems.map((item) => (
                  <div
                    key={item.chargeCode}
                    className={`outro-gear-item ${item.pickedUpInWorld ? 'world-loot' : ''}`}
                  >
                    <div className="outro-gear-icon">
                      {(() => {
                        const src = addonImageUrl(item.chargeCode, item.mcpName || item.gameName);
                        return src ? (
                          <img src={src} alt="" className="outro-gear-img" draggable={false} />
                        ) : (
                          renderItemIcon(item.iconKey, 15)
                        );
                      })()}
                    </div>
                    <div className="outro-gear-info">
                      <div className="outro-gear-name">
                        <b>{item.gameName}</b>
                        {item.quantity > 1 && <span className="outro-qty">×{item.quantity}</span>}
                      </div>
                      <div className="outro-gear-meta">
                        {item.pickedUpInWorld && item.foundAt ? (
                          <span className="outro-origin">PICKED UP · {item.foundAt.toUpperCase()}</span>
                        ) : (
                          <span className="outro-origin">{item.mcpName}</span>
                        )}
                      </div>
                    </div>
                    <div className="outro-gear-price">{item.priceLabel}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="outro-empty-gear">Standard factory trim · No extra gear loaded</div>
            )}
          </section>

          {/* Armor & Mileage */}
          <section className="outro-section outro-dual-strip">
            <div className="outro-mini-card">
              <span className="outro-micro-label">
                <ShieldCheck size={10} /> PROTECTION
              </span>
              <strong>{payload.protectionName}</strong>
              <div className="outro-stars-row">
                {payload.protectionStars > 0 ? (
                  Array.from({ length: 3 }, (_, idx) => (
                    <Star
                      key={idx}
                      size={10}
                      fill={idx < payload.protectionStars ? '#ff5f00' : 'none'}
                      color={idx < payload.protectionStars ? '#ff5f00' : 'rgba(255,255,255,0.22)'}
                    />
                  ))
                ) : (
                  <span className="outro-mini-sub">Standard</span>
                )}
                {payload.protectionDeductible && (
                  <span className="outro-mini-sub">· {payload.protectionDeductible}</span>
                )}
              </div>
            </div>

            <div className="outro-mini-card">
              <span className="outro-micro-label">
                <Gauge size={10} /> MILEAGE
              </span>
              <strong>{payload.mileageTitle}</strong>
              <span className="outro-mini-sub">{payload.mileagePriceLabel || 'Included'}</span>
            </div>
          </section>

          {/* Driver Credentials & Live Email Confirmation Status */}
          <section className="outro-section outro-driver-bar">
            <UserCheck size={14} className="outro-driver-ico" />
            <div className="outro-driver-info">
              <strong>{payload.driverName}</strong>
              <span>
                {payload.driverEmail} · {payload.driverPhone}
              </span>
              {payload.additionalDrivers && payload.additionalDrivers.length > 0 && (
                <span>
                  + {payload.additionalDrivers.map((d) => d.name).join(', ')}
                </span>
              )}
              {payload.billingRecipient &&
                (payload.billingRecipient.email.toLowerCase() !== payload.driverEmail.toLowerCase() ||
                  payload.billingRecipient.name.toLowerCase() !== payload.driverName.toLowerCase() ||
                  Boolean(payload.billingRecipient.company)) && (
                  <span>
                    Invoice →{' '}
                    {payload.billingRecipient.company
                      ? `${payload.billingRecipient.company} (${payload.billingRecipient.name})`
                      : payload.billingRecipient.name}{' '}
                    · {payload.billingRecipient.email}
                  </span>
                )}
              {emailState.status === 'sending' && (
                <div className="outro-email-pill sending">
                  <Loader2 size={11} className="spin-icon" />
                  <span>Sending SIXT confirmation &amp; invoice PDF…</span>
                </div>
              )}
              {emailState.status === 'sent' && (
                <div className="outro-email-pill sent">
                  <Mail size={11} />
                  <span>
                    Confirmation &amp; PDF invoice sent
                    {emailState.detail ? ` (${emailState.detail})` : ''}
                  </span>
                </div>
              )}
              {emailState.status === 'error' && (
                <div className="outro-email-pill error">
                  <Mail size={11} />
                  <span>Confirmation email could not be sent</span>
                </div>
              )}
            </div>
          </section>

          {/* Itemized Contract Price Breakdown */}
          {(payload.priceBreakdown.length > 0 || coinDiscountEur > 0) && (
            <section className="outro-section outro-ledger">
              <div className="outro-sec-title">
                <span>CONTRACT LEDGER</span>
                <em className="outro-pay-tag">{payload.paymentPlan.toUpperCase()}</em>
              </div>

              <div className="outro-ledger-lines">
                {payload.priceBreakdown
                  .filter((sec) => (sec.type || '').toUpperCase() !== 'TOTAL')
                  .map((sec, sIdx) => (
                    <React.Fragment key={`${sec.title}-${sIdx}`}>
                      {sec.lines.map((line, lIdx) => (
                        <div
                          className={`outro-ledger-row ${line.amount < 0 ? 'discount' : ''}`}
                          key={`${sIdx}-${lIdx}`}
                        >
                          <span>{line.description}</span>
                          <b>{formatAmount(line.amount, line.currency)}</b>
                        </div>
                      ))}
                    </React.Fragment>
                  ))}
                {coinDiscountEur > 0 && (
                  <div className="outro-ledger-row discount">
                    <span>Exploration Coin Discount ({coinDiscountEur} × 1 €)</span>
                    <b>{formatAmount(-coinDiscountEur, 'EUR')}</b>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Sticky Footer: Final Total ALWAYS visible above the fold + Book-another CTA */}
        <footer className="outro-dossier-foot">
          <div className="outro-total-bar sticky">
            <div>
              <span className="outro-micro-label">FINAL TOTAL (INCL. TAX)</span>
              <span className="outro-zero-now">
                {payload.paymentPlan} · €0.00 charged today
              </span>
            </div>
            <strong className="outro-grand-total">{displayFinalTotal}</strong>
          </div>

          <button type="button" className="outro-continue-btn" onClick={onBookAnother}>
            <span>BOOK ANOTHER CAR</span>
            <ChevronRight size={17} />
          </button>
        </footer>
      </aside>

      {/* Floating button to book another car when in Cinema View */}
      {cinemaOnly && (
        <div className="outro-cinema-cta">
          <button type="button" className="outro-continue-btn" onClick={onBookAnother}>
            <span>BOOK ANOTHER CAR</span>
            <ChevronRight size={17} />
          </button>
        </div>
      )}
    </div>
  );
};
