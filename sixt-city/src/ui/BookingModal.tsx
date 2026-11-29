import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Baby,
  Briefcase,
  Calendar,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Crown,
  Fuel,
  Gauge,
  Globe,
  IdCard,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  Minus,
  Navigation,
  Package,
  PawPrint,
  Plus,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import { BookingCameraAngle } from '../booking/BookingShowroomScene';
import { DEMO_DRIVER, demoMode } from '../config/demoMode';
import {
  calculateBookingEstimate,
  submitMockBooking,
} from '../booking/bookingService';
import {
  collectedItemsStore,
  CollectedWorldItem,
  getWorldItemDefinition,
  WorldItemIconKey,
} from '../inventory/collectedItems';
import { setInventoryVehicle } from '../inventory/roadPickupBridge';
import {
  configureMcpAddOns,
  configureMcpDriver,
  configureMcpMileagePlan,
  confirmMcpBooking,
  formatMcpPrice,
  getMcpBookingSummary,
  sixtMcpStore,
} from '../mcp/sixtMcpService';
import { BillingRecipient, BookedItemSummary, BookingSuccessPayload } from '../types/booking';
import { VehicleConfig } from '../types/game';
import { McpBookingDraft, McpFleetState } from '../types/mcp';
import { KIND_COLORS, shortPrice } from '../upsell/upsellCatalog';
import {
  addonImageUrl,
  mileageImageUrl,
  protectionImageUrl,
  upsellIconImageUrl,
} from '../upsell/upsellIcons';
import { upsellStore } from '../upsell/upsellStore';
import { SixtLogo } from './SixtLogo';
import { EuroCoinGlyph, useEuroCoins, useUpsellVersion } from './UpsellHud';

export type BookingStep = 0 | 1 | 2 | 3 | 4;

interface BookingModalProps {
  vehicle: VehicleConfig;
  mcpFleet: McpFleetState;
  initialStep?: BookingStep;
  onCameraAngleChange: (angle: BookingCameraAngle) => void;
  onConfirmed: (payload: BookingSuccessPayload) => void;
  onClose: () => void;
}

const STEP_TABS: Array<{ id: BookingStep; num: string; label: string; angle: BookingCameraAngle }> = [
  { id: 0, num: '01', label: 'EXTRAS', angle: 'hero' },
  { id: 1, num: '02', label: 'PROTECTION', angle: 'profile' },
  { id: 2, num: '03', label: 'MILEAGE', angle: 'wide' },
  { id: 3, num: '04', label: 'DRIVER', angle: 'cabin' },
  { id: 4, num: '05', label: 'CONTRACT', angle: 'wide' },
];

const CAMERA_PILLS: Array<{ id: BookingCameraAngle; label: string }> = [
  { id: 'hero', label: 'HERO' },
  { id: 'profile', label: 'PROFILE' },
  { id: 'cabin', label: 'CABIN' },
  { id: 'wide', label: 'WIDE' },
];

