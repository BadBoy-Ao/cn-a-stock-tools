import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Scale,
  Wallet,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api";
import { assetTypeLabels, formatMoney, formatPercent, qualityLabels } from "../format";
import type { AnalyticsResponse, CalculationQuality, GroupAnalytics } from "../types";

const chartColors = ["#0f766e", "#2563eb", "#d97706", "#c2415d", "#7c3aed"];

export function DashboardPage() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [allocationMode, setAllocationMode] = useState<"account" | "invested">("account");
  const [expandedSectors, setExpandedSectors] = useState<Set<string>>(new Set());
  const analytics = useQuery({
    queryKey: ["analytics", from, to],
    queryFn: () => {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      return api<AnalyticsResponse>("/api/v1/brokerage/analytics" + (params.size ? "?" + params : ""));
    },
  });

  const data = analytics.data;
  const chartData = useMemo(
    () => (data?.snapshots || []).map((snapshot) => ({
      date: snapshot.businessDate.slice(5),
      fullDate: snapshot.businessDate,
      total: snapshot.totalAssetsMinor / 100,
      cash: snapshot.cashMinor / 100,
    })),
    [data?.snapshots],
  );

  function toggleSector(name: string) {
    setExpandedSectors((current) => {
      const next = new Set(current);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  return (
    <div className="page">
      <header className="page-heading heading-with-actions">
        <div>
          <h1>招商证券资产总览</h1>
          <p>账户、板块与持仓的统一盈亏口径</p>
        </div>
        <div className="date-range" aria-label="分析区间">
          <label>
            <span>开始</span>
            <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <span className="range-arrow">至</span>
          <label>
            <span>结束</span>
            <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
        </div>
      </header>

      {analytics.isLoading && <PageSkeleton />}
      {analytics.error && <ErrorNotice message={analytics.error.message} />}
      {data && (
        <>
          <div className="comparison-line">
            <CalendarRange size={16} />
            <span>实际比较日期</span>
            <strong>{data.actualFrom || "—"} 至 {data.actualTo || "—"}</strong>
            <QualityBadge quality={data.status} />
          </div>

          {data.overall ? (
            <section className="summary-band" aria-label="账户摘要">
              <SummaryMetric label="期末总资产" value={formatMoney(data.overall.endAssetsMinor)} icon={<Wallet size={18} />} />
              <SummaryMetric
                label="区间盈亏"
                value={signedMoney(data.overall.pnlMinor)}
                tone={data.overall.pnlMinor >= 0 ? "positive" : "negative"}
                icon={data.overall.pnlMinor >= 0 ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />}
              />
              <SummaryMetric label="收益率" value={formatPercent(data.overall.returnRate)} icon={<Scale size={18} />} />
              <SummaryMetric label="净入金" value={signedMoney(data.overall.netExternalFlowMinor)} icon={<ArrowDownRight size={18} />} />
            </section>
          ) : (
            <EmptyAnalytics message={data.message} />
          )}

          <div className="dashboard-grid">
            <section className="data-section chart-section">
              <div className="section-heading">
                <div>
                  <h2>资产轨迹</h2>
                  <p>{chartData.length} 个日终快照</p>
                </div>
                <div className="chart-legend" aria-label="图表图例">
                  <span><i style={{ background: "#0f766e" }} />总资产</span>
                  <span><i style={{ background: "#2563eb" }} />现金</span>
                </div>
              </div>
              {chartData.length > 0 ? (
                <div className="chart-frame" aria-label="总资产和现金趋势图">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData} margin={{ top: 12, right: 10, left: 4, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="#dce4e7" strokeDasharray="3 4" />
                      <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fill: "#63717a", fontSize: 12 }} />
                      <YAxis
                        tickLine={false}
                        axisLine={false}
                        width={72}
                        tick={{ fill: "#63717a", fontSize: 12 }}
                        tickFormatter={(value) => compactCurrency(Number(value))}
                      />
                      <Tooltip
                        labelFormatter={(_, payload) => payload?.[0]?.payload?.fullDate || ""}
                        formatter={(value, name) => [formatMoney(Number(value) * 100), name === "total" ? "总资产" : "现金"]}
                        contentStyle={{ borderRadius: 6, border: "1px solid #ccd7dc", boxShadow: "none" }}
                      />
                      <Line type="monotone" dataKey="total" stroke="#0f766e" strokeWidth={2.4} dot={{ r: 2.5 }} activeDot={{ r: 4 }} />
                      <Line type="monotone" dataKey="cash" stroke="#2563eb" strokeWidth={1.8} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <InlineEmpty text="尚无资产快照" />
              )}
            </section>

            <section className="data-section allocation-section">
              <div className="section-heading">
                <div>
                  <h2>资产类型配比</h2>
                  <p>{allocationMode === "account" ? "占账户总资产" : "占已投资资产"}</p>
                </div>
                <div className="segmented-control" aria-label="配比口径">
                  <button className={allocationMode === "account" ? "active" : ""} onClick={() => setAllocationMode("account")}>含现金</button>
                  <button className={allocationMode === "invested" ? "active" : ""} onClick={() => setAllocationMode("invested")}>仅投资</button>
                </div>
              </div>
              <div className="allocation-list">
                {data.assetTypes.map((group, index) => {
                  const weight = allocationMode === "account" ? group.accountWeight : group.investedWeight;
                  return (
                    <div className="allocation-row" key={group.key}>
                      <div className="allocation-label">
                        <span className="color-swatch" style={{ background: chartColors[index % chartColors.length] }} />
                        <strong>{assetTypeLabels[group.key as keyof typeof assetTypeLabels] || group.key}</strong>
                        <span>{formatMoney(group.endValueMinor)}</span>
                      </div>
                      <div className="allocation-track" aria-label={formatPercent(weight)}>
                        <span style={{ transform: `scaleX(${Math.max(0, Math.min(1, weight))})`, background: chartColors[index % chartColors.length] }} />
                      </div>
                      <span className="allocation-value">{formatPercent(weight)}</span>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          <section className="data-section">
            <div className="section-heading">
              <div>
                <h2>板块与持仓</h2>
                <p>主板块用于归集，避免多标签重复计算</p>
              </div>
            </div>
            {data.sectors.length ? (
              <div className="table-scroll">
                <table className="data-table hierarchy-table">
                  <thead>
                    <tr>
                      <th>板块 / 标的</th>
                      <th>资产类型</th>
                      <th className="number">当前市值</th>
                      <th className="number">账户占比</th>
                      <th className="number">持仓浮盈亏</th>
                      <th className="number">区间贡献</th>
                      <th>质量</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.sectors.map((sector) => {
                      const expanded = expandedSectors.has(sector.key);
                      const children = data.instruments.filter((item) => item.primarySector === sector.key);
                      return [
                        <tr className="group-row" key={sector.key}>
                          <td>
                            <button className="disclosure-button" onClick={() => toggleSector(sector.key)} aria-expanded={expanded}>
                              {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                              <strong>{sector.key}</strong>
                              <span>{sector.itemCount} 项</span>
                            </button>
                          </td>
                          <td>板块</td>
                          <td className="number">{formatMoney(sector.endValueMinor)}</td>
                          <td className="number">{formatPercent(sector.accountWeight)}</td>
                          <td className={moneyClass(sector.currentUnrealizedPnlMinor)}>{signedMoney(sector.currentUnrealizedPnlMinor)}</td>
                          <td className={moneyClass(sector.periodPnlMinor)}>{signedMoney(sector.periodPnlMinor)}</td>
                          <td><QualityBadge quality={sector.quality} /></td>
                        </tr>,
                        ...(expanded
                          ? children.map((item) => (
                              <tr className="child-row" key={item.instrumentId}>
                                <td>
                                  <div className="instrument-cell">
                                    <strong>{item.name}</strong>
                                    <span>{item.code}</span>
                                  </div>
                                </td>
                                <td>{assetTypeLabels[item.assetType]}</td>
                                <td className="number">{formatMoney(item.endValueMinor)}</td>
                                <td className="number">{formatPercent(item.accountWeight)}</td>
                                <td className={moneyClass(item.currentUnrealizedPnlMinor)}>{signedMoney(item.currentUnrealizedPnlMinor)}</td>
                                <td className={moneyClass(item.periodPnlMinor)}>{signedMoney(item.periodPnlMinor)}</td>
                                <td><QualityBadge quality={item.quality} title={item.qualityReason} /></td>
                              </tr>
                            ))
                          : []),
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <InlineEmpty text="录入持仓快照后，这里会按板块展开到具体标的" />
            )}
          </section>

          <section className="data-section cashflow-section">
            <div className="section-heading">
              <div>
                <h2>区间资金收支</h2>
                <p>与投资盈亏分开统计</p>
              </div>
            </div>
            <div className="flow-grid">
              {([
                ["DEPOSIT", "入金"],
                ["WITHDRAWAL", "出金"],
                ["DIVIDEND", "分红"],
                ["INTEREST", "利息"],
                ["FEE", "手续费"],
                ["TAX", "税费"],
              ] as const).map(([key, label]) => (
                <div className="flow-item" key={key}>
                  <span>{label}</span>
                  <strong>{formatMoney(data.cashFlows[key] || 0)}</strong>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function SummaryMetric({ label, value, icon, tone = "" }: { label: string; value: string; icon: React.ReactNode; tone?: string }) {
  return (
    <div className="summary-metric">
      <span className="metric-icon">{icon}</span>
      <div>
        <span>{label}</span>
        <strong className={tone}>{value}</strong>
      </div>
    </div>
  );
}

function QualityBadge({ quality, title }: { quality: CalculationQuality; title?: string }) {
  const Icon = quality === "exact" ? CircleCheck : AlertTriangle;
  return (
    <span className={"quality-badge " + quality} title={title || qualityLabels[quality]}>
      <Icon size={13} />
      {qualityLabels[quality]}
    </span>
  );
}

function EmptyAnalytics({ message }: { message?: string }) {
  return (
    <section className="empty-state-block">
      <CalendarRange size={24} />
      <div>
        <h2>等待第二个资产快照</h2>
        <p>{message || "录入两个不同日期的快照后即可计算区间盈亏。"}</p>
      </div>
      <Link className="primary-button" to="/snapshots"><PlusCircleIcon />录入快照</Link>
    </section>
  );
}

function PlusCircleIcon() {
  return <span aria-hidden="true">+</span>;
}

function ErrorNotice({ message }: { message: string }) {
  return <div className="notice error"><AlertTriangle size={18} />{message}</div>;
}

function InlineEmpty({ text }: { text: string }) {
  return <div className="inline-empty">{text}</div>;
}

function PageSkeleton() {
  return (
    <div className="page-skeleton" aria-label="正在加载">
      <span />
      <span />
      <span />
    </div>
  );
}

function signedMoney(value: number): string {
  if (value === 0) return formatMoney(0);
  return (value > 0 ? "+" : "") + formatMoney(value);
}

function moneyClass(value: number): string {
  return "number " + (value > 0 ? "positive" : value < 0 ? "negative" : "");
}

function compactCurrency(value: number): string {
  if (Math.abs(value) >= 10_000) return "¥" + (value / 10_000).toFixed(0) + "万";
  return "¥" + value.toFixed(0);
}
