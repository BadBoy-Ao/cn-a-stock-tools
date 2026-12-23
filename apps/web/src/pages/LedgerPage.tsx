import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpFromLine, Plus, Save, Trash2 } from "lucide-react";
import { api, jsonBody } from "../api";
import { formatMoney, formatPrice, formatQuantity, todayInShanghai } from "../format";
import type { InstrumentOption, LedgerEntry } from "../types";

const entryTypes = [
  ["DEPOSIT", "入金"],
  ["WITHDRAWAL", "出金"],
  ["BUY", "买入"],
  ["SELL", "卖出"],
  ["DIVIDEND", "分红"],
  ["INTEREST", "利息"],
  ["FEE", "手续费"],
  ["TAX", "税费"],
  ["ADJUSTMENT", "调整"],
] as const;

const labels = Object.fromEntries(entryTypes);

export function LedgerPage() {
  const queryClient = useQueryClient();
  const [businessDate, setBusinessDate] = useState(todayInShanghai());
  const [type, setType] = useState("DEPOSIT");
  const [instrumentCode, setInstrumentCode] = useState("");
  const [amount, setAmount] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [fee, setFee] = useState("");
  const [tax, setTax] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");

  const instruments = useQuery({
    queryKey: ["instruments"],
    queryFn: () => api<{ instruments: InstrumentOption[] }>("/api/v1/brokerage/instruments"),
  });
  const ledger = useQuery({
    queryKey: ["ledger"],
    queryFn: () => api<{ entries: LedgerEntry[] }>("/api/v1/brokerage/ledger?limit=500"),
  });
  const save = useMutation({
    mutationFn: () => api("/api/v1/brokerage/ledger", {
      method: "POST",
      ...jsonBody({
        businessDate,
        type,
        instrumentCode: instrumentCode || undefined,
        amount,
        quantity: quantity || undefined,
        unitPrice: unitPrice || undefined,
        fee: fee || "0",
        tax: tax || "0",
        note,
      }),
    }),
    onSuccess: async () => {
      setAmount("");
      setQuantity("");
      setUnitPrice("");
      setFee("");
      setTax("");
      setNote("");
      setMessage("流水已记录。");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ledger"] }),
        queryClient.invalidateQueries({ queryKey: ["analytics"] }),
      ]);
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api("/api/v1/brokerage/ledger/" + id, { method: "DELETE" }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ledger"] }),
        queryClient.invalidateQueries({ queryKey: ["analytics"] }),
      ]);
    },
  });

  const positionLinked = ["BUY", "SELL", "DIVIDEND"].includes(type);

  function submit(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    save.mutate();
  }

  return (
    <div className="page">
      <header className="page-heading">
        <h1>资金与交易</h1>
        <p>现金收支与标的调仓分别记录</p>
      </header>

      <form className="entry-form compact-entry" onSubmit={submit}>
        <section className="form-section">
          <div className="section-heading">
            <div><h2>新增流水</h2><p>买卖金额使用成交总额，费用单独填写</p></div>
          </div>
          <div className="form-grid four-columns">
            <label className="field">
              <span>日期</span>
              <input type="date" value={businessDate} onChange={(event) => setBusinessDate(event.target.value)} required />
            </label>
            <label className="field">
              <span>类型</span>
              <select value={type} onChange={(event) => setType(event.target.value)}>
                {entryTypes.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
              </select>
            </label>
            <label className="field">
              <span>关联标的</span>
              <select value={instrumentCode} onChange={(event) => setInstrumentCode(event.target.value)} required={positionLinked}>
                <option value="">账户级</option>
                {instruments.data?.instruments.map((item) => <option value={item.code} key={item.id}>{item.code} · {item.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>金额</span>
              <input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" required />
            </label>
            <label className="field">
              <span>数量</span>
              <input inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="可选" />
            </label>
            <label className="field">
              <span>单位价格</span>
              <input inputMode="decimal" value={unitPrice} onChange={(event) => setUnitPrice(event.target.value)} placeholder="可选" />
            </label>
            <label className="field">
              <span>手续费</span>
              <input inputMode="decimal" value={fee} onChange={(event) => setFee(event.target.value)} placeholder="0.00" />
            </label>
            <label className="field">
              <span>税费</span>
              <input inputMode="decimal" value={tax} onChange={(event) => setTax(event.target.value)} placeholder="0.00" />
            </label>
            <label className="field span-four">
              <span>备注</span>
              <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="可选" />
            </label>
          </div>
        </section>
        <div className="form-actions">
          <div>
            {message && <p className="form-success">{message}</p>}
            {save.error && <p className="form-error">{save.error.message}</p>}
          </div>
          <button className="primary-button" disabled={save.isPending}>
            <Save size={17} />{save.isPending ? "保存中" : "记录流水"}
          </button>
        </div>
      </form>

      <section className="data-section">
        <div className="section-heading">
          <div><h2>流水记录</h2><p>{ledger.data?.entries.length || 0} 条</p></div>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr><th>日期</th><th>类型</th><th>标的</th><th className="number">金额</th><th className="number">数量</th><th className="number">价格</th><th className="number">费用</th><th>备注</th><th><span className="sr-only">操作</span></th></tr>
            </thead>
            <tbody>
              {ledger.data?.entries.map((entry) => (
                <tr key={entry.id}>
                  <td>{entry.businessDate}</td>
                  <td>
                    <span className={"entry-type " + entry.type.toLowerCase()}>
                      {entry.type === "DEPOSIT" ? <ArrowDownToLine size={14} /> : entry.type === "WITHDRAWAL" ? <ArrowUpFromLine size={14} /> : <Plus size={14} />}
                      {labels[entry.type] || entry.type}
                    </span>
                  </td>
                  <td>{entry.instrumentCode ? entry.instrumentCode + " · " + entry.instrumentName : "账户级"}</td>
                  <td className="number">{formatMoney(entry.amountMinor)}</td>
                  <td className="number">{formatQuantity(entry.quantityScaled)}</td>
                  <td className="number">{formatPrice(entry.unitPriceScaled)}</td>
                  <td className="number">{formatMoney(entry.feeMinor + entry.taxMinor)}</td>
                  <td>{entry.note || "—"}</td>
                  <td>
                    <button className="icon-button danger" type="button" onClick={() => remove.mutate(entry.id)} title="删除流水" aria-label="删除流水">
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
