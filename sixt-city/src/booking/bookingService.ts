import { BookingConfirmation, BookingExtra, BookingRequest } from '../types/game';

/**
 * Isolated mock booking service.
 * Separated cleanly from the 3D game engine so it can later be swapped
 * for a real SIXT reservation API client without touching game code.
 */

export const SIXT_LOCATIONS = [
  'Munich Airport (MUC)',
  'Munich Central Station (Hauptbahnhof)',
  'Munich City Center — Stachus',
  'Munich East — Berg am Laim',
] as const;

export const BOOKING_EXTRAS: BookingExtra[] = [
  {
    id: 'full-protection',
    name: 'All-Inclusive Protection',
    description: 'Zero deductible coverage for collision, glass & tires.',
    dailyPrice: 29,
  },
  {
    id: 'sunpass-tolls',
    name: 'Miami SunPass Express',
    description: 'Unlimited Florida highway & causeway electronic tolls.',
    dailyPrice: 14,
  },
  {
    id: 'additional-driver',
    name: 'Additional Driver',
    description: 'Share the Ocean Drive cruise with a second licensed driver.',
    dailyPrice: 12,
  },
  {
    id: 'beach-pack',
    name: 'South Beach VIP Kit',
    description: 'Premium cooler, beach towels & portable JBL speaker.',
    dailyPrice: 16,
  },
];

export function getDefaultBookingDates(): { pickupDate: string; returnDate: string } {
  const start = new Date();
  start.setDate(start.getDate() + 1);
  const end = new Date(start);
  end.setDate(end.getDate() + 3);
  return {
    pickupDate: start.toISOString().slice(0, 10),
    returnDate: end.toISOString().slice(0, 10),
  };
}

export function calculateRentalDays(pickupDate: string, returnDate: string): number {
  const start = new Date(pickupDate);
  const end = new Date(returnDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 1;
  const diffMs = end.getTime() - start.getTime();
  const days = Math.round(diffMs / (1000 * 60 * 60 * 24));
  return Math.max(1, Math.min(30, days));
}

export function calculateBookingEstimate(
  dailyPrice: number,
  pickupDate: string,
  returnDate: string,
  selectedExtraIds: string[]
): { days: number; baseTotal: number; extrasTotal: number; grandTotal: number; selectedExtras: BookingExtra[] } {
  const days = calculateRentalDays(pickupDate, returnDate);
  const selectedExtras = BOOKING_EXTRAS.filter((e) => selectedExtraIds.includes(e.id));
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const baseTotal = round2(dailyPrice * days);
  const extrasTotal = round2(selectedExtras.reduce((sum, e) => sum + e.dailyPrice * days, 0));
  return {
    days,
    baseTotal,
    extrasTotal,
    grandTotal: round2(baseTotal + extrasTotal),
    selectedExtras,
  };
}

export async function submitMockBooking(request: BookingRequest): Promise<BookingConfirmation> {
  // Simulate realistic network latency
  await new Promise((resolve) => setTimeout(resolve, 450));

  const effectiveDaily = request.dailyPriceOverride ?? request.vehicle.dailyPrice;
  const estimate = calculateBookingEstimate(
    effectiveDaily,
    request.pickupDate,
    request.returnDate,
    request.selectedExtraIds
  );

  const randomCode = Math.floor(100000 + Math.random() * 900000);
  return {
    confirmationCode: `SIXT-MIA-${randomCode}`,
    vehicle: request.vehicle,
    days: estimate.days,
    baseTotal: estimate.baseTotal,
    extrasTotal: estimate.extrasTotal,
    grandTotal: estimate.grandTotal,
    pickupDate: request.pickupDate,
    returnDate: request.returnDate,
    pickupLocation: request.pickupLocation,
    returnLocation: request.returnLocation,
    extras: estimate.selectedExtras,
    driverName: request.driverName.trim() || 'Guest Driver',
    isMock: true,
  };
}
