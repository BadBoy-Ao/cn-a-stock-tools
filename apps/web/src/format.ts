import type { AssetType, CalculationQuality } from "./types";

const moneyFormatter = new Intl.NumberFormat("zh-CN", {
  style: "currency",
  currency: "CNY",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatMoney(minor: number): string {
  return moneyFormatter.format(minor / 100);
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("zh-CN", {
    style: "percent",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatQuantity(scaled: number | null | undefined): string {
  if (scaled === null || scaled === undefined) return "—";
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 4 }).format(scaled / 10_000);
}

export function formatPrice(scaled: number | null | undefined): string {
  if (scaled === null || scaled === undefined) return "—";
  return new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(scaled / 10_000);
}

export const assetTypeLabels: Record<AssetType, string> = {
  STOCK: "股票",
  ETF: "ETF",
  FUND: "基金",
  CASH: "现金",
};

export const qualityLabels: Record<CalculationQuality, string> = {
  exact: "精确",
  estimated: "估算",
  insufficient: "数据不足",
};

export function todayInShanghai(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
