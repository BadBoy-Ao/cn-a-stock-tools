import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FileSpreadsheet, Upload } from "lucide-react";
import { api } from "../api";

interface ImportResult {
  dryRun?: boolean;
  importId?: string;
  kind: "snapshot" | "ledger";
  rowCount: number;
  preview?: Record<string, string>[];
  errors: Array<{ row: number; message: string }>;
}

const templates = {
  snapshot: [
    "business_date,total_assets,cash,code,name,asset_type,primary_sector,sectors,quantity,unit_price,market_value,cost_basis,notes",
    "2026-07-21,200000.00,20000.00,510300,沪深300ETF,ETF,宽基,核心仓,10000,4.1230,41230.00,39000.00,",
  ].join("\n"),
  ledger: [
    "business_date,type,code,amount,quantity,unit_price,fee,tax,note",
    "2026-07-21,BUY,510300,10000.00,2425,4.1230,5.00,0.00,加仓",
  ].join("\n"),
};

export function ImportPage() {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<"snapshot" | "ledger">("snapshot");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const preview = useMutation({
    mutationFn: () => upload(true),
    onSuccess: setResult,
  });
  const commit = useMutation({
    mutationFn: () => upload(false),
    onSuccess: async (value) => {
      setResult(value);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["snapshots"] }),
        queryClient.invalidateQueries({ queryKey: ["ledger"] }),
        queryClient.invalidateQueries({ queryKey: ["analytics"] }),
        queryClient.invalidateQueries({ queryKey: ["instruments"] }),
        queryClient.invalidateQueries({ queryKey: ["sectors"] }),
      ]);
    },
  });

  async function upload(dryRun: boolean) {
    if (!file) throw new Error("请选择 CSV 文件。");
    const form = new FormData();
    form.append("kind", kind);
    form.append("dryRun", String(dryRun));
    form.append("file", file);
    return api<ImportResult>("/api/v1/brokerage/imports", { method: "POST", body: form });
  }

  function downloadTemplate() {
    const blob = new Blob(["\ufeff" + templates[kind]], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = kind === "snapshot" ? "snapshot-template.csv" : "ledger-template.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const columns = result?.preview?.[0] ? Object.keys(result.preview[0]) : [];
  const hasErrors = Boolean(result?.errors.length);

  return (
    <div className="page">
      <header className="page-heading heading-with-actions">
        <div>
          <h1>CSV 导入</h1>
          <p>预览校验通过后再写入账本</p>
        </div>
        <button className="secondary-button" type="button" onClick={downloadTemplate}>
          <Download size={17} />
          下载模板
        </button>
      </header>

      <section className="import-surface">
        <div className="segmented-control import-kind" aria-label="导入数据类型">
          <button className={kind === "snapshot" ? "active" : ""} onClick={() => { setKind("snapshot"); setResult(null); }}>资产快照</button>
          <button className={kind === "ledger" ? "active" : ""} onClick={() => { setKind("ledger"); setResult(null); }}>资金与交易</button>
        </div>
        <label className={"file-drop " + (file ? "has-file" : "")}>
          <FileSpreadsheet size={26} />
          <strong>{file ? file.name : "选择 CSV 文件"}</strong>
          <span>{file ? formatBytes(file.size) : "UTF-8 编码，支持中英文字段名"}</span>
          <input type="file" accept=".csv,text/csv" onChange={(event) => { setFile(event.target.files?.[0] || null); setResult(null); }} />
        </label>
        <div className="import-actions">
          <button className="secondary-button" type="button" disabled={!file || preview.isPending} onClick={() => preview.mutate()}>
            <Upload size={17} />
            {preview.isPending ? "校验中" : "预览校验"}
          </button>
          <button className="primary-button" type="button" disabled={!file || !result || hasErrors || commit.isPending || Boolean(result.importId)} onClick={() => commit.mutate()}>
            <CheckCircle2 size={17} />
            {commit.isPending ? "导入中" : "确认导入"}
          </button>
        </div>
        {(preview.error || commit.error) && <p className="form-error">{(preview.error || commit.error)?.message}</p>}
      </section>

      {result && (
        <section className="data-section">
          <div className="section-heading">
            <div>
              <h2>{result.importId ? "导入完成" : "校验结果"}</h2>
              <p>{result.rowCount} 行 · {result.errors.length} 个错误</p>
            </div>
            {result.importId && <span className="success-chip"><CheckCircle2 size={15} /> 已写入</span>}
          </div>

          {result.errors.length > 0 && (
            <div className="import-errors">
              {result.errors.map((error, index) => (
                <div key={index}><strong>{error.row ? "第 " + error.row + " 行" : "文件"}</strong><span>{error.message}</span></div>
              ))}
            </div>
          )}

          {result.preview && result.preview.length > 0 && (
            <div className="table-scroll">
              <table className="data-table preview-table">
                <thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
                <tbody>
                  {result.preview.map((row, index) => (
                    <tr key={index}>{columns.map((column) => <td key={column}>{row[column] || "—"}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function formatBytes(value: number): string {
  if (value < 1024) return value + " B";
  if (value < 1024 * 1024) return Math.round(value / 1024) + " KB";
  return (value / 1024 / 1024).toFixed(1) + " MB";
}
