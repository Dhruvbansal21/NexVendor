import React from 'react';
import { Link } from 'react-router-dom';
import {
  Package,
  IndianRupee,
  Clock,
  ClipboardList,
  ArrowRight,
  Plus,
  Lock,
  Landmark,
  Wallet,
  ShieldAlert,
  XCircle
} from 'lucide-react';
import { useGetVendorDashboardQuery } from '../../api/dashboardApi';
import { useGetMyProductsQuery } from '../../api/catalogueApi';
import { Sidebar } from '../../components/common/Sidebar';
import { StatCard } from '../../components/common/StatCard';
import { StatusBadge } from '../../components/common/StatusBadge';
import { ErrorState } from '../../components/common/ErrorState';
import { formatPrice, formatDate } from '../../lib/formatters';
import { FALLBACK_PRODUCT_IMAGE } from '../../lib/productOptions';

export const VendorDashboardPage: React.FC = () => {
  const { data, isLoading, isError, error, refetch } = useGetVendorDashboardQuery();
  // Newest first, so a product you just added is the first thing you see here
  const { data: latest } = useGetMyProductsQuery({ page: 1, limit: 5 });
  const dashboard = data?.data;
  const stats = dashboard?.productStats;
  const latestProducts = latest?.data ?? [];

  return (
    <div className="flex flex-col md:flex-row min-h-[calc(100vh-4rem)]">
      <Sidebar type="vendor" />

      <main className="flex-1 p-6 md:p-10 max-w-6xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-extrabold text-stone-900 tracking-tight">Vendor Dashboard</h1>
            <p className="text-xs text-stone-500 mt-1">
              {dashboard?.storeName ? `${dashboard.storeName}: ` : ''}store performance, product inventory and customer orders
            </p>
          </div>

          <Link
            to="/vendor/products"
            className="inline-flex items-center gap-2 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-xl transition shadow-sm active:scale-95 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            <span>Manage Products</span>
          </Link>
        </div>

        {isError && (
          <ErrorState
            title="Could not load your dashboard"
            message={(error as any)?.data?.error?.message || 'Some services did not respond. Try again.'}
            onRetry={refetch}
          />
        )}

        {dashboard?.status === 'not_onboarded' && (
          <div className="mb-6 p-4 rounded-2xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-center justify-between">
            <span>
              <strong className="font-bold">Set up your store first.</strong> Submit your store details and KYC document to start selling.
            </span>
            <Link to="/vendor/onboarding" className="font-bold underline">
              Start onboarding
            </Link>
          </div>
        )}

        {dashboard?.status === 'pending' && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between">
            <div>
              <strong className="font-bold block">Store Verification Pending</strong>
              <p className="text-amber-800 text-[11px] mt-0.5">Admin review is currently pending. Your products remain saved as drafts.</p>
            </div>
            <Link to="/vendor/onboarding" className="text-xs font-bold text-amber-900 underline">
              View KYC Status
            </Link>
          </div>
        )}

        {dashboard?.status === 'rejected' && (
          <div className="mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <XCircle className="w-4 h-4 text-rose-600 flex-shrink-0 mt-0.5" />
              <div>
                <strong className="font-bold block">Application Rejected</strong>
                <p className="text-rose-800 text-[11px] mt-0.5">{dashboard.rejectionReason || 'Your documents did not meet the criteria.'}</p>
              </div>
            </div>
            <Link to="/vendor/onboarding" className="text-xs font-bold underline whitespace-nowrap">
              Re-apply
            </Link>
          </div>
        )}

        {dashboard?.status === 'suspended' && (
          <div className="mb-6 p-4 rounded-2xl bg-orange-50 border border-orange-200 text-xs text-orange-900 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-orange-600 flex-shrink-0 mt-0.5" />
            <div>
              <strong className="font-bold block">Store Suspended</strong>
              <p className="text-orange-800 text-[11px] mt-0.5">
                Your products are hidden from the marketplace and payouts are on hold.
                {dashboard.suspensionReason ? ` Reason: ${dashboard.suspensionReason}.` : ''} Your held earnings are safe.
              </p>
            </div>
          </div>
        )}

        {/* Stat Cards Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-5">
          <StatCard
            title="Total Sales"
            value={formatPrice(dashboard?.totalSalesPaise || 0)}
            subtitle="Cancelled sub-orders excluded"
            color="brand"
            icon={<IndianRupee className="w-5 h-5" />}
          />
          <StatCard
            title="Your Products"
            value={dashboard?.totalProducts ?? 0}
            subtitle={stats ? `${stats.active} live · ${stats.draft} draft · ${stats.outOfStock} out of stock` : 'In your inventory'}
            color="teal"
            icon={<Package className="w-5 h-5" />}
          />
          <StatCard
            title="Pending Orders"
            value={dashboard?.pendingOrders ?? 0}
            subtitle="Awaiting fulfillment"
            color="amber"
            icon={<Clock className="w-5 h-5" />}
          />
          <StatCard
            title="Sub-Orders"
            value={dashboard?.totalSubOrders ?? 0}
            subtitle="Excluding cancelled"
            color="emerald"
            icon={<ClipboardList className="w-5 h-5" />}
          />
        </div>

        {dashboard?.earnings && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 mb-8">
            <StatCard title="Held in escrow" value={formatPrice(dashboard.earnings.heldInEscrowPaise)} subtitle="Until delivery + hold window" color="amber" icon={<Lock className="w-5 h-5" />} />
            <StatCard title="Available for payout" value={formatPrice(dashboard.earnings.availableForPayoutPaise)} subtitle="Next settlement run" color="sky" icon={<Wallet className="w-5 h-5" />} />
            <StatCard title="Paid out" value={formatPrice(dashboard.earnings.paidOutPaise)} subtitle="Lifetime transfers" color="emerald" icon={<Landmark className="w-5 h-5" />} />
          </div>
        )}

        {/* Latest products */}
        <div className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm mb-8">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-stone-100">
            <div>
              <h2 className="text-sm font-bold text-stone-900">Latest products</h2>
              <p className="text-xs text-stone-500">Your most recently added items</p>
            </div>
            <Link to="/vendor/products" className="text-xs font-bold text-brand-600 hover:text-brand-700 flex items-center gap-1">
              <span>View All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {latestProducts.length === 0 ? (
            <div className="text-center py-8 text-xs text-stone-500">
              No products yet.{' '}
              <Link to="/vendor/products" className="font-bold text-brand-600 underline">
                Add your first product
              </Link>
            </div>
          ) : (
            <div className="divide-y divide-stone-100">
              {latestProducts.map((p) => (
                <div key={p.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={p.imageUrl}
                      alt={p.title}
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = FALLBACK_PRODUCT_IMAGE;
                      }}
                      className="w-10 h-10 rounded-lg object-cover bg-stone-100 border border-stone-100 flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <span className="font-bold text-stone-900 block truncate">{p.title}</span>
                      <span className="text-[11px] text-stone-400">
                        {p.stock} in stock · added {formatDate(p.createdAt)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 flex-shrink-0">
                    <span className="font-bold text-stone-900">{formatPrice(p.price)}</span>
                    <StatusBadge status={p.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Orders Preview */}
        <div className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm mb-8">
          <div className="flex items-center justify-between mb-4 pb-3 border-b border-stone-100">
            <div>
              <h2 className="text-sm font-bold text-stone-900">Recent Customer Sub-Orders</h2>
              <p className="text-xs text-stone-500">Orders containing items from your store</p>
            </div>
            <Link to="/vendor/orders" className="text-xs font-bold text-brand-600 hover:text-brand-700 flex items-center gap-1">
              <span>View All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {isLoading ? (
            <div className="h-16 rounded-xl bg-stone-100 animate-pulse" />
          ) : !dashboard?.recentOrders || dashboard.recentOrders.length === 0 ? (
            <div className="text-center py-8 text-xs text-stone-500">No orders received yet. Items purchased by customers will appear here.</div>
          ) : (
            <div className="divide-y divide-stone-100">
              {dashboard.recentOrders.map((ord) => (
                <div key={ord.subOrderId} className="py-3 flex items-center justify-between text-xs">
                  <div>
                    <span className="font-mono font-bold text-stone-800">Sub-Order #{ord.subOrderId.slice(-6).toUpperCase()}</span>
                    <p className="text-[11px] text-stone-400 mt-0.5">{formatDate(ord.createdAt)}</p>
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="font-bold text-stone-900">{formatPrice(ord.subtotal)}</span>
                    <StatusBadge status={ord.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
