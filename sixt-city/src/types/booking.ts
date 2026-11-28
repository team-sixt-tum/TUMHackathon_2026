import { WorldItemIconKey } from '../inventory/collectedItems';
import { VehicleConfig } from './game';
import { McpPriceBreakdownSection, McpTransportSource } from './mcp';

export interface BookedItemSummary {
  chargeCode: string;
  gameName: string;
  mcpName: string;
  badge: string;
  foundAt?: string;
  pickedUpInWorld: boolean;
  quantity: number;
  priceLabel: string;
  iconKey: WorldItemIconKey;
}

export interface BillingRecipient {
  name: string;
  company?: string;
  email: string;
  phone?: string;
  address?: string;
}

export interface BookingSuccessPayload {
  reservationCode: string;
  isLiveMcp: boolean;
  source: McpTransportSource;
  vehicle: VehicleConfig;
  vehicleTitle: string;
  vehicleSubtitle: string;
  vehicleImageUrl: string | null;
  acrissCode?: string;
  bodyStyle: string;
  transmission: string;
  seats: number;
  bags: number;
  pickupLocation: string;
  returnLocation: string;
  pickupDate: string;
  returnDate: string;
  /** HH:MM handover times */
  pickupTime: string;
  returnTime: string;
  pickupAddress?: string;
  returnAddress?: string;
  /** station opening hours, e.g. "06:00–23:00" */
  pickupHours?: string;
  returnHours?: string;
  /** drop-off at a different station than the pickup */
  isOneWay: boolean;
  days: number;
  driverName: string;
  driverEmail: string;
  driverPhone: string;
  additionalDrivers?: Array<{
    name: string;
    email?: string;
    phone?: string;
    dateOfBirth?: string;
  }>;
  billingRecipient?: BillingRecipient;
  mileageTitle: string;
  mileagePriceLabel: string;
  protectionName: string;
  protectionStars: number;
  protectionDeductible?: string;
  protectionPriceLabel: string;
  equippedItems: BookedItemSummary[];
  priceBreakdown: McpPriceBreakdownSection[];
  roadVoucherEur?: number;
  totalPriceLabel: string;
  paymentPlan: string;
}
