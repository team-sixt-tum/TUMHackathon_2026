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
  days: number;
  driverName: string;
  driverEmail: string;
  driverPhone: string;
  mileageTitle: string;
  mileagePriceLabel: string;
  protectionName: string;
  protectionStars: number;
  protectionDeductible?: string;
  protectionPriceLabel: string;
  equippedItems: BookedItemSummary[];
  priceBreakdown: McpPriceBreakdownSection[];
  totalPriceLabel: string;
  paymentPlan: string;
}
