import { describe, expect, it } from "vitest";
import { parseLedgerCsv, parseSnapshotCsv, stringifyLedgerCsv, stringifySnapshotCsv } from "./brokerage-csv.js";

describe("brokerage CSV codec", () => {
  it("round-trips deterministic snapshot CSV with empty holdings and quoted Chinese text", () => {
    const snapshots = [
      {
        businessDate: "2026-01-01",
        totalAssets: "100000",
        cash: "100000",
        notes: "空仓, 等待\n下一次配置",
        source: "manual" as const,
        positions: [],
      },
      {
        businessDate: "2026-01-31",
        totalAssets: "112000",
        cash: "22000",
        notes: "月末快照",
        source: "migration" as const,
        positions: [{
          code: "600000",
          name: "浦发银行, A股",
          assetType: "STOCK" as const,
          primarySector: "银行",
          sectors: ["银行", "核心仓\n长期"],
          quantity: "1000",
          unitPrice: "90",
          marketValue: "90000",
          costBasis: "70000",
        }],
      },
    ];

    const csv = stringifySnapshotCsv(snapshots);
    expect(stringifySnapshotCsv(snapshots)).toBe(csv);
    const parsed = parseSnapshotCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rowCount).toBe(2);
    expect(parsed.snapshots).toEqual(snapshots);
  });

  it("round-trips ledger CSV with empty optional values and instrument metadata", () => {
    const records = [
      {
        input: {
          businessDate: "2026-01-15",
          type: "DEPOSIT" as const,
          amount: "5000",
          quantity: undefined,
          unitPrice: undefined,
          fee: "0",
          tax: "0",
          note: "追加, 资金\n工资结余",
        },
      },
      {
        input: {
          businessDate: "2026-01-20",
          type: "BUY" as const,
          instrumentCode: "600000",
          amount: "8000",
          quantity: "100",
          unitPrice: "80",
          fee: "5",
          tax: "0",
          note: "",
        },
        instrument: {
          code: "600000",
          name: "浦发银行",
          assetType: "STOCK" as const,
          primarySector: "银行",
          sectors: ["银行", "核心仓"],
        },
      },
    ];

    const csv = stringifyLedgerCsv(records);
    expect(stringifyLedgerCsv(records)).toBe(csv);
    const parsed = parseLedgerCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.ledgerEntries).toEqual(records.map((record) => record.input));
    expect(parsed.instruments).toEqual([records[1]?.instrument]);
  });
});
