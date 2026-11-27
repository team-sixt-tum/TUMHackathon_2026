import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  MapPin,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  BOOKING_EXTRAS,
  calculateBookingEstimate,
  getDefaultBookingDates,
  SIXT_LOCATIONS,
  submitMockBooking,
} from '../booking/bookingService';
import { BookingConfirmation, VehicleConfig } from '../types/game';

interface BookingModalProps {
  vehicle: VehicleConfig;
  onClose: () => void;
}

export const BookingModal: React.FC<BookingModalProps> = ({ vehicle, onClose }) => {
  const defaultDates = useMemo(() => getDefaultBookingDates(), []);
  const [pickupDate, setPickupDate] = useState(defaultDates.pickupDate);
  const [returnDate, setReturnDate] = useState(defaultDates.returnDate);
  const [pickupLocation, setPickupLocation] = useState<string>(SIXT_LOCATIONS[0]);
  const [returnLocation, setReturnLocation] = useState<string>(SIXT_LOCATIONS[0]);
  const [selectedExtraIds, setSelectedExtraIds] = useState<string[]>(['full-protection']);
  const [driverName, setDriverName] = useState('Alex Rivera');
  const [driverEmail, setDriverEmail] = useState('alex.rivera@example.com');
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<BookingConfirmation | null>(null);

  const estimate = useMemo(
    () => calculateBookingEstimate(vehicle.dailyPrice, pickupDate, returnDate, selectedExtraIds),
    [vehicle.dailyPrice, pickupDate, returnDate, selectedExtraIds]
  );

  const toggleExtra = (id: string) => {
    setSelectedExtraIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const result = await submitMockBooking({
        vehicle,
        pickupDate,
        returnDate,
        pickupLocation,
        returnLocation,
        selectedExtraIds,
        driverName,
        driverEmail,
      });
      setConfirmation(result);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="booking-modal" onClick={(e) => e.stopPropagation()}>
        <div className="booking-header">
          <div className="booking-brand">
            <span className="sixt-logo-mini">SIXT</span>
            <div>
              <h2>{confirmation ? 'Mock Reservation Confirmed' : 'Book Your Test-Driven Car'}</h2>
              <p>SIXT City Interactive Demo • Mock reservation flow (no real booking or charge)</p>
            </div>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close booking overlay">
            <X size={20} />
          </button>
        </div>

        {confirmation ? (
          <div className="booking-confirmed-body">
            <div className="confirmed-icon-wrap">
              <CheckCircle2 size={54} color="#ff5f00" />
            </div>
            <div className="confirmed-code">{confirmation.confirmationCode}</div>
            <h3>Your {confirmation.vehicle.displayName} is ready in Miami Beach!</h3>
            <p className="confirmed-note">
              This is a clearly simulated hackathon demonstration reservation. No real booking or payment was processed.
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
                <span className="label">Pickup Station</span>
                <strong>{confirmation.pickupLocation}</strong>
              </div>
              <div>
                <span className="label">Return Station</span>
                <strong>{confirmation.returnLocation}</strong>
              </div>
              <div>
                <span className="label">Selected Extras</span>
                <strong>
                  {confirmation.extras.length > 0
                    ? confirmation.extras.map((ex) => ex.name).join(', ')
                    : 'Standard Package'}
                </strong>
              </div>
              <div>
                <span className="label">Estimated Total</span>
                <strong className="total-highlight">${confirmation.grandTotal} USD</strong>
              </div>
            </div>

            <button type="button" className="booking-submit-btn" onClick={onClose}>
              Return to SIXT City
            </button>
          </div>
        ) : (
          <form className="booking-form-layout" onSubmit={handleConfirm}>
            {/* Left Column: Vehicle Summary & Inputs */}
            <div className="booking-left">
              <div className="vehicle-summary-banner">
                <div
                  className="vehicle-color-swatch"
                  style={{ backgroundColor: vehicle.primaryColor }}
                />
                <div className="vehicle-summary-info">
                  <span className="vehicle-cat-pill">{vehicle.category}</span>
                  <h3>{vehicle.displayName}</h3>
                  <p>{vehicle.tagline}</p>
                  <div className="vehicle-specs-row">
                    <span>{vehicle.specs.horsepower} HP</span>
                    <span>0-100: {vehicle.specs.zeroToHundred}</span>
                    <span>{vehicle.specs.seats} Seats</span>
                    <span>{vehicle.specs.transmission}</span>
                  </div>
                </div>
                <div className="vehicle-rate-tag">
                  <strong>${vehicle.dailyPrice}</strong>
                  <span>/ day</span>
                </div>
              </div>

              <div className="form-section-grid">
                <label className="form-field">
                  <span><Calendar size={13} /> Pickup Date</span>
                  <input
                    type="date"
                    value={pickupDate}
                    onChange={(e) => setPickupDate(e.target.value)}
                    required
                  />
                </label>

                <label className="form-field">
                  <span><Calendar size={13} /> Return Date</span>
                  <input
                    type="date"
                    value={returnDate}
                    min={pickupDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    required
                  />
                </label>

                <label className="form-field">
                  <span><MapPin size={13} /> Pickup Location</span>
                  <select
                    value={pickupLocation}
                    onChange={(e) => setPickupLocation(e.target.value)}
                  >
                    {SIXT_LOCATIONS.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="form-field">
                  <span><MapPin size={13} /> Return Location</span>
                  <select
                    value={returnLocation}
                    onChange={(e) => setReturnLocation(e.target.value)}
                  >
                    {SIXT_LOCATIONS.map((loc) => (
                      <option key={loc} value={loc}>
                        {loc}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="form-field">
                  <span>Driver Full Name (Demo)</span>
                  <input
                    type="text"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    required
                  />
                </label>

                <label className="form-field">
                  <span>Email (Demo)</span>
                  <input
                    type="email"
                    value={driverEmail}
                    onChange={(e) => setDriverEmail(e.target.value)}
                    required
                  />
                </label>
              </div>

              <div className="extras-section">
                <div className="extras-heading">
                  <ShieldCheck size={15} color="#ff5f00" /> Optional SIXT Extras
                </div>
                <div className="extras-grid">
                  {BOOKING_EXTRAS.map((extra) => {
                    const checked = selectedExtraIds.includes(extra.id);
                    return (
                      <button
                        key={extra.id}
                        type="button"
                        className={`extra-card ${checked ? 'selected' : ''}`}
                        onClick={() => toggleExtra(extra.id)}
                      >
                        <div className="extra-card-top">
                          <strong>{extra.name}</strong>
                          <span className="extra-price">+${extra.dailyPrice}/day</span>
                        </div>
                        <span className="extra-desc">{extra.description}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Column: Live Price Breakdown & Confirm */}
            <div className="booking-right">
              <div className="price-summary-card">
                <h4>Estimated Price</h4>
                <div className="price-row">
                  <span>
                    {vehicle.displayName} × {estimate.days} {estimate.days === 1 ? 'day' : 'days'}
                  </span>
                  <span>${estimate.baseTotal}</span>
                </div>

                {estimate.selectedExtras.map((extra) => (
                  <div className="price-row muted" key={extra.id}>
                    <span>
                      {extra.name} ({estimate.days}d)
                    </span>
                    <span>+${extra.dailyPrice * estimate.days}</span>
                  </div>
                ))}

                <div className="price-divider" />
                <div className="price-total-row">
                  <span>Estimated Total</span>
                  <strong>${estimate.grandTotal} USD</strong>
                </div>

                <div className="mock-badge">
                  MOCK DATA • READY FOR SIXT API INTEGRATION
                </div>

                <button type="submit" className="booking-submit-btn" disabled={submitting}>
                  <Sparkles size={16} />
                  <span>{submitting ? 'Confirming Mock Booking...' : 'Confirm Mock Booking'}</span>
                </button>

                <button type="button" className="booking-cancel-btn" onClick={onClose}>
                  Continue Test Driving
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
