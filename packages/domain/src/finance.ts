import { z } from "zod";

export const MONEY_SCALE = 100;
export const QUANTITY_SCALE = 10_000;
export const PRICE_SCALE = 10_000;

export const assetTypes = ["STOCK", "ETF", "FUND", "CASH"] as const;
export const ledgerEntryTypes = [
  "DEPOSIT",
  "WITHDRAWAL",
  "BUY",
  "SELL",
  "DIVIDEND",
  "INTEREST",
  "FEE",
  "TAX",
  "ADJUSTMENT",
] as const;

export const AssetTypeSchema = z.enum(assetTypes);
export const LedgerEntryTypeSchema = z.enum(ledgerEntryTypes);
export type AssetType = z.infer<typeof AssetTypeSchema>;
export type LedgerEntryType = z.infer<typeof LedgerEntryTypeSchema>;
export type CalculationQuality = "exact" | "estimated" | "insufficient";

const decimalInput = z.union([z.string(), z.number()]).transform((value) => String(value).trim());
const optionalDecimalInput = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((value) => (value === null || value === undefined || value === "" ? undefined : String(value).trim()));

export const PositionInputSchema = z.object({
  code: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(120),
  assetType: AssetTypeSchema.exclude(["CASH"]),
  primarySector: z.string().trim().min(1).max(80),
  sectors: z.array(z.string().trim().min(1).max(80)).default([]),
  quantity: decimalInput,
  unitPrice: decimalInput,
  marketValue: decimalInput,
  costBasis: decimalInput,
});

export const SnapshotInputSchema = z.object({
  businessDate: z.iso.date(),
  totalAssets: decimalInput,
  cash: decimalInput,
  notes: z.string().trim().max(500).optional().default(""),
  source: z.enum(["manual", "csv", "migration"]).default("manual"),
  positions: z.array(PositionInputSchema).max(500).default([]),
});

export const LedgerEntryInputSchema = z.object({
  businessDate: z.iso.date(),
  type: LedgerEntryTypeSchema,
  instrumentCode: z.string().trim().max(40).optional(),
  amount: decimalInput,
  quantity: optionalDecimalInput,
  unitPrice: optionalDecimalInput,
  fee: optionalDecimalInput.default("0"),
  tax: optionalDecimalInput.default("0"),
  note: z.string().trim().max(500).optional().default(""),
});

export type PositionInput = z.infer<typeof PositionInputSchema>;
export type SnapshotInput = z.infer<typeof SnapshotInputSchema>;
export type LedgerEntryInput = z.infer<typeof LedgerEntryInputSchema>;

export interface SnapshotPoint {
  businessDate: string;
  totalAssetsMinor: number;
}

export interface ExternalFlow {
  businessDate: string;
  type: "DEPOSIT" | "WITHDRAWAL";
  amountMinor: number;
}

export interface OverallPerformance {
  pnlMinor: number;
  netExternalFlowMinor: number;
  returnRate: number | null;
  quality: CalculationQuality;
}

export interface PositionPeriodInput {
  instrumentId: string;
  startValueMinor: number;
  endValueMinor: number;
  startQuantityScaled: number;
  endQuantityScaled: number;
  buysMinor: number;
  sellsMinor: number;
  incomeMinor: number;
  feesMinor: number;
  taxesMinor: number;
  hasLinkedTradeEvents: boolean;
  hasStartSnapshot: boolean;
  hasEndSnapshot: boolean;
}

export interface PositionPerformance {
  pnlMinor: number;
  quality: CalculationQuality;
  qualityReason: string;
}

export function parseMoneyToMinor(value: string | number): number {
  return parseDecimalToScaled(value, MONEY_SCALE);
}

export function parseQuantityToScaled(value: string | number): number {
  return parseDecimalToScaled(value, QUANTITY_SCALE);
}

export function parsePriceToScaled(value: string | number): number {
  return parseDecimalToScaled(value, PRICE_SCALE);
}

export function parseDecimalToScaled(value: string | number, scale: number): number {
  const normalized = String(value).trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    throw new Error(`Invalid decimal value: ${value}`);
  }

  const negative = normalized.startsWith("-");
  const unsigned = negative ? normalized.slice(1) : normalized;
  const [integerPart = "0", fractionPart = ""] = unsigned.split(".");
  const decimals = Math.round(Math.log10(scale));
  const paddedFraction = (fractionPart + "0".repeat(decimals)).slice(0, decimals + 1);
  const primary = paddedFraction.slice(0, decimals) || "0";
  const roundingDigit = Number(paddedFraction[decimals] || "0");
  let scaled = Number(integerPart) * scale + Number(primary);
  if (roundingDigit >= 5) scaled += 1;
  if (!Number.isSafeInteger(scaled)) throw new Error("Value exceeds supported range.");
  return negative ? -scaled : scaled;
}