/** Coerce autofilled / hand-typed phone numbers into the "+<country code>…" form Sixt requires. */
function normalizePhoneNumber(raw: string, defaultCountryCode = '49'): string {
  const value = raw.trim();
  if (!value || value.startsWith('+')) return value;
  if (value.startsWith('00')) return `+${value.slice(2).trimStart()}`;
  if (value.startsWith('0')) return `+${defaultCountryCode} ${value.slice(1).trimStart()}`;
  return value;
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

/** "2026-12-10 10:00:00" / ISO → date + HH:MM, falling back to the trip's own date */
function splitDateTime(at: string | undefined, fallbackDate: string): { date: string; time: string } {
  const m = at?.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  return { date: m?.[1] ?? fallbackDate, time: m?.[2] ?? '10:00' };
}

function formatShortDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

interface AdditionalDriverForm {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  dateOfBirth: string;
}

const EMPTY_ADDITIONAL_DRIVER: AdditionalDriverForm = {
  firstName: '',
  lastName: '',
  email: '',
  phoneNumber: '',
  dateOfBirth: '',
};

export const BookingModal: React.FC<BookingModalProps> = ({
  vehicle,
  mcpFleet,
  initialStep = 0,
  onCameraAngleChange,
  onConfirmed,
  onClose,
}) => {
  const defaultBestOffer = mcpFleet.offersByVehicleId[vehicle.id] ?? null;
  const vehicleStationOffers = mcpFleet.stationOffersByVehicleId[vehicle.id] ?? [];

  const [pickupDate, setPickupDate] = useState(mcpFleet.pickupDate);
  const [returnDate, setReturnDate] = useState(mcpFleet.returnDate);
  const [stationId, setStationId] = useState(
    () => defaultBestOffer?.pickupStationId ?? mcpFleet.station?.locationId ?? 'BRANCH:11'
  );

  // Active live MCP offer for this vehicle: defaults to the cheapest pickup point across the city,
  // or switches cleanly if the player selects another city pickup point where this vehicle is available.
  const mcpOffer = useMemo(() => {
    if (vehicleStationOffers.length > 0) {
      const atSelected = vehicleStationOffers.find((o) => o.pickupStationId === stationId);
      if (atSelected) return atSelected;
    }
    return defaultBestOffer;
  }, [vehicleStationOffers, stationId, defaultBestOffer]);

  const estimatedPrice = !mcpOffer ? mcpFleet.estimatedPricesByVehicleId[vehicle.id] ?? null : null;
  const effectiveDailyPrice = estimatedPrice?.pricePerDay ?? vehicle.dailyPrice;
  const effectiveCurrency = estimatedPrice?.currency ?? 'EUR';

  const [step, setStep] = useState<BookingStep>(initialStep);
  const [cameraAngle, setCameraAngle] = useState<BookingCameraAngle>(
    () => STEP_TABS.find((t) => t.id === initialStep)?.angle ?? 'hero'
  );
  const [showMoreCatalog, setShowMoreCatalog] = useState(false);

  const [collectedItems, setCollectedItems] = useState<CollectedWorldItem[]>(() => {
    // the trunk shows what was collected on the road with the car being booked
    setInventoryVehicle(vehicle.id);
    return collectedItemsStore.getItems();
  });

  const [draft, setDraft] = useState<McpBookingDraft | null>(() =>
    mcpOffer ? sixtMcpStore.getCachedDraft(mcpOffer.offerMatrixId, mcpOffer.offerId) : null
  );
  const [draftLoading, setDraftLoading] = useState(false);
  const [syncingLoot, setSyncingLoot] = useState(false);
  const [updatingConfig, setUpdatingConfig] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // StrictMode-safe mounted & active-draft tracking for async MCP calls
  const mountedRef = useRef(true);
  const activeBookingIdRef = useRef<string | null>(null);
  activeBookingIdRef.current = draft?.bookingId ?? null;
  const syncedDraftIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Driver details required by Sixt MCP ConfigureDriver
  // demo mode: pre-filled with the demo driver
  const [firstName, setFirstName] = useState<string>(() => (demoMode.get() ? DEMO_DRIVER.firstName : 'Max'));
  const [lastName, setLastName] = useState<string>(() => (demoMode.get() ? DEMO_DRIVER.lastName : 'Mustermann'));
  const [driverEmail, setDriverEmail] = useState<string>(() =>
    demoMode.get() ? DEMO_DRIVER.email : 'max.mustermann@example.com'
  );
  const [phoneNumber, setPhoneNumber] = useState('+49 151 12345678');
  const [dateOfBirth, setDateOfBirth] = useState('1995-06-15');
  const [additionalDrivers, setAdditionalDrivers] = useState<AdditionalDriverForm[]>([]);

  // Billing & confirmation email recipient (defaults to primary driver, customizable in Contract tab)
  const [useDriverAsBilling, setUseDriverAsBilling] = useState(true);
  const [billingName, setBillingName] = useState('');
  const [billingCompany, setBillingCompany] = useState('');
  const [billingEmail, setBillingEmail] = useState('');
  const [billingPhone, setBillingPhone] = useState('');
  const [billingAddress, setBillingAddress] = useState('');

  const copyPrimaryDriverToBilling = () => {
    setBillingName(`${firstName.trim()} ${lastName.trim()}`.trim());
    setBillingEmail(driverEmail.trim());
    setBillingPhone(phoneNumber.trim());
  };

  const updateAdditionalDriver = (index: number, patch: Partial<AdditionalDriverForm>) => {
    setAdditionalDrivers((prev) => {
      const next = [...prev];
      while (next.length <= index) next.push({ ...EMPTY_ADDITIONAL_DRIVER });
      next[index] = { ...next[index], ...patch };
      return next;
    });
  };

  // Offline fallback extras
  const [fallbackProtection, setFallbackProtection] = useState<'none' | 'smart' | 'full'>('smart');

  const [submitting, setSubmitting] = useState(false);
  const [confirmStage, setConfirmStage] = useState<string | null>(null);

  // Subscribe to collected world items store
  useEffect(() => collectedItemsStore.subscribe(setCollectedItems), []);

  // Sync camera angle with parent engine whenever changed
  useEffect(() => {
    onCameraAngleChange(cameraAngle);
  }, [cameraAngle, onCameraAngleChange]);

  const goToStep = (next: BookingStep) => {
    setStep(next);
    setErrorMsg(null);
    const tab = STEP_TABS.find((t) => t.id === next);
    if (tab) setCameraAngle(tab.angle);
  };

  // Keep selected pickup branch synced with this vehicle's best-price MCP pickup point (or city primary station)
  useEffect(() => {
    if (vehicleStationOffers.length > 0) {
      if (!vehicleStationOffers.some((o) => o.pickupStationId === stationId)) {
        setStationId(vehicleStationOffers[0].pickupStationId);
      }
      return;
    }
    if (defaultBestOffer?.pickupStationId) {
      if (stationId !== defaultBestOffer.pickupStationId) {
        setStationId(defaultBestOffer.pickupStationId);
      }
      return;
    }
    if (
      mcpFleet.station?.locationId &&
      (!stationId || !mcpFleet.stations.some((s) => s.locationId === stationId))
    ) {
      setStationId(mcpFleet.station.locationId);
    }
  }, [vehicleStationOffers, defaultBestOffer?.pickupStationId, mcpFleet.station?.locationId, mcpFleet.stations, stationId]);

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
          setErrorMsg(err instanceof Error ? err.message : 'Could not load booking options');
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
  const euroCoins = useEuroCoins();
  const roadItems = upsellStore.getItems(vehicle.id);
  const roadVoucher = euroCoins.discountEur;
  const parsedDraftTotal = draft ? parseFloat(draft.totalPrice.replace(/[^0-9.,]/g, '').replace(',', '.')) : NaN;
  // Auto-sync the player's assumed picked-up world items to the real SIXT MCP draft once per draft!
  // StrictMode-safe: uses mountedRef + activeBookingIdRef instead of effect-local cancellation so
  // React 18 StrictMode's dev double-mount never leaves syncingLoot stuck true or drops the response.
  useEffect(() => {
    if (!draft) {
      setSyncingLoot(false);
      return;
    }
    const bookingId = draft.bookingId;
    if (syncedDraftIdsRef.current.has(bookingId)) return;

    const equippedLoot = collectedItemsStore.getEquippedItems();
    const productOptions: Array<{ charge_code: string; quantity: number }> = [];

    for (const item of equippedLoot) {
      const mcpAddon = draft.addons.find((a) => a.charge_code === item.chargeCode);
      if (!mcpAddon) continue;
      const desiredQty = Math.min(item.quantity, mcpAddon.max_quantity ?? 3);
      if (!mcpAddon.is_selected || (mcpAddon.quantity ?? 1) !== desiredQty) {
        productOptions.push({ charge_code: item.chargeCode, quantity: desiredQty });
      }
    }

    syncedDraftIdsRef.current.add(bookingId);
    if (productOptions.length === 0) {
      setSyncingLoot(false);
      return;
    }

    setSyncingLoot(true);
    const snapshotDraft = draft;
    configureMcpAddOns(bookingId, {
      productOptions,
      currency: snapshotDraft.currency,
    })
      .then((updated) => {
        if (!mountedRef.current || activeBookingIdRef.current !== bookingId) return;
        const optMap = new Map(productOptions.map((o) => [o.charge_code, o.quantity]));
        const nextDraft: McpBookingDraft = {
          ...snapshotDraft,
          totalPrice: updated.totalPrice || snapshotDraft.totalPrice,
          mileagePlans: updated.mileagePlans ?? snapshotDraft.mileagePlans,
          packages: updated.packages ?? snapshotDraft.packages,
          addons: (updated.addons ?? snapshotDraft.addons).map((a) => {
            const q = optMap.get(a.charge_code);
            return q !== undefined ? { ...a, is_selected: q > 0, quantity: q } : a;
          }),
        };
        setDraft(nextDraft);
        sixtMcpStore.updateCachedDraft(nextDraft);
      })
      .catch((err) => {
        syncedDraftIdsRef.current.delete(bookingId);
        console.warn('[BookingModal] Could not auto-sync trunk items with MCP:', err);
      })
      .finally(() => {
        if (mountedRef.current && activeBookingIdRef.current === bookingId) {
          setSyncingLoot(false);
        }
      });
  }, [draft?.bookingId]);

  const handleChangeDates = (nextPickup: string, nextReturn: string) => {
    setPickupDate(nextPickup);
    setReturnDate(nextReturn);
    setDraft(null);
    // Rescan all pickup points in the chosen city for the updated rental dates so every car keeps its best price
    void sixtMcpStore.loadMunichOffers({
      pickupDate: nextPickup,
      returnDate: nextReturn,
      force: true,
    });
  };

  const handleSelectStation = (nextStationId: string) => {
    setStationId(nextStationId);
    // If we have a live offer at this station, the draft effect reloads cleanly for that branch's offer
    if (vehicleStationOffers.some((o) => o.pickupStationId === nextStationId)) {
      setDraft(null);
    }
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

  const handleSetAddonQuantity = async (chargeCode: string, nextQty: number) => {
    // Update the in-game collected store state immediately if it's a tracked item
    const inLoot = collectedItems.find((i) => i.chargeCode === chargeCode);
    if (inLoot) {
      if (nextQty <= 0) {
        collectedItemsStore.setEquipped(chargeCode, false);
      } else {
        collectedItemsStore.setQuantity(chargeCode, nextQty);
      }
    }

    if (!draft || updatingConfig) return;
    setUpdatingConfig(true);
    setErrorMsg(null);
    try {
      const updated = await configureMcpAddOns(draft.bookingId, {
        productOptions: [{ charge_code: chargeCode, quantity: Math.max(0, nextQty) }],
        currency: draft.currency,
      });
      const nextDraft: McpBookingDraft = {
        ...draft,
        totalPrice: updated.totalPrice || draft.totalPrice,
        mileagePlans: updated.mileagePlans ?? draft.mileagePlans,
        packages: updated.packages ?? draft.packages,
        addons: (updated.addons ?? draft.addons).map((a) =>
          a.charge_code === chargeCode
            ? { ...a, is_selected: nextQty > 0, quantity: Math.max(0, nextQty) }
            : a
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

  // Exactly the options the SIXT MCP offer has (GetAddOns of this draft): selected first,
  // then the rest in MCP order. Items collected on the road are simply pre-selected + tagged.
  const roadCodeSet = useMemo(
    () => new Set(collectedItems.filter((i) => i.pickedUpInWorld).map((i) => i.chargeCode)),
    [collectedItems]
  );
  const sortSelectedFirst = (list: McpBookingDraft['addons']) => [
    ...list.filter((a) => a.is_selected),
    ...list.filter((a) => !a.is_selected),
  ];
  const extraAddons = useMemo(
    () => sortSelectedFirst(draft?.addons ?? []),
    [draft?.addons]
  );
  const selectedAddons = useMemo(
    () => (draft?.addons ?? []).filter((a) => a.is_selected),
    [draft?.addons]
  );

  const renderAddonRow = (addon: McpBookingDraft['addons'][number]) => {
    const name = addon.name || addon.title || addon.charge_code;
    const qty = addon.is_selected ? Math.max(1, addon.quantity ?? 1) : 0;
    const maxQty = Math.max(1, addon.max_quantity ?? 1);
    const busy = updatingConfig || syncingLoot;
    const imgSrc = addonImageUrl(addon.charge_code, name);
    return (
      <div key={addon.charge_code} className={`deal-opt-row ${addon.is_selected ? 'on' : ''}`}>
        {imgSrc && (
          <div className="deal-opt-thumb" aria-hidden="true">
            <img src={imgSrc} alt="" draggable={false} />
          </div>
        )}
        <div className="deal-opt-text">
          <strong>{name}</strong>
          <span>
            {addon.price_label}
            {roadCodeSet.has(addon.charge_code) && addon.is_selected && <em>COLLECTED</em>}
          </span>
        </div>
        {addon.is_selected && maxQty > 1 && (
          <div className="deal-qty-stepper">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSetAddonQuantity(addon.charge_code, qty - 1)}
              aria-label={`Decrease ${name}`}
            >
              <Minus size={11} />
            </button>
            <span>×{qty}</span>
            <button
              type="button"
              disabled={busy || qty >= maxQty}
              onClick={() => void handleSetAddonQuantity(addon.charge_code, qty + 1)}
              aria-label={`Increase ${name}`}
            >
              <Plus size={11} />
            </button>
          </div>
        )}
        <button
          type="button"
          disabled={busy}
          className={`deal-opt-toggle ${addon.is_selected ? 'on' : ''}`}
          aria-pressed={addon.is_selected}
          aria-label={`${addon.is_selected ? 'Remove' : 'Add'} ${name}`}
          onClick={() => void handleSetAddonQuantity(addon.charge_code, addon.is_selected ? 0 : 1)}
        >
          {addon.is_selected ? <Check size={13} /> : <Plus size={13} />}
        </button>
      </div>
    );
  };

  // Unified list of currently equipped items (both world loot & counter extras) for summaries
  const equippedSummaries = useMemo<BookedItemSummary[]>(() => {
    const out: BookedItemSummary[] = [];
    const seen = new Set<string>();

    // First, any equipped collected world items
    for (const loot of collectedItems) {
      if (!loot.equipped) continue;
      const def = getWorldItemDefinition(loot.chargeCode);
      const mcpAddon = draft?.addons.find((a) => a.charge_code === loot.chargeCode);
      // If we have a live draft, only count items actually available & selected on this vehicle's offer
      if (draft && (!mcpAddon || (!mcpAddon.is_selected && !syncingLoot))) continue;
      seen.add(loot.chargeCode);
      out.push({
        chargeCode: loot.chargeCode,
        gameName: def.gameName,
        mcpName: mcpAddon?.name || mcpAddon?.title || def.mcpTitleFallback,
        badge: def.badge,
        foundAt: loot.foundAt,
        pickedUpInWorld: loot.pickedUpInWorld,
        quantity: mcpAddon?.quantity && mcpAddon.quantity > 0 ? mcpAddon.quantity : loot.quantity,
        priceLabel: mcpAddon?.price_label || def.fallbackPriceLabel,
        iconKey: def.iconKey,
      });
    }

    // Second, any extra counter add-ons selected on the MCP draft
    for (const addon of draft?.addons ?? []) {
      if (!addon.is_selected || addon.is_protection || seen.has(addon.charge_code)) continue;
      const def = getWorldItemDefinition(addon.charge_code, addon.name || addon.title);
      seen.add(addon.charge_code);
      out.push({
        chargeCode: addon.charge_code,
        gameName: def.gameName,
        mcpName: addon.name || addon.title || def.mcpTitleFallback,
        badge: def.badge,
        pickedUpInWorld: false,
        quantity: addon.quantity && addon.quantity > 0 ? addon.quantity : 1,
        priceLabel: addon.price_label,
        iconKey: def.iconKey,
      });
    }

    return out;
  }, [collectedItems, draft, syncingLoot]);

  const fallbackEstimate = useMemo(() => {
    const extraIds = fallbackProtection === 'full' ? ['full-protection'] : [];
    return calculateBookingEstimate(effectiveDailyPrice, pickupDate, returnDate, extraIds);
  }, [effectiveDailyPrice, pickupDate, returnDate, fallbackProtection]);

  const selectedProtection = draft?.packages.find((p) => p.is_selected) ?? draft?.packages[0];
  const selectedMileage = draft?.mileagePlans.find((m) => m.is_selected) ?? draft?.mileagePlans[0];

  // Pickup / return stops: always reflect the exact pickup point of the chosen vehicle's offer (or selected city branch)
  const stationById = useMemo(
    () => new Map(mcpFleet.stations.map((s) => [s.locationId, s])),
    [mcpFleet.stations]
  );
  const activePickupStation =
    (mcpOffer?.pickupStationId ? stationById.get(mcpOffer.pickupStationId) : undefined) ??
    (stationId ? stationById.get(stationId) : undefined) ??
    mcpFleet.station;
  const activeReturnStation = mcpFleet.returnStation ?? activePickupStation;

  const stopDetails = {
    pickupAddress: mcpOffer?.pickupAddress || activePickupStation?.formattedAddress,
    returnAddress: mcpOffer?.returnAddress || activeReturnStation?.formattedAddress,
    pickupHours: mcpOffer?.pickupHours || activePickupStation?.openingHoursSummary,
    returnHours: mcpOffer?.returnHours || activeReturnStation?.openingHoursSummary,
    isOneWay: Boolean(
      mcpFleet.returnStation &&
        activePickupStation &&
        mcpFleet.returnStation.locationId !== activePickupStation.locationId
    ),
  };
  const contractPickupName =
    mcpOffer?.pickupLocation || activePickupStation?.title || mcpFleet.station?.title || 'Munich Airport';
  const contractReturnName =
    mcpOffer?.returnLocation || activeReturnStation?.title || contractPickupName;
  const contractPickupAt = splitDateTime(mcpOffer?.pickupDateTime, pickupDate);
  const contractReturnAt = splitDateTime(mcpOffer?.returnDateTime, returnDate);

  // Count selected Additional Driver add-ons (AD) so the Driver tab renders a card per extra driver
  const additionalDriverCount = useMemo(() => {
    if (draft) {
      const ad = draft.addons.find(
        (a) =>
          a.charge_code.toUpperCase() === 'AD' ||
          /additional driver|extra driver|zusatzfahrer/i.test(a.name || a.title || '')
      );
      return ad && ad.is_selected ? Math.max(1, ad.quantity ?? 1) : 0;
    }
    const roadCount = roadItems.filter((i) => i.def.code === 'AD').length;
    if (roadCount > 0) return roadCount;
    const equippedAd = collectedItems.find((i) => i.chargeCode === 'AD' && i.equipped);
    return equippedAd ? Math.max(1, equippedAd.quantity) : 0;
  }, [draft, roadItems, collectedItems]);

  const activeAdditionalDrivers = useMemo(
    () =>
      Array.from({ length: additionalDriverCount }, (_, idx) => ({
        ...EMPTY_ADDITIONAL_DRIVER,
        ...(additionalDrivers[idx] ?? {}),
      })),
    [additionalDriverCount, additionalDrivers]
  );

  // Browser autofill usually inserts the phone in national format ("0151 …")
  // or with a "00" prefix; Sixt's ConfigureDriver only accepts "+<country code>…".
  const driverPhone = normalizePhoneNumber(phoneNumber);
  const driverIssues: string[] = [];
  if (!firstName.trim()) driverIssues.push('first name');
  if (!lastName.trim()) driverIssues.push('last name');
  if (!/^\S+@\S+\.\S+$/.test(driverEmail.trim())) driverIssues.push('email');
  if (!/^\+\d{7,15}$/.test(driverPhone.replace(/[\s()./-]/g, ''))) {
    driverIssues.push('phone (with country code, e.g. +49 151 12345678)');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) driverIssues.push('date of birth');

  activeAdditionalDrivers.forEach((extra, idx) => {
    const label = `driver ${idx + 2}`;
    if (!extra.firstName.trim()) driverIssues.push(`${label} first name`);
    if (!extra.lastName.trim()) driverIssues.push(`${label} last name`);
    if (extra.email.trim() && !/^\S+@\S+\.\S+$/.test(extra.email.trim())) {
      driverIssues.push(`${label} email`);
    }
    if (extra.phoneNumber.trim()) {
      const normalized = normalizePhoneNumber(extra.phoneNumber);
      if (!/^\+\d{7,15}$/.test(normalized.replace(/[\s()./-]/g, ''))) {
        driverIssues.push(`${label} phone`);
      }
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(extra.dateOfBirth)) {
      driverIssues.push(`${label} date of birth`);
    }
  });

  const formattedAdditionalDrivers = activeAdditionalDrivers
    .map((d) => ({
      name: `${d.firstName.trim()} ${d.lastName.trim()}`.trim(),
      email: d.email.trim() || undefined,
      phone: d.phoneNumber.trim() ? normalizePhoneNumber(d.phoneNumber) : undefined,
      dateOfBirth: d.dateOfBirth.trim() || undefined,
    }))
    .filter((d) => d.name.length > 0);

  const normalizedBillingPhone = billingPhone.trim() ? normalizePhoneNumber(billingPhone) : '';
  const billingIssues: string[] = [];
  if (!useDriverAsBilling) {
    if (!billingName.trim() && !billingCompany.trim()) billingIssues.push('recipient name or company');
    if (!/^\S+@\S+\.\S+$/.test(billingEmail.trim())) billingIssues.push('recipient email');
    if (
      normalizedBillingPhone &&
      !/^\+\d{7,15}$/.test(normalizedBillingPhone.replace(/[\s()./-]/g, ''))
    ) {
      billingIssues.push('recipient phone');
    }
  }

  const resolvedBillingRecipient: BillingRecipient = useDriverAsBilling
    ? {
        name: `${firstName.trim()} ${lastName.trim()}`.trim(),
        email: driverEmail.trim(),
        phone: driverPhone,
      }
    : {
        name: billingName.trim() || billingCompany.trim(),
        company: billingCompany.trim() || undefined,
        email: billingEmail.trim(),
        phone: normalizedBillingPhone || undefined,
        address: billingAddress.trim() || undefined,
      };

  const handleConfirm = async () => {
    if (submitting || updatingConfig) return;
    if (driverIssues.length > 0) {
      // goToStep clears the error banner, so set the message after navigating.
      goToStep(3);
      setErrorMsg(`Check your driver details: ${driverIssues.join(', ')}.`);
      return;
    }
    if (billingIssues.length > 0) {
      goToStep(4);
      setErrorMsg(`Check confirmation & invoice recipient: ${billingIssues.join(', ')}.`);
      return;
    }
    if (driverPhone !== phoneNumber) setPhoneNumber(driverPhone);
    if (!useDriverAsBilling && normalizedBillingPhone && normalizedBillingPhone !== billingPhone) {
      setBillingPhone(normalizedBillingPhone);
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      if (mcpOffer && draft) {
        setConfirmStage('VERIFYING DRIVER LICENSE…');
        const driverRes = await configureMcpDriver(
          draft.bookingId,
          {
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            email: driverEmail.trim(),
            phoneNumber: driverPhone,
            dateOfBirth: dateOfBirth.trim(),
          },
          draft.currency
        );

        if (driverRes.missingDriverFields.length > 0) {
          throw new Error(
            `Please check driver fields: ${driverRes.missingDriverFields.join(', ')}`
          );
        }

        setConfirmStage('PREPARING BOOKING…');
        const summary = await getMcpBookingSummary(draft.bookingId, draft.currency);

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

        setConfirmStage('LOCKING IN KEYS…');
        const confirmed = await confirmMcpBooking(
          draft.bookingId,
          summary.totalPrice,
          consentIds,
          draft.currency
        );
        sixtMcpStore.dropCachedDraft(draft);

        // Merge any add-ons reported back by GetBookingSummary with our rich world-item metadata
        const finalItems: BookedItemSummary[] =
          summary.addOns.length > 0
            ? summary.addOns.map((a) => {
                const loot = collectedItems.find((i) => i.chargeCode === a.charge_code);
                const def = getWorldItemDefinition(a.charge_code, a.name);
                return {
                  chargeCode: a.charge_code,
                  gameName: def.gameName,
                  mcpName: a.name,
                  badge: def.badge,
                  foundAt: loot?.foundAt,
                  pickedUpInWorld: Boolean(loot?.pickedUpInWorld),
                  quantity: a.quantity,
                  priceLabel: a.price_label || def.fallbackPriceLabel,
                  iconKey: def.iconKey,
                };
              })
            : equippedSummaries;

        const protPkg = draft.packages.find((p) => p.is_selected) ?? draft.packages[0];
        const milePlan = draft.mileagePlans.find((m) => m.is_selected) ?? draft.mileagePlans[0];

        const pickupAt = splitDateTime(summary.pickupAt || mcpOffer.pickupDateTime, pickupDate);
        const returnAt = splitDateTime(summary.returnAt || mcpOffer.returnDateTime, returnDate);

        onConfirmed({
          reservationCode: confirmed.reservationId,
          isLiveMcp: true,
          source: mcpFleet.source,
          vehicle,
          vehicleTitle: mcpOffer.title,
          vehicleSubtitle: mcpOffer.subtitle,
          vehicleImageUrl: mcpOffer.imageUrl,
          acrissCode: mcpOffer.acrissCode,
          bodyStyle: mcpOffer.bodyStyle,
          transmission: mcpOffer.transmission,
          seats: mcpOffer.passengers,
          bags: mcpOffer.bags,
          pickupLocation: summary.pickupLocation || mcpOffer.pickupLocation,
          returnLocation: summary.returnLocation || mcpOffer.returnLocation || mcpOffer.pickupLocation,
          pickupDate: pickupAt.date,
          returnDate: returnAt.date,
          pickupTime: pickupAt.time,
          returnTime: returnAt.time,
          ...stopDetails,
          days: mcpOffer.rentalDays,
          driverName: `${firstName.trim()} ${lastName.trim()}`,
          driverEmail: driverEmail.trim(),
          driverPhone,
          additionalDrivers: formattedAdditionalDrivers.length > 0 ? formattedAdditionalDrivers : undefined,
          billingRecipient: resolvedBillingRecipient,
          mileageTitle: summary.mileagePlan?.label || milePlan?.title || 'Standard Mileage',
          mileagePriceLabel: summary.mileagePlan?.price_label || milePlan?.price_label || 'Included',
          protectionName: summary.protection?.name || protPkg?.name || 'Standard Cover',
          protectionStars: protPkg?.stars ?? 0,
          protectionDeductible: protPkg?.deductible_text,
          protectionPriceLabel: summary.protection?.price_label || protPkg?.price_label || 'Included',
          equippedItems: finalItems,
          priceBreakdown: summary.priceBreakdown,
          roadVoucherEur: roadVoucher > 0 ? roadVoucher : undefined,
          totalPriceLabel: confirmed.totalPrice,
          paymentPlan: summary.paymentPlan || 'Pay on pickup',
        });
      } else {
        setConfirmStage('LOCKING IN KEYS…');
        const res = await submitMockBooking({
          vehicle,
          pickupDate,
          returnDate,
          pickupLocation: contractPickupName,
          returnLocation: contractReturnName,
          selectedExtraIds: fallbackProtection === 'full' ? ['full-protection'] : [],
          driverName: `${firstName.trim()} ${lastName.trim()}`,
          driverEmail: driverEmail.trim(),
          dailyPriceOverride: effectiveDailyPrice,
        });

        onConfirmed({
          reservationCode: res.confirmationCode,
          isLiveMcp: false,
          source: null,
          vehicle,
          vehicleTitle: vehicle.displayName,
          vehicleSubtitle: vehicle.tagline,
          vehicleImageUrl: null,
          bodyStyle: vehicle.category,
          transmission: vehicle.specs.transmission,
          seats: vehicle.specs.seats,
          bags: 3,
          pickupLocation: res.pickupLocation,
          returnLocation: res.returnLocation,
          pickupDate: res.pickupDate,
          returnDate: res.returnDate,
          pickupTime: '10:00',
          returnTime: '10:00',
          ...stopDetails,
          days: res.days,
          driverName: res.driverName,
          driverEmail: driverEmail.trim(),
          driverPhone,
          additionalDrivers: formattedAdditionalDrivers.length > 0 ? formattedAdditionalDrivers : undefined,
          billingRecipient: resolvedBillingRecipient,
          mileageTitle: 'Unlimited Kilometers',
          mileagePriceLabel: 'Included',
          protectionName:
            fallbackProtection === 'full'
              ? 'All Inclusive Protection'
              : fallbackProtection === 'smart'
                ? 'Smart Protection'
                : 'No Extra Protection',
          protectionStars: fallbackProtection === 'full' ? 3 : fallbackProtection === 'smart' ? 2 : 0,
          protectionDeductible: fallbackProtection === 'none' ? 'Standard excess' : 'No deductible',
          protectionPriceLabel: fallbackProtection === 'full' ? '€29/day' : 'Included',
          equippedItems: equippedSummaries,
          priceBreakdown: [
            {
              type: 'RENTAL_CHARGES',
              title: estimatedPrice && estimatedPrice.comparableCount > 0 ? 'Estimated Charges (Station Market Rate)' : 'Estimated Charges',
              lines: [
                {
                  description: `${res.days} Rental days × ${formatMcpPrice(effectiveDailyPrice, effectiveCurrency)}`,
                  amount: res.baseTotal,
                  currency: effectiveCurrency,
                },
                ...(res.extrasTotal > 0
                  ? [{ description: 'Protection Package', amount: res.extrasTotal, currency: effectiveCurrency }]
                  : []),
              ],
            },
          ],
          roadVoucherEur: roadVoucher > 0 ? roadVoucher : undefined,
          totalPriceLabel: `${formatMcpPrice(res.grandTotal, effectiveCurrency)} ${effectiveCurrency}`,
          paymentPlan:
            estimatedPrice && estimatedPrice.comparableCount > 0
              ? 'Estimated rate · Pay on pickup'
              : 'Pay on pickup',
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Booking failed');
      setConfirmStage(null);
    } finally {
      setSubmitting(false);
    }
  };

  const stationOptions =
    mcpFleet.stations.length > 0
      ? mcpFleet.stations
      : [{ locationId: 'BRANCH:11', title: 'Munich Airport', type: 'airport' }];

  const parsedTotal = mcpOffer
    ? Number.isFinite(parsedDraftTotal)
      ? parsedDraftTotal
      : mcpOffer.priceTotal
    : fallbackEstimate.grandTotal;
  const discountedTotal = Number.isFinite(parsedTotal) ? Math.max(0, parsedTotal - roadVoucher) : NaN;

  const liveTotalText =
    roadVoucher > 0 && Number.isFinite(discountedTotal)
      ? mcpOffer
        ? `${discountedTotal.toFixed(2)} ${mcpOffer.currency || 'EUR'}`
        : estimatedPrice
          ? `~${formatMcpPrice(discountedTotal, effectiveCurrency)} ${effectiveCurrency}`
          : `€${discountedTotal.toFixed(2)} EUR`
      : mcpOffer
        ? draft
          ? draft.totalPrice
          : formatMcpPrice(mcpOffer.priceTotal, mcpOffer.currency)
        : estimatedPrice
          ? `~${formatMcpPrice(fallbackEstimate.grandTotal, effectiveCurrency)} ${effectiveCurrency}`
          : `€${fallbackEstimate.grandTotal.toFixed(2)} EUR`;

  const dailyRateText = mcpOffer
    ? formatMcpPrice(mcpOffer.pricePerDay, mcpOffer.currency)
    : estimatedPrice
      ? `~${formatMcpPrice(estimatedPrice.pricePerDay, estimatedPrice.currency)}`
      : `€${vehicle.dailyPrice}`;

  return (
    <div className="deal-root" onKeyDown={(e) => e.stopPropagation()}>
      {/* Subtle cinema letterbox frame so the 3D showroom breathes */}
      <div className="deal-bar deal-bar-top" />
      <div className="deal-bar deal-bar-bottom" />

      {/* TOP LEFT: In-game Deal Header */}
      <div className="deal-top-left">
        <SixtLogo height={24} />
      </div>

      {/* TOP RIGHT: Live 3D Showroom Camera Angle Switcher + Close */}
      <div className="deal-top-right">
        <div className="deal-cam-bar" role="group" aria-label="Showroom camera angle">
          <Camera size={12} className="deal-cam-ico" />
          {CAMERA_PILLS.map((cam) => (
            <button
              key={cam.id}
              type="button"
              className={`deal-cam-btn ${cameraAngle === cam.id ? 'on' : ''}`}
              onClick={() => setCameraAngle(cam.id)}
            >
              {cam.label}
            </button>
          ))}
        </div>
        <button type="button" className="deal-close-btn" onClick={onClose} aria-label="Back to city" title="Back to city (X)">
          <kbd>X</kbd>
          <span>BACK</span>
          <X size={14} />
        </button>
      </div>

      {/* BOTTOM LEFT: Live 3D Vehicle Hero Telemetry Plate (under the orbiting 3D car!) */}
      <div className="deal-vehicle-plate">
        <h1 className="deal-plate-name">{mcpOffer ? mcpOffer.title : vehicle.displayName}</h1>
        <div className="deal-plate-stats">
          <span>
            <Users size={12} /> {mcpOffer ? mcpOffer.passengers : vehicle.specs.seats} SEATS
          </span>
          <span>
            <Briefcase size={12} /> {mcpOffer ? mcpOffer.bags : 3} BAGS
          </span>
          <span>{mcpOffer ? mcpOffer.transmission : vehicle.specs.transmission}</span>
          <span>
            <MapPin size={12} /> {contractPickupName}
          </span>
          <span>
            <Calendar size={12} /> {formatShortDate(pickupDate)} – {formatShortDate(returnDate)}
          </span>
        </div>
        <div className="deal-plate-price-strip">
          <div className="deal-plate-rate">
            <strong>{dailyRateText}</strong>
            <span>{mcpOffer ? '/ DAY' : estimatedPrice ? '/ DAY · ESTIMATED' : '/ DAY'}</span>
          </div>
        </div>
      </div>

      {/* RIGHT SIDE: Sleek GTA × SIXT 4-Step Tactical Console */}
      <aside className="deal-console">
        {/* Stepper Tabs */}
        <nav className="deal-tabs" aria-label="Booking stages">
          {STEP_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`deal-tab ${step === t.id ? 'active' : ''} ${step > t.id ? 'done' : ''}`}
              onClick={() => goToStep(t.id)}
            >
              <span className="deal-tab-num">{t.num}</span>
              <span className="deal-tab-label">{t.label}</span>
            </button>
          ))}
        </nav>

        {/* Scrollable Stage Body */}
        <div className="deal-body">
          {errorMsg && (
            <div className="deal-error">
              <AlertCircle size={14} />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* ==================== STEP 01: EXTRAS (exactly the add-ons this SIXT MCP offer has) ==================== */}
          {step === 0 && (
            <div className="deal-stage">
              <div className="deal-stage-head">
                <h2>EXTRAS</h2>
                {(draftLoading || syncingLoot || updatingConfig) && (
                  <Loader2 size={14} className="spin-icon" color="#ff5f00" />
                )}
              </div>

              {extraAddons.length > 0 ? (
                <div className="deal-opt-list">{extraAddons.map(renderAddonRow)}</div>
              ) : (
                <div className="deal-empty-note">
                  {draftLoading
                    ? 'Loading SIXT extras…'
                    : mcpOffer
                      ? 'No extras available for this vehicle'
                      : estimatedPrice && estimatedPrice.comparableCount > 0
                        ? `Not in live station inventory · Price estimated (${estimatedPrice.basis})`
                        : 'No extras available for this vehicle'}
                </div>
              )}
            </div>
          )}

          {/* ==================== STEP 02: PROTECTION ==================== */}
          {step === 1 && (
            <div className="deal-stage">
              <div className="deal-stage-head">
                <h2>PROTECTION</h2>
                {updatingConfig && <Loader2 size={14} className="spin-icon" color="#ff5f00" />}
              </div>

              {mcpOffer ? (
                draftLoading ? (
                  <div className="deal-loading-box">
                    <Loader2 size={16} className="spin-icon" />
                    <span>Loading SIXT protection tiers…</span>
                  </div>
                ) : draft ? (
                  <>
                    {/* Protection Tiers */}
                    <div className="deal-subhead">
                      <ShieldCheck size={13} color="#ff5f00" />
                      <span>PROTECTION</span>
                    </div>
                    <div className="deal-armor-list">
                      {draft.packages.map((pkg) => {
                        const stars = pkg.stars ?? 0;
                        const zeroDed = /no deductible|€0/i.test(pkg.deductible_text || '');
                        const shieldSrc = protectionImageUrl(stars, pkg.name);
                        return (
                          <button
                            key={pkg.id}
                            type="button"
                            disabled={updatingConfig}
                            className={`deal-armor-card ${pkg.is_selected ? 'on' : ''}`}
                            onClick={() => void handleSelectProtection(pkg.id)}
                          >
                            <div className="deal-armor-body">
                              {shieldSrc && (
                                <div className="deal-armor-thumb-wrap" aria-hidden="true">
                                  <img src={shieldSrc} alt="" className="deal-armor-thumb" draggable={false} />
                                </div>
                              )}
                              <div className="deal-armor-content">
                                <div className="deal-armor-top">
                                  <div className="deal-armor-name-wrap">
                                    <strong>{pkg.name}</strong>
                                    <div className="deal-armor-stars">
                                      {Array.from({ length: 3 }, (_, idx) => (
                                        <Star
                                          key={idx}
                                          size={11}
                                          fill={idx < stars ? '#ff5f00' : 'none'}
                                          color={idx < stars ? '#ff5f00' : 'rgba(255,255,255,0.22)'}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                  <span className="deal-armor-price">{pkg.price_label}</span>
                                </div>

                                {pkg.deductible_text && (
                                  <span className={`deal-deductible ${zeroDed ? 'zero' : ''}`}>
                                    {pkg.deductible_text}
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : null
              ) : (
                <div className="deal-armor-list">
                  {(
                    [
                      {
                        id: 'none',
                        name: 'No Extra Protection',
                        price: '€0 / day',
                        stars: 0,
                        ded: 'Standard excess',
                      },
                      {
                        id: 'smart',
                        name: 'Smart Protection',
                        price: 'Included',
                        stars: 2,
                        ded: 'No deductible · Collision + Glass',
                      },
                      {
                        id: 'full',
                        name: 'All Inclusive Protection',
                        price: '+€29 / day',
                        stars: 3,
                        ded: 'Zero deductible · Full 24/7 cover',
                      },
                    ] as const
                  ).map((tier) => {
                    const shieldSrc = protectionImageUrl(tier.stars, tier.name);
                    return (
                      <button
                        key={tier.id}
                        type="button"
                        className={`deal-armor-card ${fallbackProtection === tier.id ? 'on' : ''}`}
                        onClick={() => setFallbackProtection(tier.id)}
                      >
                        <div className="deal-armor-body">
                          {shieldSrc && (
                            <div className="deal-armor-thumb-wrap" aria-hidden="true">
                              <img src={shieldSrc} alt="" className="deal-armor-thumb" draggable={false} />
                            </div>
                          )}
                          <div className="deal-armor-content">
                            <div className="deal-armor-top">
                              <strong>{tier.name}</strong>
                              <span className="deal-armor-price">{tier.price}</span>
                            </div>
                            <span className={`deal-deductible ${tier.stars >= 2 ? 'zero' : ''}`}>
                              {tier.ded}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ==================== STEP 03: MILEAGE ==================== */}
          {step === 2 && (
            <div className="deal-stage">
              <div className="deal-stage-head">
                <h2>MILEAGE</h2>
                {updatingConfig && <Loader2 size={14} className="spin-icon" color="#ff5f00" />}
              </div>

              {mcpOffer ? (
                draftLoading ? (
                  <div className="deal-loading-box">
                    <Loader2 size={16} className="spin-icon" />
                    <span>Loading SIXT mileage plans…</span>
                  </div>
                ) : draft && draft.mileagePlans.length > 0 ? (
                  <>
                    <div className="deal-subhead">
                      <Gauge size={13} color="#ff5f00" />
                      <span>MILEAGE PACKAGE</span>
                    </div>
                    <div className="deal-mileage-grid">
                      {draft.mileagePlans.map((plan) => {
                        const milSrc = mileageImageUrl(plan.title);
                        return (
                          <button
                            key={plan.plan_number}
                            type="button"
                            disabled={updatingConfig}
                            className={`deal-mileage-card ${plan.is_selected ? 'on' : ''}`}
                            onClick={() => void handleSelectMileage(plan.plan_number)}
                          >
                            <div className="deal-mileage-top">
                              <span className="deal-mileage-title">
                                {milSrc && (
                                  <img
                                    src={milSrc}
                                    alt=""
                                    className="deal-mileage-thumb"
                                    draggable={false}
                                  />
                                )}
                                <strong>{plan.title}</strong>
                              </span>
                              <span>{plan.price_label || 'Included'}</span>
                            </div>
                            {plan.description && <p>{plan.description}</p>}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="deal-empty-note">Unlimited kilometers included with this offer</div>
                )
              ) : (
                <div className="deal-mileage-grid">
                  <div className="deal-mileage-card on">
                    <div className="deal-mileage-top">
                      <span className="deal-mileage-title">
                        <img
                          src={upsellIconImageUrl('mileage')}
                          alt=""
                          className="deal-mileage-thumb"
                          draggable={false}
                        />
                        <strong>Unlimited Kilometers</strong>
                      </span>
                      <span>Included</span>
                    </div>
                    <p>Drive freely with no distance cap for your entire rental.</p>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ==================== STEP 04: DRIVER'S LICENSE & ROUTE ==================== */}
          {step === 3 && (
            <div className="deal-stage">
              <div className="deal-stage-head">
                <h2>{additionalDriverCount > 0 ? `DRIVERS (${1 + additionalDriverCount})` : 'DRIVER'}</h2>
              </div>

              {additionalDriverCount > 0 && (
                <div className="deal-subhead">
                  <IdCard size={13} color="#ff5f00" />
                  <span>PRIMARY DRIVER</span>
                </div>
              )}

              {/* Tactile In-Game Driver's License Card */}
              <div className="deal-license-card">
                <div className="deal-license-grid">
                  <label className="deal-field">
                    <span>FIRST NAME</span>
                    <input
                      type="text"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      name="given-name"
                      autoComplete="given-name"
                      required
                    />
                  </label>
                  <label className="deal-field">
                    <span>LAST NAME</span>
                    <input
                      type="text"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      name="family-name"
                      autoComplete="family-name"
                      required
                    />
                  </label>
                  <label className="deal-field wide">
                    <span>EMAIL</span>
                    <input
                      type="email"
                      value={driverEmail}
                      onChange={(e) => setDriverEmail(e.target.value)}
                      name="email"
                      autoComplete="email"
                      required
                    />
                  </label>
                  <label className="deal-field">
                    <span>PHONE</span>
                    <input
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      onBlur={() => setPhoneNumber(normalizePhoneNumber(phoneNumber))}
                      name="tel"
                      autoComplete="tel"
                      placeholder="+49 151 12345678"
                      required
                    />
                  </label>
                  <label className="deal-field">
                    <span>DATE OF BIRTH</span>
                    <input
                      type="date"
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      name="bday"
                      autoComplete="bday"
                      required
                    />
                  </label>
                </div>
              </div>

              {/* Additional Drivers (rendered automatically when Additional Driver add-on is selected) */}
              {activeAdditionalDrivers.map((extra, idx) => (
                <React.Fragment key={idx}>
                  <div className="deal-subhead" style={{ marginTop: 14 }}>
                    <Users size={13} color="#ff5f00" />
                    <span>
                      {additionalDriverCount === 1
                        ? 'SECOND DRIVER'
                        : `ADDITIONAL DRIVER ${idx + 2}`}
                    </span>
                  </div>
                  <div className="deal-license-card">
                    <div className="deal-license-grid">
                      <label className="deal-field">
                        <span>FIRST NAME</span>
                        <input
                          type="text"
                          value={extra.firstName}
                          onChange={(e) =>
                            updateAdditionalDriver(idx, { firstName: e.target.value })
                          }
                          placeholder="Anna"
                          required
                        />
                      </label>
                      <label className="deal-field">
                        <span>LAST NAME</span>
                        <input
                          type="text"
                          value={extra.lastName}
                          onChange={(e) =>
                            updateAdditionalDriver(idx, { lastName: e.target.value })
                          }
                          placeholder="Mustermann"
                          required
                        />
                      </label>
                      <label className="deal-field wide">
                        <span>EMAIL (OPTIONAL)</span>
                        <input
                          type="email"
                          value={extra.email}
                          onChange={(e) =>
                            updateAdditionalDriver(idx, { email: e.target.value })
                          }
                          placeholder="anna.mustermann@example.com"
                        />
                      </label>
                      <label className="deal-field">
                        <span>PHONE (OPTIONAL)</span>
                        <input
                          type="tel"
                          value={extra.phoneNumber}
                          onChange={(e) =>
                            updateAdditionalDriver(idx, { phoneNumber: e.target.value })
                          }
                          onBlur={() =>
                            extra.phoneNumber.trim() &&
                            updateAdditionalDriver(idx, {
                              phoneNumber: normalizePhoneNumber(extra.phoneNumber),
                            })
                          }
                          placeholder="+49 151 87654321"
                        />
                      </label>
                      <label className="deal-field">
                        <span>DATE OF BIRTH</span>
                        <input
                          type="date"
                          value={extra.dateOfBirth}
                          onChange={(e) =>
                            updateAdditionalDriver(idx, { dateOfBirth: e.target.value })
                          }
                          required
                        />
                      </label>
                    </div>
                  </div>
                </React.Fragment>
              ))}

              {/* Trip Station & Dates */}
              <div className="deal-subhead" style={{ marginTop: 14 }}>
                <MapPin size={13} color="#ff5f00" />
                <span>PICKUP POINT &amp; DATES</span>
              </div>
              <div className="deal-trip-grid">
                <label className="deal-field wide">
                  <span>
                    {vehicleStationOffers.length > 1
                      ? `PICKUP POINT (${vehicleStationOffers.length} AVAILABLE · BEST PRICE SELECTED)`
                      : 'PICKUP POINT'}
                  </span>
                  <select
                    value={stationId}
                    onChange={(e) => handleSelectStation(e.target.value)}
                  >
                    {vehicleStationOffers.length > 0
                      ? vehicleStationOffers.map((offer, idx) => (
                          <option key={offer.pickupStationId} value={offer.pickupStationId}>
                            {offer.pickupLocation}
                            {` — ${formatMcpPrice(offer.pricePerDay, offer.currency)}/day`}
                            {idx === 0 && vehicleStationOffers.length > 1 ? ' (Best price)' : ''}
                            {offer.pickupAddress ? ` · ${offer.pickupAddress}` : ''}
                          </option>
                        ))
                      : stationOptions.map((st) => (
                          <option key={st.locationId} value={st.locationId}>
                            {st.title}
                            {st.formattedAddress ? ` — ${st.formattedAddress}` : ''}
                          </option>
                        ))}
                  </select>
                </label>
                <label className="deal-field">
                  <span>PICKUP</span>
                  <input
                    type="date"
                    value={pickupDate}
                    onChange={(e) => {
                      const next = e.target.value;
                      const nextRet = next > returnDate ? next : returnDate;
                      handleChangeDates(next, nextRet);
                    }}
                  />
                </label>
                <label className="deal-field">
                  <span>RETURN</span>
                  <input
                    type="date"
                    value={returnDate}
                    min={pickupDate}
                    onChange={(e) => handleChangeDates(pickupDate, e.target.value)}
                  />
                </label>
              </div>
            </div>
          )}

          {/* ==================== STEP 05: FINAL CONTRACT DOSSIER ==================== */}
          {step === 4 && (
            <div className="deal-stage">
              <div className="deal-stage-head">
                <h2>CONTRACT</h2>
              </div>

              <div className="deal-manifest">
                <div className="deal-manifest-row">
                  <span>VEHICLE</span>
                  <strong>{mcpOffer ? mcpOffer.title : vehicle.displayName}</strong>
                </div>
                <div className="deal-manifest-row">
                  <span>PICKUP POINT</span>
                  <strong>
                    {contractPickupName}
                    {stopDetails.pickupAddress && (
                      <em className="deal-manifest-when">{stopDetails.pickupAddress}</em>
                    )}
                    <em className="deal-manifest-when">
                      {formatShortDate(contractPickupAt.date)} · {contractPickupAt.time}
                      {stopDetails.pickupHours ? ` · Open ${stopDetails.pickupHours}` : ''}
                    </em>
                  </strong>
                </div>
                <div className="deal-manifest-row">
                  <span>RETURN</span>
                  <strong>
                    {contractReturnName}
                    <em className="deal-manifest-when">
                      {formatShortDate(contractReturnAt.date)} · {contractReturnAt.time} ·{' '}
                      {mcpOffer ? mcpOffer.rentalDays : fallbackEstimate.days}d
                      {stopDetails.isOneWay ? ' · one-way' : ''}
                    </em>
                  </strong>
                </div>
                <div className="deal-manifest-row">
                  <span>PROTECTION</span>
                  <strong>
                    {selectedProtection?.name ||
                      (fallbackProtection === 'full' ? 'All Inclusive' : 'Smart Protection')}
                  </strong>
                </div>
                <div className="deal-manifest-row">
                  <span>MILEAGE</span>
                  <strong>{selectedMileage?.title || 'Unlimited Kilometers'}</strong>
                </div>
                <div className="deal-manifest-row">
                  <span>{additionalDriverCount > 0 ? 'PRIMARY DRIVER' : 'DRIVER'}</span>
                  <strong>
                    {firstName.trim()} {lastName.trim()}
                  </strong>
                </div>
                {activeAdditionalDrivers.map((extra, idx) => (
                  <div key={idx} className="deal-manifest-row">
                    <span>
                      {additionalDriverCount === 1 ? 'SECOND DRIVER' : `DRIVER ${idx + 2}`}
                    </span>
                    <strong>
                      {extra.firstName.trim() || extra.lastName.trim()
                        ? `${extra.firstName.trim()} ${extra.lastName.trim()}`.trim()
                        : 'Not entered yet'}
                    </strong>
                  </div>
                ))}
              </div>

              {selectedAddons.length > 0 && (
                <div className="deal-manifest" style={{ marginTop: 10 }}>
                  {selectedAddons.map((a) => {
                    const title = a.name || a.title || a.charge_code;
                    const imgSrc = addonImageUrl(a.charge_code, title);
                    return (
                      <div key={a.charge_code} className="deal-manifest-row">
                        <span className="deal-manifest-item">
                          {imgSrc && (
                            <img src={imgSrc} alt="" className="deal-manifest-ico" draggable={false} />
                          )}
                          {(a.quantity ?? 1) > 1 ? `${a.quantity}× ` : ''}
                          {title}
                        </span>
                        <strong>{a.price_label}</strong>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Hidden 1-Euro exploration coin discount (1 € per coin, max 5 €) */}
              {roadVoucher > 0 && (
                <div className="deal-manifest" style={{ marginTop: 10 }}>
                  <div className="deal-manifest-row ux-voucher-row">
                    <span className="deal-manifest-item">
                      <EuroCoinGlyph size={16} />
                      1 € COIN DISCOUNT ({Math.min(euroCoins.collectedCount, euroCoins.maxDiscountEur)}/{euroCoins.maxDiscountEur} €)
                    </span>
                    <strong>−{roadVoucher.toFixed(2)} €</strong>
                  </div>
                  {Number.isFinite(parsedTotal) && (
                    <div className="deal-manifest-row">
                      <span>YOU PAY AT PICKUP</span>
                      <strong>{Math.max(0, parsedTotal - roadVoucher).toFixed(2)} €</strong>
                    </div>
                  )}
                </div>
              )}

              {/* Confirmation & Invoice Recipient */}
              <div className="deal-subhead" style={{ marginTop: 14 }}>
                <Mail size={13} color="#ff5f00" />
                <span>CONFIRMATION &amp; INVOICE RECIPIENT</span>
              </div>
              <div className="deal-billing-card">
                <div className="deal-billing-toggle-row">
                  <label className="deal-billing-check">
                    <input
                      type="checkbox"
                      checked={useDriverAsBilling}
                      onChange={(e) => setUseDriverAsBilling(e.target.checked)}
                    />
                    <span>Same as primary driver</span>
                  </label>
                  {!useDriverAsBilling && (
                    <button
                      type="button"
                      className="deal-billing-copy-btn"
                      onClick={copyPrimaryDriverToBilling}
                    >
                      Copy driver 1
                    </button>
                  )}
                </div>

                {useDriverAsBilling ? (
                  <div className="deal-billing-preview">
                    <strong>
                      {firstName.trim()} {lastName.trim()}
                    </strong>
                    <span>{driverEmail.trim() || 'No email entered'}</span>
                  </div>
                ) : (
                  <div className="deal-license-grid deal-billing-grid">
                    <label className="deal-field">
                      <span>RECIPIENT NAME</span>
                      <input
                        type="text"
                        value={billingName}
                        onChange={(e) => setBillingName(e.target.value)}
                        placeholder="Erika Mustermann"
                        required
                      />
                    </label>
                    <label className="deal-field">
                      <span>COMPANY (OPTIONAL)</span>
                      <input
                        type="text"
                        value={billingCompany}
                        onChange={(e) => setBillingCompany(e.target.value)}
                        placeholder="Acme GmbH"
                      />
                    </label>
                    <label className="deal-field wide">
                      <span>EMAIL FOR CONFIRMATION &amp; INVOICE</span>
                      <input
                        type="email"
                        value={billingEmail}
                        onChange={(e) => setBillingEmail(e.target.value)}
                        placeholder="billing@example.com"
                        required
                      />
                    </label>
                    <label className="deal-field">
                      <span>PHONE (OPTIONAL)</span>
                      <input
                        type="tel"
                        value={billingPhone}
                        onChange={(e) => setBillingPhone(e.target.value)}
                        onBlur={() =>
                          billingPhone.trim() && setBillingPhone(normalizePhoneNumber(billingPhone))
                        }
                        placeholder="+49 89 1234567"
                      />
                    </label>
                    <label className="deal-field wide">
                      <span>BILLING ADDRESS (OPTIONAL)</span>
                      <input
                        type="text"
                        value={billingAddress}
                        onChange={(e) => setBillingAddress(e.target.value)}
                        placeholder="Leopoldstr. 10, 80802 München"
                      />
                    </label>
                  </div>
                )}
              </div>

            </div>
          )}
        </div>

        {/* Sticky Bottom Price & Navigation Bar */}
        <footer className="deal-footer">
          <div className="deal-total-strip">
            <div>
              <span className="deal-total-label">ESTIMATED TOTAL</span>
              <span className="deal-total-sub">
                {mcpOffer
                  ? `${mcpOffer.rentalDays} days · Pay on pickup · €0 now`
                  : estimatedPrice && estimatedPrice.comparableCount > 0
                    ? `${fallbackEstimate.days} days · Estimated (${estimatedPrice.basis})`
                    : `${fallbackEstimate.days} days · Pay on pickup · €0 now`}
                {roadVoucher > 0 ? ` · incl. −${roadVoucher} € coins` : ''}
              </span>
            </div>
            <strong className="deal-total-value">
              {updatingConfig || syncingLoot ? (
                <Loader2 size={18} className="spin-icon" />
              ) : (
                liveTotalText
              )}
            </strong>
          </div>

          <div className="deal-nav-row">
            {step > 0 ? (
              <button
                type="button"
                className="deal-back-btn"
                disabled={submitting}
                onClick={() => goToStep((step - 1) as BookingStep)}
              >
                <ChevronLeft size={15} />
                <span>BACK</span>
              </button>
            ) : (
              <button type="button" className="deal-back-btn" onClick={onClose}>
                <span>KEEP BROWSING</span>
              </button>
            )}

            {step < 4 ? (
              <button
                type="button"
                className="deal-next-btn"
                disabled={updatingConfig || (Boolean(mcpOffer) && draftLoading)}
                onClick={() => goToStep((step + 1) as BookingStep)}
              >
                <span>NEXT · {STEP_TABS[step + 1].label}</span>
                <ChevronRight size={16} />
              </button>
            ) : (
              <button
                type="button"
                className="deal-confirm-btn"
                disabled={submitting || updatingConfig || (Boolean(mcpOffer) && draftLoading)}
                onClick={() => void handleConfirm()}
              >
                {submitting ? (
                  <>
                    <Loader2 size={15} className="spin-icon" />
                    <span>{confirmStage || 'LOCKING KEYS…'}</span>
                  </>
                ) : (
                  <>
                    <KeyRound size={15} />
                    <span>LOCK IN KEYS &amp; ROLL OUT</span>
                  </>
                )}
              </button>
            )}
          </div>
        </footer>
      </aside>
    </div>
  );
};
