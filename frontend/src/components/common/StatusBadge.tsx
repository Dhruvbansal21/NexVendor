import React from 'react';

export type StatusType =
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'confirmed'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'draft'
  | 'active';

interface StatusBadgeProps {
  status: string;
  className?: string;
}

const statusConfig: Record<string, { label: string; bg: string; text: string; dot: string }> = {
  pending: { label: 'Pending', bg: 'bg-amber-50', text: 'text-amber-700 border-amber-200', dot: 'bg-amber-500' },
  verified: { label: 'Verified', bg: 'bg-emerald-50', text: 'text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  rejected: { label: 'Rejected', bg: 'bg-rose-50', text: 'text-rose-700 border-rose-200', dot: 'bg-rose-500' },
  confirmed: { label: 'Confirmed', bg: 'bg-sky-50', text: 'text-sky-700 border-sky-200', dot: 'bg-sky-500' },
  packed: { label: 'Packed', bg: 'bg-teal-50', text: 'text-teal-700 border-teal-200', dot: 'bg-teal-500' },
  shipped: { label: 'Shipped', bg: 'bg-brand-50', text: 'text-brand-700 border-brand-200', dot: 'bg-brand-500' },
  delivered: { label: 'Delivered', bg: 'bg-emerald-50', text: 'text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  cancelled: { label: 'Cancelled', bg: 'bg-rose-50', text: 'text-rose-700 border-rose-200', dot: 'bg-rose-500' },
  draft: { label: 'Draft', bg: 'bg-stone-100', text: 'text-stone-700 border-stone-200', dot: 'bg-stone-500' },
  active: { label: 'Active', bg: 'bg-teal-50', text: 'text-teal-700 border-teal-200', dot: 'bg-teal-500' },
  suspended: { label: 'Suspended', bg: 'bg-orange-50', text: 'text-orange-700 border-orange-200', dot: 'bg-orange-500' },
  pending_payment: { label: 'Awaiting payment', bg: 'bg-amber-50', text: 'text-amber-700 border-amber-200', dot: 'bg-amber-500' },
  processing: { label: 'Reserving stock', bg: 'bg-sky-50', text: 'text-sky-700 border-sky-200', dot: 'bg-sky-500' },
  payment_failed: { label: 'Payment failed', bg: 'bg-rose-50', text: 'text-rose-700 border-rose-200', dot: 'bg-rose-500' },
  paid: { label: 'Paid', bg: 'bg-emerald-50', text: 'text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  failed: { label: 'Failed', bg: 'bg-rose-50', text: 'text-rose-700 border-rose-200', dot: 'bg-rose-500' },
  refunded: { label: 'Refunded', bg: 'bg-violet-50', text: 'text-violet-700 border-violet-200', dot: 'bg-violet-500' },
  partially_refunded: { label: 'Partly refunded', bg: 'bg-violet-50', text: 'text-violet-700 border-violet-200', dot: 'bg-violet-500' },
  requested: { label: 'Return requested', bg: 'bg-amber-50', text: 'text-amber-700 border-amber-200', dot: 'bg-amber-500' },
  approved: { label: 'Approved', bg: 'bg-emerald-50', text: 'text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
  disputed: { label: 'In dispute', bg: 'bg-orange-50', text: 'text-orange-700 border-orange-200', dot: 'bg-orange-500' },
  resolved_refund: { label: 'Resolved: refund', bg: 'bg-violet-50', text: 'text-violet-700 border-violet-200', dot: 'bg-violet-500' },
  resolved_rejected: { label: 'Resolved: rejected', bg: 'bg-stone-100', text: 'text-stone-700 border-stone-200', dot: 'bg-stone-500' }
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, className = '' }) => {
  const normalized = (status || '').toLowerCase();
  const config = statusConfig[normalized] || {
    label: status,
    bg: 'bg-stone-50',
    text: 'text-stone-700 border-stone-200',
    dot: 'bg-stone-400'
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${config.bg} ${config.text} ${className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${config.dot}`} />
      {config.label}
    </span>
  );
};
