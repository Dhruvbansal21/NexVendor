import React, { useState } from 'react';
import { Play, ShieldCheck, ShieldAlert, Banknote, Lock, Percent, Undo2, Scale } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import {
  useGetAllPayoutsQuery,
  useGetAnalyticsQuery,
  useGetSettlementSummaryQuery,
  useLazyReconcileQuery,
  useRunPayoutsMutation
} from '../../api/financeApi';
import { useGetVendorsQuery } from '../../api/vendorApi';
import { Sidebar } from '../../components/common/Sidebar';
import { StatCard } from '../../components/common/StatCard';
import { StatusBadge } from '../../components/common/StatusBadge';
import { formatPrice, formatDate } from '../../lib/formatters';
import { useAppDispatch } from '../../store';
import { addToast } from '../../store/toastSlice';

export const AdminPayoutsPage: React.FC = () => {
  const dispatch = useAppDispatch();
  const { data: summary } = useGetSettlementSummaryQuery();
  const { data: payouts } = useGetAllPayoutsQuery();
  const { data: analytics } = useGetAnalyticsQuery(30);
  // Show store names instead of raw ids
  const { data: vendorsData } = useGetVendorsQuery({ limit: 50 });
  const storeName = new Map((vendorsData?.data ?? []).map((v) => [v.id, v.storeName]));
  const [runPayouts, { isLoading: isRunning }] = useRunPayoutsMutation();
  const [reconcile, { data: recon, isFetching: isReconciling }] = useLazyReconcileQuery();
  const [includeHold, setIncludeHold] = useState(false);

  const s = summary?.data;
  const rows = payouts?.data ?? [];
  const series = (analytics?.data.series ?? []).map((p) => ({
    date: p.date.slice(5),
    GMV: p.gmv / 100,
    Commission: p.commission / 100,
    Refunds: p.refunds / 100
  }));

  const handleRun = async () => {
    try {
      // A fresh Idempotency-Key per deliberate click; a double-click/retry of the SAME click can never pay twice.
      const res = await runPayouts({
        idempotencyKey: crypto.randomUUID(),
        until: includeHold ? new Date(Date.now() + 30 * 86_400_000).toISOString() : undefined
      }).unwrap();
      dispatch(
        addToast({
          type: 'success',
          message: `${res.data.payoutsCreated} payout(s) processed, ${formatPrice(res.data.totalNetPaise)} transferred`
        })
      );
    } catch (err: any) {
      dispatch(addToast({ type: 'error', message: err.data?.error?.message || 'Payout run failed' }));
    }
  };

  return (
    <div className="flex flex-col md:flex-row min-h-[calc(100vh-4rem)]">
      <Sidebar type="admin" />
      <main className="flex-1 p-6 md:p-10 max-w-6xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-extrabold text-stone-900 tracking-tight">Settlements and Payouts</h1>
            <p className="text-xs text-stone-500 mt-1 max-w-xl">
              Escrow ledger, commission earned and vendor payouts. Settlement runs are idempotent and also run on a
              schedule.
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <button
              onClick={handleRun}
              disabled={isRunning}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-xl transition shadow-sm active:scale-95 disabled:opacity-50"
            >
              <Play className="w-4 h-4" />
              <span>{isRunning ? 'Running…' : 'Run payouts now'}</span>
            </button>
            <label className="flex items-center gap-2 text-[11px] text-stone-500 cursor-pointer">
              <input type="checkbox" checked={includeHold} onChange={(e) => setIncludeHold(e.target.checked)} />
              Demo: ignore the 7-day hold window
            </label>
          </div>
        </div>

        {s && (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
            <StatCard title="Net revenue (GMV)" value={formatPrice(s.netRevenuePaise)} subtitle={`${formatPrice(s.capturedPaise)} captured`} icon={<Banknote className="w-5 h-5" />} color="brand" />
            <StatCard title="Platform commission" value={formatPrice(s.platformCommissionPaise)} subtitle="After commission handed back on refunds" icon={<Percent className="w-5 h-5" />} color="emerald" />
            <StatCard title="Held in escrow" value={formatPrice(s.escrowHeldPaise)} subtitle="Not yet delivered" icon={<Lock className="w-5 h-5" />} color="amber" />
            <StatCard title="Ready to pay out" value={formatPrice(s.releasablePaise)} subtitle="Delivered, hold window passed" icon={<Banknote className="w-5 h-5" />} color="sky" />
            <StatCard title="Paid to vendors" value={formatPrice(s.paidOutPaise)} icon={<Banknote className="w-5 h-5" />} color="teal" />
            <StatCard title="Refunded" value={formatPrice(s.refundedPaise)} subtitle={`Open vendor debts ${formatPrice(s.outstandingAdjustmentsPaise)}`} icon={<Undo2 className="w-5 h-5" />} color="amber" />
          </div>
        )}

        <section className="bg-white rounded-3xl border border-stone-200/80 p-6 mb-8 shadow-sm" aria-label="Revenue chart">
          <h2 className="text-sm font-extrabold text-stone-900 mb-4">Last 30 days (₹)</h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="gmv" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#bb5130" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#bb5130" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#78716c' }} />
                <YAxis tick={{ fontSize: 10, fill: '#78716c' }} width={56} />
                <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid #e7e5e4', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area type="monotone" dataKey="GMV" stroke="#bb5130" fill="url(#gmv)" strokeWidth={2} />
                <Area type="monotone" dataKey="Commission" stroke="#0f766e" fill="none" strokeWidth={2} />
                <Area type="monotone" dataKey="Refunds" stroke="#7c3aed" fill="none" strokeWidth={2} strokeDasharray="4 3" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-white rounded-3xl border border-stone-200/80 p-6 mb-8 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-sm font-extrabold text-stone-900">Reconciliation</h2>
              <p className="text-[11px] text-stone-500">Proves no money was created or lost between capture, escrow, refunds and payouts.</p>
            </div>
            <button
              onClick={() => reconcile()}
              disabled={isReconciling}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-stone-900 text-white hover:bg-stone-700 active:scale-95 transition disabled:opacity-50"
            >
              <Scale className="w-4 h-4" /> {isReconciling ? 'Checking…' : 'Reconcile books'}
            </button>
          </div>
          {recon && (
            <div className="mt-4 space-y-2">
              <div
                className={`flex items-center gap-2 text-xs font-bold px-3 py-2 rounded-xl ${
                  recon.data.balanced ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'
                }`}
              >
                {recon.data.balanced ? <ShieldCheck className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                {recon.data.balanced ? 'Books balance' : 'Discrepancy detected'}
              </div>
              {recon.data.checks.map((c) => (
                <div key={c.name} className="flex items-center justify-between text-xs px-3 py-2 rounded-xl bg-stone-50 border border-stone-100">
                  <span className="text-stone-700">{c.name}</span>
                  <span className={c.passed ? 'font-bold text-emerald-700' : 'font-bold text-rose-700'}>{c.passed ? 'PASS' : 'FAIL'}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white rounded-3xl border border-stone-200/80 overflow-hidden shadow-sm">
          <div className="px-6 py-4 border-b border-stone-100">
            <h2 className="text-sm font-extrabold text-stone-900">Payout runs</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-stone-400 bg-stone-50/60">
                  <th className="py-3 px-4">Vendor</th>
                  <th className="py-3 px-4">Run</th>
                  <th className="py-3 px-4 text-right">Gross</th>
                  <th className="py-3 px-4 text-right">Commission</th>
                  <th className="py-3 px-4 text-right">Refunds</th>
                  <th className="py-3 px-4 text-right">Adjust.</th>
                  <th className="py-3 px-4 text-right">Net</th>
                  <th className="py-3 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 tabular-nums">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-stone-400">
                      No payouts yet.
                    </td>
                  </tr>
                ) : (
                  rows.map((p) => (
                    <tr key={p.id} className="hover:bg-stone-50/60">
                      <td className="py-3 px-4">
                        <span className="font-semibold text-stone-800 block">{storeName.get(p.vendorId || '') ?? 'Unknown store'}</span>
                        <span className="font-mono text-[10px] text-stone-400">{(p.vendorId || '').slice(-6).toUpperCase()}</span>
                      </td>
                      <td className="py-3 px-4 text-stone-600">{formatDate(p.paidAt || p.periodEnd)}</td>
                      <td className="py-3 px-4 text-right">{formatPrice(p.grossAmount)}</td>
                      <td className="py-3 px-4 text-right text-stone-500">{formatPrice(p.commission)}</td>
                      <td className="py-3 px-4 text-right text-stone-500">{formatPrice(p.refunds)}</td>
                      <td className="py-3 px-4 text-right text-stone-500">{formatPrice(p.adjustments)}</td>
                      <td className="py-3 px-4 text-right font-extrabold">{formatPrice(p.netAmount)}</td>
                      <td className="py-3 px-4">
                        <StatusBadge status={p.status} />
                        {p.failureReason && <p className="text-[10px] text-rose-600 mt-1 max-w-[180px] truncate" title={p.failureReason}>{p.failureReason}</p>}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
};
