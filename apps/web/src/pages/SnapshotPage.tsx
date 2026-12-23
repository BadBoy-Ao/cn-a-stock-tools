import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus, Save, Trash2 } from "lucide-react";
import { api, jsonBody } from "../api";
import { assetTypeLabels, formatMoney, todayInShanghai } from "../format";
import type { AssetType, InstrumentOption, SnapshotSummary } from "../types";

interface PositionDraft {
  id: string;
  code: string;
  name: string;
  assetType: Exclude<AssetType, "CASH">;
  primarySector: string;
  sectors: string;
  quantity: string;
  unitPrice: string;
  marketValue: string;
  costBasis: string;
}

interface SnapshotDetail {
  snapshot: SnapshotSummary & {
    positions: Array<{
      instrumentId: string;
      code: string;
      name: string;
      assetType: Exclude<AssetType, "CASH">;
      primarySector: string;
      quantityScaled: number;
      unitPriceScaled: number;
      marketValueMinor: number;
      costBasisMinor: number;
    }>;
  };
}

const emptyPosition = (): PositionDraft => ({
  id: createClientId(),
  code: "",
  name: "",
  assetType: "STOCK",
  primarySector: "",
  sectors: "",
  quantity: "",
  unitPrice: "",
  marketValue: "",
  costBasis: "",
});

