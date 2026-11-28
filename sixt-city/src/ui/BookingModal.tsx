import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Calendar,
  CheckCircle2,
  Gauge,
  Loader2,
  MapPin,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  BOOKING_EXTRAS,
  calculateBookingEstimate,
  submitMockBooking,
} from '../booking/bookingService';
import {
  configureMcpAddOns,
  configureMcpDriver,
  configureMcpMileagePlan,
  confirmMcpBooking,
  formatMcpPrice,
  getMcpBookingSummary,
  sixtMcpStore,
} from '../mcp/sixtMcpService';
import { VehicleConfig } from '../types/game';
import { McpBookingDraft, McpFleetState } from '../types/mcp';
import { KIND_COLORS, shortPrice } from '../upsell/upsellCatalog';
import { upsellStore } from '../upsell/upsellStore';
import { useUpsellVersion } from './UpsellHud';

interface BookingModalProps {
  vehicle: VehicleConfig;
  mcpFleet: McpFleetState;
  onClose: () => void;
}

interface ConfirmedResult {
  reservationCode: string;
  isLiveMcp: boolean;
  vehicleTitle: string;
  pickupLocation: string;
  pickupDate: string;
  returnDate: string;
  days: number;
  driverName: string;
  totalPriceLabel: string;
  paymentPlan: string;
}

