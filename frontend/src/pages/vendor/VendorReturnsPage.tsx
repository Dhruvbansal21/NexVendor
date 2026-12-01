import React from 'react';
import { Check, X } from 'lucide-react';
import { useGetVendorReturnsQuery, useDecideReturnMutation } from '../../api/financeApi';
import { Sidebar } from '../../components/common/Sidebar';
import { StatusBadge } from '../../components/common/StatusBadge';
import { EmptyState } from '../../components/common/EmptyState';
import { ErrorState } from '../../components/common/ErrorState';
import { formatPrice, formatDate } from '../../lib/formatters';
import { useAppDispatch } from '../../store';
import { addToast } from '../../store/toastSlice';

export const VendorReturnsPage: React.FC = () => {
  const dispatch = useAppDispatch();
  const { data, isLoading, isError, error, refetch } = useGetVendorReturnsQuery(undefined, { pollingInterval: 10000 });
  const [decide, { isLoading: isDeciding }] = useDecideReturnMutation();
  const returns = data?.data ?? [];

  const act = async (id: string, decision: 'approve' | 'reject') => {
    const note = decision === 'reject' ? window.prompt('Tell the customer why the return is rejected:') : '';
    if (decision === 'reject' && !note) return;
    try {
      await decide({ id, decision, note: note || '' }).unwrap();
      dispatch(
        addToast({
          type: 'success',
          message: decision === 'approve' ? 'Approved. The customer is being refunded automatically.' : 'Return rejected. The customer may open a dispute.'
        })
      );
    } catch (err: any) {
      dispatch(addToast({ type: 'error', message: err.data?.error?.message || 'Could not update return' }));
    }
  };

  return (
    <div className="flex flex-col md:flex-row min-h-[calc(100vh-4rem)]">
      <Sidebar type="vendor" />
      <main className="flex-1 p-6 md:p-10 max-w-5xl">
        <div className="mb-8">
          <h1 className="text-2xl font-extrabold text-stone-900 tracking-tight">Returns</h1>
          <p className="text-xs text-stone-500 mt-1 max-w-2xl">
            Approving a return refunds the customer automatically. If the payout for that order was already sent,
            your share of the refund is deducted from your next payout.
          </p>
        </div>

        {isError ? (
          <ErrorState
            title="Could not load return requests"
            message={(error as any)?.data?.error?.message || 'The order service did not respond. Try again.'}
            onRetry={refetch}
          />
        ) : isLoading ? (
          <div className="h-40 bg-white rounded-3xl border border-stone-200 animate-pulse" />
        ) : returns.length === 0 ? (
          <EmptyState title="No return requests" description="Return requests from customers will appear here." />
        ) : (
          <div className="space-y-4">
            {returns.map((r) => (
              <div key={r.id} className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-stone-100 text-xs">
                  <div className="flex gap-6">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-stone-400 block">Order</span>
                      <span className="font-mono font-bold">#{r.orderId.slice(-6).toUpperCase()}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-stone-400 block">Requested</span>
                      <span>{formatDate(r.createdAt)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-stone-400 block">Refund value</span>
                      <span className="font-extrabold text-brand-600">{formatPrice(r.amount)}</span>
                    </div>
                  </div>
                  <StatusBadge status={r.status} />
                </div>
                <ul className="py-3 text-xs text-stone-700 space-y-1">
                  {r.items.map((i) => (
                    <li key={i.productId}>
                      {i.qty}× {i.title}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-stone-600 bg-stone-50 rounded-xl p-3 border border-stone-100">“{r.reason}”</p>
                {r.disputeReason && (
                  <p className="mt-2 text-xs text-orange-800 bg-orange-50 rounded-xl p-3 border border-orange-100">
                    Customer dispute: {r.disputeReason}
                  </p>
                )}
                {r.status === 'requested' && (
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      disabled={isDeciding}
                      onClick={() => act(r.id, 'reject')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 transition"
                    >
                      <X className="w-3.5 h-3.5" /> Reject
                    </button>
                    <button
                      disabled={isDeciding}
                      onClick={() => act(r.id, 'approve')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95 transition"
                    >
                      <Check className="w-3.5 h-3.5" /> Approve and refund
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
