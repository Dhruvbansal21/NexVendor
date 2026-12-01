import React, { useState } from 'react';
import { Wallet, Lock, Hourglass, Landmark, Percent, Undo2, TriangleAlert, Save } from 'lucide-react';
import {
  useGetVendorEarningsQuery,
  useUpdatePayoutAccountMutation
} from '../../api/financeApi';
import { Sidebar } from '../../components/common/Sidebar';
import { StatCard } from '../../components/common/StatCard';
import { StatusBadge } from '../../components/common/StatusBadge';
import { formatPrice, formatDate } from '../../lib/formatters';
import { useAppDispatch } from '../../store';
import { addToast } from '../../store/toastSlice';

export const VendorEarningsPage: React.FC = () => {
  const dispatch = useAppDispatch();
  const { data, isLoading, isError, error } = useGetVendorEarningsQuery(undefined, { pollingInterval: 15000 });
  const notOnboarded = (error as any)?.status === 404;
  const [updateAccount, { isLoading: isSaving }] = useUpdatePayoutAccountMutation();
  const [account, setAccount] = useState('');

  const e = data?.data;

  const saveAccount = async (ev: React.FormEvent) => {
    ev.preventDefault();
    try {
      await updateAccount({ payoutAccountId: account.trim() }).unwrap();
      dispatch(addToast({ type: 'success', message: 'Payout account saved' }));
      setAccount('');
    } catch (err: any) {
      dispatch(addToast({ type: 'error', message: err.data?.error?.message || 'Could not save payout account' }));
    }
  };

  return (
    <div className="flex flex-col md:flex-row min-h-[calc(100vh-4rem)]">
      <Sidebar type="vendor" />
      <main className="flex-1 p-6 md:p-10 max-w-6xl">
        <div className="mb-8">
          <h1 className="text-2xl font-extrabold text-stone-900 tracking-tight">Earnings and Payouts</h1>
          <p className="text-xs text-stone-500 mt-1 max-w-2xl">
            Customer money is held in escrow until the order is delivered and the hold window passes. The
            platform keeps its commission and the rest is paid out in scheduled settlement runs.
          </p>
        </div>

        {isError && (
          <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            {notOnboarded
              ? 'Finish store onboarding to see earnings.'
              : (error as any)?.data?.error?.message || 'Earnings could not be loaded right now. Please try again shortly.'}
          </div>
        )}

        {isLoading ? (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-28 bg-white rounded-3xl border border-stone-200" />
            ))}
          </div>
        ) : (
          e && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
                <StatCard title="Held in escrow" value={formatPrice(e.heldInEscrowPaise)} subtitle="Awaiting delivery" icon={<Lock className="w-5 h-5" />} color="amber" />
                <StatCard title="Available for payout" value={formatPrice(e.availableForPayoutPaise)} subtitle="Delivered and past the hold window" icon={<Hourglass className="w-5 h-5" />} color="sky" />
                <StatCard title="Paid out to you" value={formatPrice(e.paidOutPaise)} subtitle="Lifetime transfers" icon={<Landmark className="w-5 h-5" />} color="emerald" />
                <StatCard title="Platform commission" value={formatPrice(e.commissionPaidPaise)} subtitle={`Your rate is ${e.commissionPct}%`} icon={<Percent className="w-5 h-5" />} color="brand" />
                <StatCard title="Refunded to customers" value={formatPrice(e.refundedPaise)} subtitle="Before payout, netted automatically" icon={<Undo2 className="w-5 h-5" />} color="teal" />
                <StatCard
                  title="Owed back to platform"
                  value={formatPrice(e.outstandingAdjustmentsPaise)}
                  subtitle="Refunds after a payout; deducted from your next one"
                  icon={<TriangleAlert className="w-5 h-5" />}
                  color={e.outstandingAdjustmentsPaise > 0 ? 'amber' : 'teal'}
                />
              </div>

              <form onSubmit={saveAccount} className="bg-white rounded-3xl border border-stone-200/80 p-6 mb-8 shadow-sm">
                <h2 className="text-sm font-extrabold text-stone-900 flex items-center gap-2 mb-1">
                  <Wallet className="w-4 h-4 text-brand-600" /> Payout account
                </h2>
                <p className="text-[11px] text-stone-500 mb-4">
                  Connected account id at the payment provider (Stripe Connect <code>acct_…</code> or Razorpay Route).
                  Current: <strong className="font-mono">{e.payoutAccountId || 'not set (demo account is used)'}</strong>
                </p>
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    value={account}
                    onChange={(ev) => setAccount(ev.target.value)}
                    placeholder="acct_1234567890"
                    minLength={3}
                    required
                    className="flex-1 px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 outline-none"
                  />
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold active:scale-95 transition disabled:opacity-50"
                  >
                    <Save className="w-4 h-4" /> Save
                  </button>
                </div>
              </form>

              <div className="bg-white rounded-3xl border border-stone-200/80 overflow-hidden shadow-sm">
                <div className="px-6 py-4 border-b border-stone-100">
                  <h2 className="text-sm font-extrabold text-stone-900">Payout history</h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-[10px] uppercase tracking-wider text-stone-400 bg-stone-50/60">
                        <th className="py-3 px-4">Period end</th>
                        <th className="py-3 px-4 text-right">Gross</th>
                        <th className="py-3 px-4 text-right">Commission</th>
                        <th className="py-3 px-4 text-right">Refunds</th>
                        <th className="py-3 px-4 text-right">Adjustments</th>
                        <th className="py-3 px-4 text-right">Net</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">Transfer</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 tabular-nums">
                      {e.recentPayouts.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-stone-400">
                            No payouts yet. Deliver orders to start the settlement clock.
                          </td>
                        </tr>
                      ) : (
                        e.recentPayouts.map((p) => (
                          <tr key={p.id} className="hover:bg-stone-50/60">
                            <td className="py-3 px-4 text-stone-600">{formatDate(p.periodEnd)}</td>
                            <td className="py-3 px-4 text-right">{formatPrice(p.grossAmount)}</td>
                            <td className="py-3 px-4 text-right text-stone-500">−{formatPrice(p.commission)}</td>
                            <td className="py-3 px-4 text-right text-stone-500">−{formatPrice(p.refunds)}</td>
                            <td className="py-3 px-4 text-right text-stone-500">−{formatPrice(p.adjustments)}</td>
                            <td className="py-3 px-4 text-right font-extrabold text-stone-900">{formatPrice(p.netAmount)}</td>
                            <td className="py-3 px-4">
                              <StatusBadge status={p.status} />
                            </td>
                            <td className="py-3 px-4 font-mono text-[10px] text-stone-500">{p.transferId || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )
        )}
      </main>
    </div>
  );
};
