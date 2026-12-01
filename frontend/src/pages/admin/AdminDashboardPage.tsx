import React from 'react';
import { Link } from 'react-router-dom';
import {
  Users,
  Store,
  Package,
  ClipboardList,
  IndianRupee,
  Clock,
  ArrowRight,
  ShieldCheck,
  Server,
  Percent,
  Lock,
  Landmark
} from 'lucide-react';
import { useGetAdminDashboardQuery, useGetAdminHealthQuery } from '../../api/dashboardApi';
import { ErrorState } from '../../components/common/ErrorState';
import { Sidebar } from '../../components/common/Sidebar';
import { StatCard } from '../../components/common/StatCard';
import { StatusBadge } from '../../components/common/StatusBadge';
import { formatPrice, formatDate } from '../../lib/formatters';

const SERVICE_LABELS: Record<string, { title: string; note: string }> = {
  auth: { title: 'Accounts & access', note: 'Sign-in and roles' },
  vendor: { title: 'Store verification', note: 'KYC and approvals' },
  catalogue: { title: 'Catalogue & stock', note: 'Listings and availability' },
  orders: { title: 'Orders & fulfilment', note: 'Checkout, returns' },
  payments: { title: 'Payments & payouts', note: 'Escrow and settlement' },
  notifications: { title: 'Notifications', note: 'In-app and email' }
};