export function scaledToDecimal(value: number, scale: number, fractionDigits = Math.round(Math.log10(scale))): string {
  const negative = value < 0;
  const absolute = Math.abs(value);
  const integerPart = Math.floor(absolute / scale);
  const fraction = String(absolute % scale).padStart(Math.round(Math.log10(scale)), "0");
  const trimmed = fractionDigits === 0 ? "" : fraction.slice(0, fractionDigits).replace(/0+$/, "");
  return `${negative ? "-" : ""}${integerPart}${trimmed ? `.${trimmed}` : ""}`;
}

export function calculateOverallPerformance(
  start: SnapshotPoint | null,
  end: SnapshotPoint | null,
  flows: ExternalFlow[],
): OverallPerformance {
  if (!start || !end || start.businessDate >= end.businessDate) {
    return {
      pnlMinor: 0,
      netExternalFlowMinor: 0,
      returnRate: null,
      quality: "insufficient",
    };
  }

  const deposits = sum(flows.filter((flow) => flow.type === "DEPOSIT").map((flow) => flow.amountMinor));
  const withdrawals = sum(flows.filter((flow) => flow.type === "WITHDRAWAL").map((flow) => flow.amountMinor));
  const netExternalFlowMinor = deposits - withdrawals;
  const pnlMinor = end.totalAssetsMinor - start.totalAssetsMinor - deposits + withdrawals;
  const returnRate = calculateModifiedDietzReturn(start, end, flows, pnlMinor);

  return {
    pnlMinor,
    netExternalFlowMinor,
    returnRate,
    quality: "exact",
  };
}

export function calculateModifiedDietzReturn(
  start: SnapshotPoint,
  end: SnapshotPoint,
  flows: ExternalFlow[],
  pnlMinor: number,
): number | null {
  const startMs = businessDateToMs(start.businessDate);
  const endMs = businessDateToMs(end.businessDate);
  const duration = endMs - startMs;
  if (duration <= 0) return null;

  let weightedFlows = 0;
  for (const flow of flows) {
    const flowMs = businessDateToMs(flow.businessDate);
    const weight = Math.min(1, Math.max(0, (endMs - flowMs) / duration));
    const signedAmount = flow.type === "DEPOSIT" ? flow.amountMinor : -flow.amountMinor;
    weightedFlows += signedAmount * weight;
  }

  const denominator = start.totalAssetsMinor + weightedFlows;
  if (denominator === 0) return null;
  return pnlMinor / denominator;
}

export function calculatePositionPerformance(input: PositionPeriodInput): PositionPerformance {
  if (!input.hasStartSnapshot && !input.hasEndSnapshot) {
    return {
      pnlMinor: 0,
      quality: "insufficient",
      qualityReason: "No boundary snapshot contains this security.",
    };
  }

  const pnlMinor =
    input.endValueMinor -
    input.startValueMinor -
    input.buysMinor +
    input.sellsMinor +
    input.incomeMinor -
    input.feesMinor -
    input.taxesMinor;

  const quantityChanged = input.startQuantityScaled !== input.endQuantityScaled;
  const boundaryExplained =
    input.hasStartSnapshot &&
    input.hasEndSnapshot &&
    (!quantityChanged || input.hasLinkedTradeEvents);
  const openedOrClosedWithEvents =
    input.hasLinkedTradeEvents && (input.hasStartSnapshot || input.hasEndSnapshot);

  if (boundaryExplained || openedOrClosedWithEvents) {
    return {
      pnlMinor,
      quality: "exact",
      qualityReason: "Boundary snapshots and linked security events are available.",
    };
  }

  return {
    pnlMinor,
    quality: "estimated",
    qualityReason: quantityChanged
      ? "The holding quantity changed without linked buy or sell events."
      : "One boundary snapshot is missing for this security.",
  };
}

export function currentUnrealizedPnl(marketValueMinor: number, costBasisMinor: number): number {
  return marketValueMinor - costBasisMinor;
}

export function businessDateToMs(value: string): number {
  const result = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(result)) throw new Error(`Invalid business date: ${value}`);
  return result;
}

export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