export function SnapshotPage() {
  const queryClient = useQueryClient();
  const [businessDate, setBusinessDate] = useState(todayInShanghai());
  const [totalAssets, setTotalAssets] = useState("");
  const [cash, setCash] = useState("");
  const [notes, setNotes] = useState("");
  const [positions, setPositions] = useState<PositionDraft[]>([emptyPosition()]);
  const [message, setMessage] = useState("");

  const snapshots = useQuery({
    queryKey: ["snapshots"],
    queryFn: () => api<{ snapshots: SnapshotSummary[] }>("/api/v1/brokerage/snapshots"),
  });
  const instruments = useQuery({
    queryKey: ["instruments"],
    queryFn: () => api<{ instruments: InstrumentOption[] }>("/api/v1/brokerage/instruments"),
  });
  const sectors = useQuery({
    queryKey: ["sectors"],
    queryFn: () => api<{ sectors: Array<{ id: string; name: string }> }>("/api/v1/brokerage/sectors"),
  });
  const save = useMutation({
    mutationFn: () => api("/api/v1/brokerage/snapshots", {
      method: "POST",
      ...jsonBody({
        businessDate,
        totalAssets,
        cash,
        notes,
        source: "manual",
        positions: positions
          .filter((position) => position.code.trim())
          .map(({ id: _id, sectors: sectorText, ...position }) => ({
            ...position,
            sectors: sectorText.split(/[|;]/).map((value) => value.trim()).filter(Boolean),
          })),
      }),
    }),
    onSuccess: async () => {
      setMessage("快照已保存。");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["snapshots"] }),
        queryClient.invalidateQueries({ queryKey: ["analytics"] }),
        queryClient.invalidateQueries({ queryKey: ["instruments"] }),
        queryClient.invalidateQueries({ queryKey: ["sectors"] }),
      ]);
    },
  });

  const latest = snapshots.data?.snapshots.at(-1);
  const positionValue = useMemo(
    () => positions.reduce((total, position) => total + (Number(position.marketValue) || 0), 0),
    [positions],
  );
  const unassigned = (Number(totalAssets) || 0) - (Number(cash) || 0) - positionValue;

  function updatePosition(id: string, field: keyof PositionDraft, value: string) {
    setPositions((current) => current.map((position) => {
      if (position.id !== id) return position;
      const next = { ...position, [field]: value };
      if (field === "code") {
        const matched = instruments.data?.instruments.find((item) => item.code === value.trim());
        if (matched) {
          next.name = matched.name;
          next.assetType = matched.assetType === "CASH" ? "STOCK" : matched.assetType;
          next.primarySector = matched.primarySector;
        }
      }
      return next;
    }));
  }

  async function copyLatest() {
    if (!latest) return;
    const detail = await api<SnapshotDetail>("/api/v1/brokerage/snapshots/" + latest.businessDate);
    setTotalAssets((detail.snapshot.totalAssetsMinor / 100).toFixed(2));
    setCash((detail.snapshot.cashMinor / 100).toFixed(2));
    setNotes("");
    setPositions(detail.snapshot.positions.map((position) => ({
      id: createClientId(),
      code: position.code,
      name: position.name,
      assetType: position.assetType,
      primarySector: position.primarySector || "未分类",
      sectors: "",
      quantity: decimal(position.quantityScaled, 10_000, 4),
      unitPrice: decimal(position.unitPriceScaled, 10_000, 4),
      marketValue: decimal(position.marketValueMinor, 100, 2),
      costBasis: decimal(position.costBasisMinor, 100, 2),
    })));
    setMessage("已沿用 " + latest.businessDate + " 的持仓，请更新当日数据。");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    save.mutate();
  }

  return (
    <div className="page">
      <header className="page-heading heading-with-actions">
        <div>
          <h1>资产快照</h1>
          <p>一个交易日保留一份正式日终记录</p>
        </div>
        <button className="secondary-button" type="button" onClick={() => void copyLatest()} disabled={!latest}>
          <Copy size={17} />
          沿用上次持仓
        </button>
      </header>

      <form className="entry-form" onSubmit={submit}>
        <section className="form-section">
          <div className="section-heading">
            <div>
              <h2>账户余额</h2>
              <p>日期相同时会更正原快照</p>
            </div>
          </div>
          <div className="form-grid four-columns">
            <label className="field">
              <span>交易日</span>
              <input type="date" value={businessDate} onChange={(event) => setBusinessDate(event.target.value)} required />
            </label>
            <label className="field">
              <span>总资产</span>
              <input inputMode="decimal" value={totalAssets} onChange={(event) => setTotalAssets(event.target.value)} placeholder="0.00" required />
            </label>
            <label className="field">
              <span>现金余额</span>
              <input inputMode="decimal" value={cash} onChange={(event) => setCash(event.target.value)} placeholder="0.00" required />
            </label>
            <label className="field">
              <span>备注</span>
              <input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="可选" />
            </label>
          </div>
          <div className="reconciliation-line">
            <span>持仓市值 {formatMoney(Math.round(positionValue * 100))}</span>
            <span className={Math.abs(unassigned) < 0.01 ? "balanced" : "warning"}>
              未分配差额 {formatMoney(Math.round(unassigned * 100))}
            </span>
          </div>
        </section>

        <section className="form-section">
          <div className="section-heading">
            <div>
              <h2>持仓明细</h2>
              <p>股票、ETF 与基金按主板块归集</p>
            </div>
            <button className="secondary-button compact-button" type="button" onClick={() => setPositions((current) => [...current, emptyPosition()])}>
              <Plus size={16} />
              添加持仓
            </button>
          </div>

          <datalist id="sector-options">
            {sectors.data?.sectors.map((sector) => <option value={sector.name} key={sector.id} />)}
          </datalist>
          <div className="position-editor">
            {positions.map((position, index) => (
              <div className="position-row" key={position.id}>
                <div className="position-row-heading">
                  <strong>持仓 {index + 1}</strong>
                  <button
                    className="icon-button danger"
                    type="button"
                    onClick={() => setPositions((current) => current.length === 1 ? [emptyPosition()] : current.filter((item) => item.id !== position.id))}
                    title="删除持仓"
                    aria-label={"删除持仓 " + (index + 1)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
                <div className="position-fields">
                  <label className="field">
                    <span>证券代码</span>
                    <input value={position.code} onChange={(event) => updatePosition(position.id, "code", event.target.value)} placeholder="600000" />
                  </label>
                  <label className="field">
                    <span>名称</span>
                    <input value={position.name} onChange={(event) => updatePosition(position.id, "name", event.target.value)} placeholder="证券名称" />
                  </label>
                  <label className="field">
                    <span>类型</span>
                    <select value={position.assetType} onChange={(event) => updatePosition(position.id, "assetType", event.target.value)}>
                      <option value="STOCK">{assetTypeLabels.STOCK}</option>
                      <option value="ETF">{assetTypeLabels.ETF}</option>
                      <option value="FUND">{assetTypeLabels.FUND}</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>主板块</span>
                    <input list="sector-options" value={position.primarySector} onChange={(event) => updatePosition(position.id, "primarySector", event.target.value)} placeholder="例如：红利" />
                  </label>
                  <label className="field">
                    <span>数量</span>
                    <input inputMode="decimal" value={position.quantity} onChange={(event) => updatePosition(position.id, "quantity", event.target.value)} placeholder="0" />
                  </label>
                  <label className="field">
                    <span>单位价格</span>
                    <input inputMode="decimal" value={position.unitPrice} onChange={(event) => updatePosition(position.id, "unitPrice", event.target.value)} placeholder="0.0000" />
                  </label>
                  <label className="field">
                    <span>当前市值</span>
                    <input inputMode="decimal" value={position.marketValue} onChange={(event) => updatePosition(position.id, "marketValue", event.target.value)} placeholder="0.00" />
                  </label>
                  <label className="field">
                    <span>当前成本</span>
                    <input inputMode="decimal" value={position.costBasis} onChange={(event) => updatePosition(position.id, "costBasis", event.target.value)} placeholder="0.00" />
                  </label>
                  <label className="field span-two">
                    <span>其他标签</span>
                    <input value={position.sectors} onChange={(event) => updatePosition(position.id, "sectors", event.target.value)} placeholder="科技|核心仓" />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </section>

        <div className="form-actions">
          <div>
            {message && <p className="form-success">{message}</p>}
            {save.error && <p className="form-error">{save.error.message}</p>}
          </div>
          <button className="primary-button" disabled={save.isPending}>
            <Save size={17} />
            {save.isPending ? "保存中" : "保存快照"}
          </button>
        </div>
      </form>

      <section className="data-section">
        <div className="section-heading">
          <div>
            <h2>历史快照</h2>
            <p>{snapshots.data?.snapshots.length || 0} 个交易日</p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr><th>日期</th><th className="number">总资产</th><th className="number">现金</th><th className="number">持仓数</th><th>来源</th></tr>
            </thead>
            <tbody>
              {[...(snapshots.data?.snapshots || [])].reverse().map((snapshot) => (
                <tr key={snapshot.id}>
                  <td>{snapshot.businessDate}</td>
                  <td className="number">{formatMoney(snapshot.totalAssetsMinor)}</td>
                  <td className="number">{formatMoney(snapshot.cashMinor)}</td>
                  <td className="number">{snapshot.positionCount}</td>
                  <td>{snapshot.source === "csv" ? "CSV" : "手工"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function decimal(value: number, scale: number, digits: number): string {
  return (value / scale).toFixed(digits).replace(/\.?0+$/, "") || "0";
}

function createClientId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