export const AdminDashboardPage: React.FC = () => {
  const { data, isLoading, isError, error, refetch } = useGetAdminDashboardQuery();
  // Real service status (this panel used to be hard-coded "Operational")
  const { data: healthData, isError: healthFailed } = useGetAdminHealthQuery(undefined, { pollingInterval: 30000 });
  const health = healthData?.data;
  const downCount = health ? health.totalCount - health.healthyCount : 0;
  const dash = data?.data;

  return (
    <div className="flex flex-col md:flex-row min-h-[calc(100vh-4rem)]">
      <Sidebar type="admin" />

      <main className="flex-1 p-6 md:p-10 max-w-6xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-extrabold text-stone-900 tracking-tight">
              Admin Platform Overview
            </h1>
            <p className="text-xs text-stone-500 mt-1">
              Marketplace-wide numbers, gathered across every service
            </p>
          </div>

          <Link
            to="/admin/vendors"
            className="inline-flex items-center gap-2 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold rounded-xl transition shadow-sm active:scale-95 self-start sm:self-auto"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Review Pending Vendors</span>
          </Link>
        </div>

        {/* Pending Vendors Action Notice */}
        {(dash?.summary?.pendingVendors ?? 0) > 0 && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between shadow-sm">
            <div className="flex items-center gap-2.5">
              <Clock className="w-4 h-4 text-amber-600 flex-shrink-0" />
              <span>
                <strong>{dash?.summary?.pendingVendors} vendor(s)</strong> awaiting KYC verification.
              </span>
            </div>
            <Link
              to="/admin/vendors"
              className="text-xs font-bold text-amber-950 underline hover:text-amber-800"
            >
              Verify Now
            </Link>
          </div>
        )}

        {/* Top Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-8">
          <StatCard
            title="Total Revenue"
            value={formatPrice(dash?.summary?.totalRevenuePaise || 0)}
            subtitle="Platform gross"
            color="brand"
            icon={<IndianRupee className="w-4 h-4" />}
          />
          <StatCard
            title="Total Orders"
            value={dash?.summary?.totalOrders ?? 0}
            subtitle={`${dash?.orders?.orderStatusCounts?.confirmed ?? 0} confirmed · includes unpaid`}
            color="sky"
            icon={<ClipboardList className="w-4 h-4" />}
          />
          <StatCard
            title="Total Vendors"
            value={dash?.summary?.totalVendors ?? 0}
            subtitle={`${dash?.vendors?.pendingVendors ?? 0} pending`}
            color="amber"
            icon={<Store className="w-4 h-4" />}
          />
          <StatCard
            title="Total Products"
            value={dash?.summary?.totalProducts ?? 0}
            subtitle={`${dash?.catalogue?.activeProducts ?? 0} active`}
            color="teal"
            icon={<Package className="w-4 h-4" />}
          />
          <StatCard
            title="Total Users"
            value={dash?.summary?.totalUsers ?? 0}
            subtitle={`${dash?.users?.customersCount ?? 0} customers`}
            color="emerald"
            icon={<Users className="w-4 h-4" />}
          />
        </div>

        {isError && (
          <ErrorState
            title="Could not load the platform overview"
            message={(error as any)?.data?.error?.message || 'One of the services did not respond. Try again.'}
            onRetry={refetch}
          />
        )}

        {/* Money position (payments service) */}
        {dash?.payments && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
            <StatCard title="Platform Commission" value={formatPrice(dash.summary?.platformCommissionPaise ?? 0)} subtitle="Earned after refunds" color="emerald" icon={<Percent className="w-4 h-4" />} />
            <StatCard title="Held in Escrow" value={formatPrice(dash.summary?.escrowHeldPaise ?? 0)} subtitle="Delivered orders only release it" color="amber" icon={<Lock className="w-4 h-4" />} />
            <StatCard title="Paid to Vendors" value={formatPrice(dash.summary?.paidOutPaise ?? 0)} subtitle="Settled payouts" color="teal" icon={<Landmark className="w-4 h-4" />} />
          </div>
        )}

        {/* Service health panel */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
          <div className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm lg:col-span-1">
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-stone-100">
              <h2 className="text-sm font-bold text-stone-900 flex items-center gap-2">
                <Server className="w-4 h-4 text-brand-600" />
                <span>System health</span>
              </h2>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  !health
                    ? 'text-stone-600 bg-stone-50 border-stone-200'
                    : downCount === 0
                      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                      : 'text-rose-700 bg-rose-50 border-rose-200'
                }`}
              >
                {healthFailed ? 'Check failed' : !health ? 'Checking…' : downCount === 0 ? 'All systems normal' : `${downCount} service${downCount > 1 ? 's' : ''} down`}
              </span>
            </div>

            <div className="space-y-3 text-xs">
              {Object.entries(health?.services ?? {}).map(([key, svc]) => {
                const ok = svc.status === 'OK';
                const label = SERVICE_LABELS[key] ?? { title: key, note: '' };
                return (
                  <div key={key} className="p-3 bg-stone-50 rounded-xl border border-stone-100 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-stone-800">{label.title}</p>
                      <p className="text-[10px] text-stone-400">
                        {ok ? [label.note, svc.broker ? `broker ${svc.broker}` : null].filter(Boolean).join(' · ') : svc.error || 'Not responding'}
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${ok ? 'text-emerald-700 bg-emerald-100' : 'text-rose-700 bg-rose-100'}`}
                    >
                      {ok ? 'Operational' : 'Down'}
                    </span>
                  </div>
                );
              })}
              {!health && !healthFailed && <div className="h-24 rounded-xl bg-stone-100 animate-pulse" />}
            </div>
          </div>

          {/* Recent Orders in Platform */}
          <div className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm lg:col-span-2">
            <div className="flex items-center justify-between mb-4 pb-2 border-b border-stone-100">
              <div>
                <h2 className="text-sm font-bold text-stone-900">Recent Marketplace Orders</h2>
                <p className="text-xs text-stone-500">Global transaction stream across all vendors</p>
              </div>
              <Link
                to="/admin/orders"
                className="text-xs font-bold text-brand-600 hover:text-brand-700 flex items-center gap-1"
              >
                <span>View All</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {(!dash?.orders?.recentOrders || dash.orders.recentOrders.length === 0) ? (
              <div className="text-center py-8 text-xs text-stone-400">No orders recorded in system yet</div>
            ) : (
              <div className="divide-y divide-stone-100">
                {dash.orders.recentOrders.map((ord) => (
                  <div key={ord.id} className="py-3 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-mono font-bold text-stone-800">
                        Order #{ord.id.slice(-8).toUpperCase()}
                      </span>
                      <p className="text-[11px] text-stone-400 mt-0.5">
                        {formatDate(ord.createdAt)} • {ord.subOrders?.length || 0} sub-orders
                      </p>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-stone-900 block">
                        {formatPrice(ord.totalAmount)}
                      </span>
                      <StatusBadge status={ord.paymentStatus} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