export const BookingModal: React.FC<BookingModalProps> = ({ vehicle, mcpFleet, onClose }) => {
  const mcpOffer = mcpFleet.offersByVehicleId[vehicle.id] ?? null;

  const [pickupDate, setPickupDate] = useState(mcpFleet.pickupDate);
  const [returnDate, setReturnDate] = useState(mcpFleet.returnDate);
  const [stationId, setStationId] = useState(mcpFleet.station?.locationId ?? 'BRANCH:11');

  const [draft, setDraft] = useState<McpBookingDraft | null>(() =>
    mcpOffer ? sixtMcpStore.getCachedDraft(mcpOffer.offerMatrixId, mcpOffer.offerId) : null
  );
  const [draftLoading, setDraftLoading] = useState(false);
  const [updatingConfig, setUpdatingConfig] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Driver details required by Sixt MCP ConfigureDriver
  const [firstName, setFirstName] = useState('Max');
  const [lastName, setLastName] = useState('Mustermann');
  const [driverEmail, setDriverEmail] = useState('max.mustermann@example.com');
  const [phoneNumber, setPhoneNumber] = useState('+49 151 12345678');
  const [dateOfBirth, setDateOfBirth] = useState('1995-06-15');

  // Offline fallback extras
  const [fallbackExtraIds, setFallbackExtraIds] = useState<string[]>(['full-protection']);

  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<ConfirmedResult | null>(null);

  // Sync local station selection once MCP stations arrive
  useEffect(() => {
    if (mcpFleet.station?.locationId && !stationId) {
      setStationId(mcpFleet.station.locationId);
    }
  }, [mcpFleet.station?.locationId, stationId]);

  // Load real CreateBooking draft from Sixt Munich MCP when offer changes
  useEffect(() => {
    if (!mcpOffer) {
      setDraft(null);
      return;
    }

    const cached = sixtMcpStore.getCachedDraft(mcpOffer.offerMatrixId, mcpOffer.offerId);
    if (cached) {
      setDraft(cached);
      return;
    }

    let cancelled = false;
    setDraftLoading(true);
    setErrorMsg(null);

    sixtMcpStore
      .getOrCreateDraft(mcpOffer)
      .then((newDraft) => {
        if (!cancelled) {
          setDraft(newDraft);
          setDraftLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDraftLoading(false);
          setErrorMsg(err instanceof Error ? err.message : 'Could not load live SIXT draft');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [mcpOffer?.offerMatrixId, mcpOffer?.offerId]);

  // Upgrades collected on the road are written into the cached draft: pick them up here
  const upsellVersion = useUpsellVersion();
  useEffect(() => {
    if (!mcpOffer || updatingConfig) return;
    const cached = sixtMcpStore.getCachedDraft(mcpOffer.offerMatrixId, mcpOffer.offerId);
    if (cached && cached !== draft) setDraft(cached);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upsellVersion]);
  const roadItems = upsellStore.getItems(vehicle.id);
  const roadVoucher = upsellStore.getVoucherValue(vehicle.id);
  const parsedTotal = draft ? parseFloat(draft.totalPrice) : NaN;

  const handleRefreshSearch = (nextPickup: string, nextReturn: string, nextStationId: string) => {
    setPickupDate(nextPickup);
    setReturnDate(nextReturn);
    setStationId(nextStationId);
    setDraft(null);
    void sixtMcpStore.loadMunichOffers({
      pickupDate: nextPickup,
      returnDate: nextReturn,
      locationId: nextStationId,
    });
  };

  const handleSelectMileage = async (planNumber: string) => {
    if (!draft || updatingConfig) return;
    setUpdatingConfig(true);
    setErrorMsg(null);
    try {
      const updated = await configureMcpMileagePlan(draft.bookingId, planNumber, draft.currency);
      const nextDraft: McpBookingDraft = {
        ...draft,
        totalPrice: updated.totalPrice || draft.totalPrice,
        mileagePlans:
          updated.mileagePlans ??
          draft.mileagePlans.map((m) => ({ ...m, is_selected: m.plan_number === planNumber })),
        packages: updated.packages ?? draft.packages,
        addons: updated.addons ?? draft.addons,
      };
      setDraft(nextDraft);
      sixtMcpStore.updateCachedDraft(nextDraft);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update mileage plan');
    } finally {
      setUpdatingConfig(false);
    }
  };

  const handleSelectProtection = async (packageId: string) => {
    if (!draft || updatingConfig) return;
    setUpdatingConfig(true);
    setErrorMsg(null);
    try {
      const updated = await configureMcpAddOns(draft.bookingId, {
        packages: [packageId],
        currency: draft.currency,
      });
      const nextDraft: McpBookingDraft = {
        ...draft,
        totalPrice: updated.totalPrice || draft.totalPrice,
        mileagePlans: updated.mileagePlans ?? draft.mileagePlans,
        packages:
          updated.packages ??
          draft.packages.map((p) => ({ ...p, is_selected: p.id === packageId })),
        addons: updated.addons ?? draft.addons,
      };
      setDraft(nextDraft);
      sixtMcpStore.updateCachedDraft(nextDraft);
      upsellStore.reconcileWithDraft(vehicle.id, nextDraft);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update protection package');
    } finally {
      setUpdatingConfig(false);
    }
  };

  const handleToggleAddon = async (chargeCode: string, currentlySelected: boolean) => {
    if (!draft || updatingConfig) return;
    setUpdatingConfig(true);
    setErrorMsg(null);
    try {
      const updated = await configureMcpAddOns(draft.bookingId, {
        productOptions: [{ charge_code: chargeCode, quantity: currentlySelected ? 0 : 1 }],
        currency: draft.currency,
      });
      const nextDraft: McpBookingDraft = {
        ...draft,
        totalPrice: updated.totalPrice || draft.totalPrice,
        mileagePlans: updated.mileagePlans ?? draft.mileagePlans,
        packages: updated.packages ?? draft.packages,
        addons:
          updated.addons ??
          draft.addons.map((a) =>
            a.charge_code === chargeCode ? { ...a, is_selected: !currentlySelected } : a
          ),
      };
      setDraft(nextDraft);
      sixtMcpStore.updateCachedDraft(nextDraft);
      upsellStore.reconcileWithDraft(vehicle.id, nextDraft);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update add-on');
    } finally {
      setUpdatingConfig(false);
    }
  };

  const nonProtectionAddons = useMemo(
    () => {
      const list = (draft?.addons ?? []).filter((a) => !a.is_protection);
      const selected = list.filter((a) => a.is_selected);
      return [...selected, ...list.filter((a) => !a.is_selected)].slice(0, Math.max(6, selected.length));
    },
    [draft?.addons]
  );

  const fallbackEstimate = useMemo(
    () => calculateBookingEstimate(vehicle.dailyPrice, pickupDate, returnDate, fallbackExtraIds),
    [vehicle.dailyPrice, pickupDate, returnDate, fallbackExtraIds]
  );

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    try {
      if (mcpOffer && draft) {
        // Real Sixt Stage MCP reservation flow: ConfigureDriver -> GetBookingSummary -> ConfirmBooking
        const driverRes = await configureMcpDriver(
          draft.bookingId,
          {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            email: driverEmail.trim(),
            phoneNumber: phoneNumber.trim(),
            dateOfBirth: dateOfBirth.trim(),
          },
          draft.currency
        );

        if (driverRes.missingDriverFields.length > 0) {
          throw new Error(
            `Please check driver fields: ${driverRes.missingDriverFields.join(', ')}`
          );
        }

        const summary = await getMcpBookingSummary(draft.bookingId, draft.currency);

        // Collect required consent IDs + NO_SMS (never pass both TEXT_MESSAGE_V2 and NO_SMS)
        const consentIds: string[] = [];
        let smsHandled = false;
        for (const term of summary.terms) {
          if (!term.consent_id || term.confirmation === 'none') continue;
          const lowerType = (term.type || '').toLowerCase();
          if (lowerType.includes('text_message')) {
            if (!smsHandled && lowerType.includes('no_text')) {
              consentIds.push(term.consent_id);
              smsHandled = true;
            }
            continue;
          }
          if (term.confirmation === 'required') {
            consentIds.push(term.consent_id);
          }
        }

        const confirmed = await confirmMcpBooking(
          draft.bookingId,
          summary.totalPrice,
          consentIds,
          draft.currency
        );

        setConfirmation({
          reservationCode: confirmed.reservationId,
          isLiveMcp: true,
          vehicleTitle: mcpOffer.title,
          pickupLocation: mcpOffer.pickupLocation,
          pickupDate,
          returnDate,
          days: mcpOffer.rentalDays,
          driverName: `${firstName.trim()} ${lastName.trim()}`,
          totalPriceLabel: confirmed.totalPrice,
          paymentPlan: summary.paymentPlan || 'Pay on pickup',
        });
      } else {
        // Offline fallback
        const res = await submitMockBooking({
          vehicle,
          pickupDate,
          returnDate,
          pickupLocation: mcpFleet.station?.title || 'Munich Airport',
          returnLocation: mcpFleet.station?.title || 'Munich Airport',
          selectedExtraIds: fallbackExtraIds,
          driverName: `${firstName.trim()} ${lastName.trim()}`,
          driverEmail,
        });
        setConfirmation({
          reservationCode: res.confirmationCode,
          isLiveMcp: false,
          vehicleTitle: vehicle.displayName,
          pickupLocation: res.pickupLocation,
          pickupDate: res.pickupDate,
          returnDate: res.returnDate,
          days: res.days,
          driverName: res.driverName,
          totalPriceLabel: `€${res.grandTotal.toFixed(2)}`,
          paymentPlan: 'Simulated offline demo',
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Booking failed');
    } finally {
      setSubmitting(false);
    }
  };

  const stationOptions =
    mcpFleet.stations.length > 0
      ? mcpFleet.stations
      : [{ locationId: 'BRANCH:11', title: 'Munich Airport', type: 'airport' }];

  const selectedProtection = draft?.packages.find((p) => p.is_selected);
  const selectedMileage = draft?.mileagePlans.find((m) => m.is_selected);
  const selectedAddons = (draft?.addons ?? []).filter((a) => a.is_selected);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="booking-modal" onClick={(e) => e.stopPropagation()}>
        <div className="booking-header">
          <div className="booking-brand">
            <span className="sixt-logo-mini">SIXT</span>
            <div>
              <h2>
                {confirmation
                  ? confirmation.isLiveMcp
                    ? 'SIXT Munich Reservation Confirmed'
                    : 'Offline Demo Reservation Confirmed'
                  : mcpOffer
                    ? mcpOffer.title
                    : vehicle.displayName}
              </h2>
              <p>
                {mcpOffer ? mcpOffer.pickupLocation : 'Offline pricing'}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close booking overlay"
          >
            <X size={20} />
          </button>
        </div>

        {confirmation ? (
          <div className="booking-confirmed-body">
            <div className="confirmed-icon-wrap">
              <CheckCircle2 size={54} color="#ff5f00" />
            </div>
            <div className="confirmed-code">
              {confirmation.isLiveMcp ? `RESERVATION #${confirmation.reservationCode}` : confirmation.reservationCode}
            </div>
            <h3>Your {confirmation.vehicleTitle} is booked in Munich!</h3>
            <p className="confirmed-note">
              {confirmation.isLiveMcp
                ? `Created live via SIXT Customer MCP (Stage). Payment plan: ${confirmation.paymentPlan}. Nothing was charged now.`
                : 'MCP server was offline, so a simulated demonstration reservation was generated.'}
            </p>

            <div className="confirmed-summary-grid">
              <div>
                <span className="label">Driver</span>
                <strong>{confirmation.driverName}</strong>
              </div>
              <div>
                <span className="label">Rental Period</span>
                <strong>
                  {confirmation.pickupDate} → {confirmation.returnDate} ({confirmation.days} days)
                </strong>
              </div>
              <div>
                <span className="label">Munich Station</span>
                <strong>{confirmation.pickupLocation}</strong>
              </div>
              <div>
                <span className="label">Total Price</span>
                <strong className="total-highlight">{confirmation.totalPriceLabel}</strong>
              </div>
            </div>

            <button type="button" className="booking-submit-btn" onClick={onClose}>
              Return to SIXT City
            </button>
          </div>
        ) : (
          <form className="booking-form-layout" onSubmit={handleConfirm}>
            {/* Left Column: Live MCP Vehicle Banner, Munich Dates/Station, Mileage, Protection & Extras */}
            <div className="booking-left">
              <div className="vehicle-summary-banner">
                {mcpOffer?.imageUrl ? (
                  <div className="modal-mcp-thumb">
                    <img src={mcpOffer.imageUrl} alt={mcpOffer.title} />
                  </div>
                ) : (
                  <div
                    className="vehicle-color-swatch"
                    style={{ backgroundColor: vehicle.primaryColor }}
                  />
                )}

                <div className="vehicle-summary-info">
                  <div className="mcp-modal-badges">
                    <span className="vehicle-cat-pill">
                      {mcpOffer ? mcpOffer.bodyStyle : vehicle.category}
                    </span>
                    {mcpOffer && <span className="mcp-acriss-pill">{mcpOffer.acrissCode}</span>}
                    {mcpOffer && <span className="mcp-live-pill-inline">● LIVE</span>}
                  </div>
                  <h3>{mcpOffer ? mcpOffer.title : vehicle.displayName}</h3>
                  <p>
                    {mcpOffer
                      ? mcpOffer.subtitle
                      : vehicle.tagline}
                  </p>
                  <div className="vehicle-specs-row">
                    {mcpOffer ? (
                      <>
                        <span>
                          <Users size={11} /> {mcpOffer.passengers} Seats
                        </span>
                        <span>
                          <Briefcase size={11} /> {mcpOffer.bags} Bags
                        </span>
                        <span>{mcpOffer.transmission}</span>
                        {mcpOffer.isElectric && <span>Electric</span>}
                        {mcpOffer.isHybrid && <span>Hybrid</span>}
                      </>
                    ) : (
                      <>
                        <span>{vehicle.specs.horsepower} HP</span>
                        <span>{vehicle.specs.seats} Seats</span>
                        <span>{vehicle.specs.transmission}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="vehicle-rate-tag">
                  <strong>
                    {mcpOffer
                      ? formatMcpPrice(mcpOffer.pricePerDay, mcpOffer.currency)
                      : `€${vehicle.dailyPrice}`}
                  </strong>
                  <span>/ day</span>
                </div>
              </div>

              {errorMsg && (
                <div className="mcp-error-box">
                  <AlertCircle size={15} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="form-section-grid">
                <label className="form-field">
                  <span>
                    <Calendar size={13} /> Pickup
                  </span>
                  <input
                    type="date"
                    value={pickupDate}
                    onChange={(e) => {
                      const next = e.target.value;
                      const nextRet = next > returnDate ? next : returnDate;
                      handleRefreshSearch(next, nextRet, stationId);
                    }}
                    required
                  />
                </label>

                <label className="form-field">
                  <span>
                    <Calendar size={13} /> Return
                  </span>
                  <input
                    type="date"
                    value={returnDate}
                    min={pickupDate}
                    onChange={(e) => handleRefreshSearch(pickupDate, e.target.value, stationId)}
                    required
                  />
                </label>

                <label className="form-field form-field-wide">
                  <span>
                    <MapPin size={13} /> Station
                  </span>
                  <select
                    value={stationId}
                    onChange={(e) => handleRefreshSearch(pickupDate, returnDate, e.target.value)}
                  >
                    {stationOptions.map((st) => (
                      <option key={st.locationId} value={st.locationId}>
                        {st.title}
                        {st.formattedAddress ? ` — ${st.formattedAddress}` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="form-field">
                  <span>First Name</span>
                  <input
                    type="text"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    required
                  />
                </label>

                <label className="form-field">
                  <span>Last Name</span>
                  <input
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    required
                  />
                </label>

                <label className="form-field">
                  <span>Email</span>
                  <input
                    type="email"
                    value={driverEmail}
                    onChange={(e) => setDriverEmail(e.target.value)}
                    required
                  />
                </label>

                <label className="form-field">
                  <span>Phone (+49…)</span>
                  <input
                    type="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="+49 151 12345678"
                    required
                  />
                </label>

                <label className="form-field">
                  <span>Date of Birth</span>
                  <input
                    type="date"
                    value={dateOfBirth}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    required
                  />
                </label>
              </div>

              {/* LIVE MCP MILEAGE, PROTECTION & ADD-ONS */}
              {mcpOffer ? (
                draftLoading ? (
                  <div className="mcp-loading-box">
                    <Loader2 size={16} className="spin-icon" />
                    <span>Loading options…</span>
                  </div>
                ) : draft ? (
                  <>
                    {draft.mileagePlans.length > 0 && (
                      <div className="extras-section">
                        <div className="extras-heading">
                          <Gauge size={15} color="#ff5f00" /> Mileage
                        </div>
                        <div className="extras-grid">
                          {draft.mileagePlans.map((plan) => (
                            <button
                              key={plan.plan_number}
                              type="button"
                              disabled={updatingConfig}
                              className={`extra-card ${plan.is_selected ? 'selected' : ''}`}
                              onClick={() => void handleSelectMileage(plan.plan_number)}
                            >
                              <div className="extra-card-top">
                                <strong>{plan.title}</strong>
                                <span className="extra-price">
                                  {plan.price_label || 'Included'}
                                </span>
                              </div>
                              {plan.description && (
                                <span className="extra-desc">{plan.description}</span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {draft.packages.length > 0 && (
                      <div className="extras-section" style={{ marginTop: 14 }}>
                        <div className="extras-heading">
                          <ShieldCheck size={15} color="#ff5f00" /> Protection
                        </div>
                        <div className="extras-grid">
                          {draft.packages.map((pkg) => (
                            <button
                              key={pkg.id}
                              type="button"
                              disabled={updatingConfig}
                              className={`extra-card ${pkg.is_selected ? 'selected' : ''}`}
                              onClick={() => void handleSelectProtection(pkg.id)}
                            >
                              <div className="extra-card-top">
                                <strong>{pkg.name}</strong>
                                <span className="extra-price">{pkg.price_label}</span>
                              </div>
                              <span className="extra-desc">
                                {pkg.deductible_text || pkg.features?.[0] || 'SIXT protection'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {nonProtectionAddons.length > 0 && (
                      <div className="extras-section" style={{ marginTop: 14 }}>
                        <div className="extras-heading">
                          <Sparkles size={15} color="#ff5f00" /> Extras
                        </div>
                        <div className="extras-grid">
                          {nonProtectionAddons.map((addon) => (
                            <button
                              key={addon.charge_code}
                              type="button"
                              disabled={updatingConfig}
                              className={`extra-card ${addon.is_selected ? 'selected' : ''}`}
                              onClick={() =>
                                void handleToggleAddon(addon.charge_code, addon.is_selected)
                              }
                            >
                              <div className="extra-card-top">
                                <strong>{addon.name || addon.title || addon.charge_code}</strong>
                                <span className="extra-price">{addon.price_label}</span>
                              </div>
                              {addon.description && (
                                <span className="extra-desc">{addon.description}</span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : null
              ) : (
                <div className="extras-section">
                  <div className="extras-heading">
                    <ShieldCheck size={15} color="#ff5f00" /> Extras
                  </div>
                  <div className="extras-grid">
                    {BOOKING_EXTRAS.map((extra) => {
                      const checked = fallbackExtraIds.includes(extra.id);
                      return (
                        <button
                          key={extra.id}
                          type="button"
                          className={`extra-card ${checked ? 'selected' : ''}`}
                          onClick={() =>
                            setFallbackExtraIds((prev) =>
                              prev.includes(extra.id)
                                ? prev.filter((id) => id !== extra.id)
                                : [...prev, extra.id]
                            )
                          }
                        >
                          <div className="extra-card-top">
                            <strong>{extra.name}</strong>
                            <span className="extra-price">+€{extra.dailyPrice}/day</span>
                          </div>
                          <span className="extra-desc">{extra.description}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Live Price Breakdown & Confirm */}
            <div className="booking-right">
              <div className="price-summary-card">
                <h4>{mcpOffer ? 'Price' : 'Estimated price'}</h4>

                {mcpOffer ? (
                  <>
                    <div className="price-row">
                      <span>
                        {mcpOffer.title} × {mcpOffer.rentalDays}d
                      </span>
                      <span>{formatMcpPrice(mcpOffer.priceTotal, mcpOffer.currency)}</span>
                    </div>

                    {selectedMileage && (
                      <div className="price-row muted">
                        <span>Mileage: {selectedMileage.title}</span>
                        <span>{selectedMileage.price_label || 'Incl.'}</span>
                      </div>
                    )}

                    {selectedProtection && (
                      <div className="price-row muted">
                        <span>{selectedProtection.name}</span>
                        <span>{selectedProtection.price_label}</span>
                      </div>
                    )}

                    {selectedAddons.map((a) => (
                      <div className="price-row muted" key={a.charge_code}>
                        <span>
                          {(a.quantity ?? 1) > 1 ? `${a.quantity}× ` : ''}
                          {a.name || a.title || a.charge_code}
                        </span>
                        <span>{a.price_label}</span>
                      </div>
                    ))}

                    <div className="price-divider" />
                    <div className="price-total-row">
                      <span>Total</span>
                      <strong>
                        {updatingConfig ? (
                          <Loader2 size={20} className="spin-icon" />
                        ) : draft ? (
                          draft.totalPrice
                        ) : (
                          formatMcpPrice(mcpOffer.priceTotal, mcpOffer.currency)
                        )}
                      </strong>
                    </div>

                    {roadVoucher > 0 && (
                      <>
                        <div className="price-row ux-voucher-row">
                          <span>Road voucher</span>
                          <span>−{roadVoucher.toFixed(2)} €</span>
                        </div>
                        {Number.isFinite(parsedTotal) && (
                          <div className="price-row muted">
                            <span>You pay at pickup</span>
                            <span>{Math.max(0, parsedTotal - roadVoucher).toFixed(2)} €</span>
                          </div>
                        )}
                      </>
                    )}

                    {roadItems.length > 0 && (
                      <div className="ux-booking-road">
                        <span className="ux-booking-road-label">Collected on the road</span>
                        <div className="ux-booking-road-list">
                          {roadItems.map(({ entry, def }) => (
                            <span
                              key={entry.tokenId}
                              className="ux-booking-road-item"
                              style={{ ['--ux-c' as string]: KIND_COLORS[def.kind] }}
                            >
                              {def.title}
                              <em>{shortPrice(def)}</em>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="mock-badge live-mcp">
                      {mcpFleet.source === 'snapshot'
                        ? '● MUNICH MCP SNAPSHOT (116 REAL OFFERS) • STAGE'
                        : '● LIVE · PAY ON PICKUP'}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="price-row">
                      <span>
                        {vehicle.displayName} × {fallbackEstimate.days}d
                      </span>
                      <span>€{fallbackEstimate.baseTotal}</span>
                    </div>
                    <div className="price-divider" />
                    <div className="price-total-row">
                      <span>Total</span>
                      <strong>€{fallbackEstimate.grandTotal} EUR</strong>
                    </div>
                    <div className="mock-badge">OFFLINE</div>
                  </>
                )}

                <button
                  type="submit"
                  className="booking-submit-btn"
                  disabled={submitting || updatingConfig || (Boolean(mcpOffer) && draftLoading)}
                >
                  <Sparkles size={16} />
                  <span>
                    {submitting
                      ? 'Confirming…'
                      : mcpOffer
                        ? 'Reserve'
                        : 'Confirm Demo Booking'}
                  </span>
                </button>

                <button type="button" className="booking-cancel-btn" onClick={onClose}>
                  Back to driving
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
