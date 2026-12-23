export type CalculationQuality = "exact" | "estimated" | "insufficient";
export type AssetType = "STOCK" | "ETF" | "FUND" | "CASH";

export interface SnapshotSummary {
  id: string;
  businessDate: string;
  capturedAt: string;
  totalAssetsMinor: number;
  cashMinor: number;
  notes: string;
  source: string;
  positionCount: number;
}

export interface InstrumentAnalytics {
  instrumentId: string;
  code: string;
  name: string;
  assetType: AssetType;
  primarySector: string;
  startValueMinor: number;
  endValueMinor: number;
  costBasisMinor: number;
  quantityScaled: number;
  currentUnrealizedPnlMinor: number;
  periodPnlMinor: number;
  quality: CalculationQuality;
  qualityReason: string;
  accountWeight: number;
}

export interface GroupAnalytics {
  key: string;
  endValueMinor: number;
  costBasisMinor: number;
  currentUnrealizedPnlMinor: number;
  periodPnlMinor: number;
  quality: CalculationQuality;
  accountWeight: number;
  investedWeight: number;
  itemCount: number;
}

export interface AnalyticsResponse {
  status: CalculationQuality;
  actualFrom: string | null;
  actualTo: string | null;
  message?: string;
  snapshots: SnapshotSummary[];
  overall: null | {
    pnlMinor: number;
    netExternalFlowMinor: number;
    returnRate: number | null;
    quality: CalculationQuality;
    startAssetsMinor: number;
    endAssetsMinor: number;
    endCashMinor: number;
    investedMinor: number;
  };
  instruments: InstrumentAnalytics[];
  sectors: GroupAnalytics[];
  assetTypes: GroupAnalytics[];
  cashFlows: Record<string, number>;
}

export interface InstrumentOption {
  id: string;
  code: string;
  name: string;
  assetType: AssetType;
  primarySector: string;
}

export interface LedgerEntry {
  id: string;
  businessDate: string;
  type: string;
  instrumentId: string | null;
  instrumentCode: string | null;
  instrumentName: string | null;
  amountMinor: number;
  quantityScaled: number | null;
  unitPriceScaled: number | null;
  feeMinor: number;
  taxMinor: number;
  note: string;
  createdAt: string;
}
