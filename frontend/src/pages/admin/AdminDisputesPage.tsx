import React from 'react';
import { Gavel } from 'lucide-react';
import { useGetDisputesQuery, useResolveDisputeMutation } from '../../api/financeApi';
import { Sidebar } from '../../components/common/Sidebar';
import { StatusBadge } from '../../components/common/StatusBadge';
import { EmptyState } from '../../components/common/EmptyState';
import { ErrorState } from '../../components/common/ErrorState';
import { formatPrice, formatDate } from '../../lib/formatters';
import { useAppDispatch } from '../../store';
import { addToast } from '../../store/toastSlice';

export const AdminDisputesPage: React.FC = () => {
  const dispatch = useAppDispatch();
  const { data, isLoading, isError, error, refetch } = useGetDisputesQuery(undefined, { pollingInterval: 10000 });
  const [resolve, { isLoading: isResolving }] = useResolveDisputeMutation();
  const disputes = data?.data ?? [];

  const decide = async (id: string, decision: 'refund' | 'reject') => {
    const note = window.prompt(decision === 'refund' ? 'Note for the record (optional):' : 'Reason for rejecting the dispute:') ?? '';
    if (decision === 'reject' && !note) return;
    try {
      await resolve({ id, decision, note }).unwrap();
      dispatch(addToast({ type: 'success', message: decision === 'refund' ? 'Customer refunded. Vendor payout will be adjusted.' : 'Dispute rejected.' }));
    } catch (err: any) {
      dispatch(addToast({ type: 'error', message: err.data?.error?.message || 'Could not resolve dispute' }));
    }
  };

  return (
    <div className="flex flex-col md:flex-row min-h-[calc(100vh-4rem)]">
      <Sidebar type="admin" />
      <main className="flex-1 p-6 md:p-10 max-w-5xl">
        <div className="mb-8">
          <h1 className="text-2xl font-extrabold text-stone-900 tracking-tight">Disputes</h1>
          <p className="text-xs text-stone-500 mt-1 max-w-2xl">
            Customers can escalate a rejected return. A refund decision flows through the same pipeline as an approved
            return, and is deducted from the vendor's earnings or next payout.
          </p>
        </div>

        {isError ? (
          <ErrorState
            title="Could not load disputes"
            message={(error as any)?.data?.error?.message || 'The order service did not respond. Try again.'}
            onRetry={refetch}
          />
        ) : isLoading ? (
          <div className="h-40 bg-white rounded-3xl border border-stone-200 animate-pulse" />
        ) : disputes.length === 0 ? (
          <EmptyState title="No open disputes" description="Escalated returns show up here for a final decision." />
        ) : (
          <div className="space-y-4">
            {disputes.map((d) => (
              <div key={d.id} className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-stone-100 text-xs">
                  <div className="flex gap-6">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-stone-400 block">Order</span>
                      <span className="font-mono font-bold">#{d.orderId.slice(-6).toUpperCase()}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-stone-400 block">Opened</span>
                      <span>{formatDate(d.createdAt)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-stone-400 block">In dispute</span>
                      <span className="font-extrabold text-brand-600">{formatPrice(d.amount)}</span>
                    </div>
                  </div>
                  <StatusBadge status={d.status} />
                </div>
                <div className="grid sm:grid-cols-3 gap-3 py-4 text-xs">
                  <p className="bg-stone-50 border border-stone-100 rounded-xl p-3">
                    <strong className="block text-[10px] uppercase text-stone-400 mb-1">Customer return reason</strong>
                    {d.reason}
                  </p>
                  <p className="bg-rose-50 border border-rose-100 rounded-xl p-3">
                    <strong className="block text-[10px] uppercase text-rose-400 mb-1">Vendor rejected</strong>
                    {d.vendorNote || '—'}
                  </p>
                  <p className="bg-orange-50 border border-orange-100 rounded-xl p-3">
                    <strong className="block text-[10px] uppercase text-orange-400 mb-1">Customer dispute</strong>
                    {d.disputeReason}
                  </p>
                </div>
                {d.status === 'disputed' && (
                  <div className="flex justify-end gap-2">
                    <button
                      disabled={isResolving}
                      onClick={() => decide(d.id, 'reject')}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-stone-100 hover:bg-stone-200 text-stone-700 transition"
                    >
                      Side with vendor
                    </button>
                    <button
                      disabled={isResolving}
                      onClick={() => decide(d.id, 'refund')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-brand-600 hover:bg-brand-700 text-white active:scale-95 transition"
                    >
                      <Gavel className="w-3.5 h-3.5" /> Refund the customer
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
};
