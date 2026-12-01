import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationProps {
  page: number;
  limit: number;
  total: number;
  onPageChange: (page: number) => void;
  noun?: string;
}

/** Prev/Next controls with a "Showing 11–20 of 56" summary. Renders nothing when everything fits on one page. */
export const Pagination: React.FC<PaginationProps> = ({ page, limit, total, onPageChange, noun = 'items' }) => {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  if (total <= limit) return null;

  const from = (page - 1) * limit + 1;
  const to = Math.min(page * limit, total);
  const btn =
    'inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 transition disabled:opacity-40 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-brand-500';

  return (
    <nav className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-stone-500" aria-label="Pagination">
      <span>
        Showing <strong className="text-stone-800">{from}–{to}</strong> of <strong className="text-stone-800">{total}</strong> {noun}
      </span>
      <div className="flex items-center gap-2">
        <button className={btn} disabled={page <= 1} onClick={() => onPageChange(page - 1)} aria-label="Previous page">
          <ChevronLeft className="w-3.5 h-3.5" /> Prev
        </button>
        <span className="tabular-nums">
          Page {page} / {totalPages}
        </span>
        <button className={btn} disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} aria-label="Next page">
          Next <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </nav>
  );
};
