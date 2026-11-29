import { DrivingStyleSnapshot } from '../types/damage';
import { VehicleConfig } from '../types/game';
import { McpFleetState } from '../types/mcp';
import { UpsellItemDef, crashCostWithProtection, shortPrice } from './upsellCatalog';
import { upsellStore } from './upsellStore';

export type InsuranceMode = 'repair' | 'nextTime' | 'checkpoint';

/** One protection package as it is drawn on a gate in the world */
export interface InsuranceGateOption {
  key: string;
  tier: number;
  title: string;
  /** "+13.18€/day" */
  price: string;
  /** what the crash costs the player with this package */
  yourCost: number;
  /** how much less than today (0 = no saving) */
  savings: number;
  /** can be picked (everything but the package the car holds now) */
  selectable: boolean;
  /** the button text: upgrade, switch to a lower package, or remove */
  action: string;
  badge: 'current' | 'included' | 'best' | null;
  features: string[];
  /** what the player still pays per crash, as SIXT words it */
  deductible: string;
}

export interface InsuranceGateRequest {
  vehicleName: string;
  mode: InsuranceMode;
  rawDamageEur: number;
  /** damage that the cost figures are computed for */
  compareDamageEur: number;
  currentCostEur: number;
  /** a real crash (true) or the example crash on a clean drive */
  hasRealDamage: boolean;
  crashes: number;
  actionLabel: string;
  /** the numbers of this drive, shown on the bar above the cards */
  stats: InsuranceGateStat[];
  options: InsuranceGateOption[];
}

export interface InsuranceGateStat {
  label: string;
  value: string;
  /** warn = something to be worried about (red), good = fine (green) */
  tone: 'plain' | 'warn' | 'good';
}

const EXAMPLE_CRASH_EUR = 2500;

/** The "no protection" choice (removes the package the car holds) */
export const NO_PROTECTION_KEY = 'none';

/**
 * The numbers behind the insurance choice, for the gates in the world. Same maths as
 * InsuranceOptionsModal (which stays as the phone fallback).
 */
export async function buildInsuranceGateRequest(
  vehicle: VehicleConfig,
  mcpFleet: McpFleetState,
  drivingStyle: DrivingStyleSnapshot | null,
  rawDamageEur: number,
  mode: InsuranceMode
): Promise<InsuranceGateRequest> {
  void mcpFleet;
  await upsellStore.ensureDetails(vehicle.id);
  const catalog = upsellStore.getCatalog(vehicle.id);
  const packages: UpsellItemDef[] = [...catalog.values()]
    .filter((d) => d.kind === 'protection' && typeof d.tier === 'number')
    .sort((a, b) => (a.tier ?? 0) - (b.tier ?? 0));

  const { protectionTier: heldTier } = upsellStore.getVisualLoadout(vehicle.id);
  const heldDef =
    upsellStore.getItems(vehicle.id).find((i) => i.def.tier)?.def ??
    (heldTier > 0 ? catalog.get(`pkg:${heldTier}`) : undefined);

  const isCheckpoint = mode === 'checkpoint';
  const metrics = drivingStyle?.metrics ?? null;
  const totalDriveDamageEur = Math.max(rawDamageEur, metrics?.totalEstimatedDamageEur ?? 0);
  const hasRealDamage = isCheckpoint ? totalDriveDamageEur > 0 : rawDamageEur > 0;
  const compareDamageEur = isCheckpoint
    ? hasRealDamage
      ? totalDriveDamageEur
      : EXAMPLE_CRASH_EUR
    : rawDamageEur;
  const currentCostEur = crashCostWithProtection(compareDamageEur, heldDef?.deductibleText, heldTier);

  const telemetryRecTier =
    drivingStyle?.recommendedProtectionTier === 'all_inclusive'
      ? 3
      : drivingStyle?.recommendedProtectionTier === 'smart'
        ? 2
        : 1;
  const costFor = (def: UpsellItemDef | undefined, tier: number) =>
    crashCostWithProtection(compareDamageEur, def?.deductibleText, tier);
  const upgradeCandidates = packages.filter((p) => (p.tier ?? 0) > heldTier);
  const lowestUpgradeCost = upgradeCandidates.length
    ? Math.min(...upgradeCandidates.map((p) => costFor(p, p.tier ?? 0)))
    : currentCostEur;
  const recommendedKey =
    (isCheckpoint && telemetryRecTier > heldTier && packages.find((p) => p.tier === telemetryRecTier)?.key) ||
    upgradeCandidates.find((p) => costFor(p, p.tier ?? 0) === 0)?.key ||
    (lowestUpgradeCost < currentCostEur
      ? upgradeCandidates.find((p) => costFor(p, p.tier ?? 0) === lowestUpgradeCost)?.key
      : null) ||
    null;
  const willRepairNow = mode === 'repair' || (isCheckpoint && rawDamageEur > 0);
  const upgradeLabel = willRepairNow ? 'SELECT & REPAIR' : 'SELECT';

  const topTier = Math.max(0, ...packages.map((p, i) => p.tier ?? i + 1));
  const options: InsuranceGateOption[] = [
    {
      key: NO_PROTECTION_KEY,
      tier: 0,
      title: 'No protection',
      price: '€0/day',
      yourCost: costFor(undefined, 0),
      savings: Math.max(0, currentCostEur - costFor(undefined, 0)),
      selectable: true,
      action: heldTier > 0 ? 'REMOVE PROTECTION' : 'NO PROTECTION',
      badge: heldTier === 0 ? 'current' : null,
      features: ['You pay the full damage yourself'],
      deductible: '',
    },
    ...packages.map((pkg, idx): InsuranceGateOption => {
      const tier = pkg.tier ?? idx + 1;
      // the top package is the all-inclusive one: always a zero deductible, whatever the label says
      const yourCost = tier >= topTier ? 0 : costFor(pkg, tier);
      return {
        key: pkg.key,
        tier,
        title: pkg.title,
        price: shortPrice(pkg),
        yourCost,
        savings: Math.max(0, currentCostEur - yourCost),
        selectable: true,
        action: tier > heldTier ? upgradeLabel : tier === heldTier ? 'KEEP' : 'SWITCH TO THIS',
        badge: tier === heldTier ? 'current' : tier > heldTier && pkg.key === recommendedKey ? 'best' : null,
        features: pkg.features ?? [],
        deductible: pkg.deductibleText ?? '',
      };
    }),
  ];

  const eur = (v: number) => `€${Math.round(v).toLocaleString('de-DE')}`;
  const crashes = metrics?.crashCount ?? 0;
  const wrecks = metrics?.explosionsCount ?? 0;
  const stats: InsuranceGateStat[] = [
    { label: 'CRASHES', value: String(crashes), tone: crashes > 0 ? 'warn' : 'good' },
  ];
  if (wrecks > 0) stats.push({ label: 'WRECKS', value: String(wrecks), tone: 'warn' });
  stats.push({
    label: hasRealDamage ? 'DAMAGE' : 'EXAMPLE CRASH',
    value: eur(compareDamageEur),
    tone: hasRealDamage ? 'warn' : 'plain',
  });
  stats.push({ label: 'YOU PAY TODAY', value: eur(currentCostEur), tone: currentCostEur > 0 ? 'warn' : 'good' });

  return {
    vehicleName: vehicle.displayName,
    mode,
    rawDamageEur,
    compareDamageEur,
    currentCostEur,
    hasRealDamage,
    crashes: metrics?.crashCount ?? 0,
    actionLabel: upgradeLabel,
    stats,
    options,
  };
}
