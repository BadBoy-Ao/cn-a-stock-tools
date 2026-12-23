import { describe, expect, it } from "vitest";
import {
  calculateOverallPerformance,
  calculatePositionPerformance,
  parseMoneyToMinor,
  parsePriceToScaled,
  parseQuantityToScaled,
  scaledToDecimal,
} from "./finance.js";

describe("scaled decimal values", () => {
  it("parses and formats money without floating point drift", () => {
    expect(parseMoneyToMinor("1,234.56")).toBe(123456);
    expect(parseMoneyToMinor("0.005")).toBe(1);
    expect(scaledToDecimal(-123456, 100)).toBe("-1234.56");
    expect(parseQuantityToScaled("12.3456")).toBe(123456);
    expect(parsePriceToScaled("3.14159")).toBe(31416);
  });
});

describe("overall performance", () => {
  it("excludes deposits and withdrawals from profit", () => {
    const result = calculateOverallPerformance(
      { businessDate: "2026-01-01", totalAssetsMinor: 1_000_000 },
      { businessDate: "2026-01-31", totalAssetsMinor: 1_250_000 },
      [
        { businessDate: "2026-01-10", type: "DEPOSIT", amountMinor: 200_000 },
        { businessDate: "2026-01-20", type: "WITHDRAWAL", amountMinor: 20_000 },
      ],
    );

    expect(result.pnlMinor).toBe(70_000);
    expect(result.netExternalFlowMinor).toBe(180_000);
    expect(result.returnRate).toBeGreaterThan(0);
    expect(result.quality).toBe("exact");
  });

  it("refuses a report without two ordered boundary snapshots", () => {
    const result = calculateOverallPerformance(
      { businessDate: "2026-01-01", totalAssetsMinor: 1_000_000 },
      null,
      [],
    );
    expect(result.quality).toBe("insufficient");
    expect(result.returnRate).toBeNull();
  });
});

describe("position performance", () => {
  it("accounts for trading, income, fees, and tax", () => {
    const result = calculatePositionPerformance({
      instrumentId: "600000",
      startValueMinor: 100_000,
      endValueMinor: 160_000,
      startQuantityScaled: 100 * 10_000,
      endQuantityScaled: 150 * 10_000,
      buysMinor: 50_000,
      sellsMinor: 0,
      incomeMinor: 2_000,
      feesMinor: 500,
      taxesMinor: 100,
      hasLinkedTradeEvents: true,
      hasStartSnapshot: true,
      hasEndSnapshot: true,
    });

    expect(result.pnlMinor).toBe(11_400);
    expect(result.quality).toBe("exact");
  });

  it("marks quantity changes without trades as estimated", () => {
    const result = calculatePositionPerformance({
      instrumentId: "510300",
      startValueMinor: 100_000,
      endValueMinor: 120_000,
      startQuantityScaled: 100 * 10_000,
      endQuantityScaled: 120 * 10_000,
      buysMinor: 0,
      sellsMinor: 0,
      incomeMinor: 0,
      feesMinor: 0,
      taxesMinor: 0,
      hasLinkedTradeEvents: false,
      hasStartSnapshot: true,
      hasEndSnapshot: true,
    });

    expect(result.quality).toBe("estimated");
  });
});
