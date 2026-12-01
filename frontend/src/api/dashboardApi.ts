import { baseApi } from './baseApi';
import type { Order } from './orderApi';

export interface CustomerDashboardData {
  totalOrders: number;
  activeOrders: number;
  recentOrders: Order[];
}

export interface VendorDashboardData {
  storeName: string | null;
  status: 'pending' | 'verified' | 'rejected' | 'suspended' | 'not_onboarded';
  rejectionReason?: string;
  totalProducts: number;
  productStats?: { total: number; active: number; draft: number; outOfStock: number };
  suspensionReason?: string | null;
  earnings?: {
    heldInEscrowPaise: number;
    availableForPayoutPaise: number;
    paidOutPaise: number;
    outstandingAdjustmentsPaise: number;
  } | null;
  totalSalesPaise: number;
  totalSubOrders: number;
  pendingOrders: number;
  recentOrders: Array<{
    orderId: string;
    subOrderId: string;
    subtotal: number;
    status: string;
    createdAt: string;
  }>;
}

export interface AdminDashboardData {
  users: {
    totalUsers: number;
    customersCount: number;
    vendorsCount: number;
    adminsCount: number;
  };
  vendors: {
    totalVendors: number;
    pendingVendors: number;
    verifiedVendors: number;
    rejectedVendors: number;
  };
  catalogue: {
    totalProducts: number;
    activeProducts: number;
    draftProducts: number;
    outOfStockProducts: number;
    categoriesCount: number;
  };
  orders: {
    totalOrders: number;
    totalSubOrders: number;
    totalRevenuePaise: number;
    statusCounts: Record<string, number>;
    orderStatusCounts?: Record<string, number>;
    recentOrders: Order[];
  };
  payments?: Record<string, unknown> | null;
  summary: {
    totalUsers: number;
    totalVendors: number;
    pendingVendors: number;
    totalProducts: number;
    totalOrders: number;
    totalRevenuePaise: number;
    platformCommissionPaise?: number;
    escrowHeldPaise?: number;
    paidOutPaise?: number;
  };
}

export interface ServiceHealth {
  status: string;
  service?: string;
  uptime?: number;
  db?: string;
  broker?: string;
  error?: string;
}

export interface SystemHealth {
  healthyCount: number;
  totalCount: number;
  checkedAt: string;
  services: Record<string, ServiceHealth>;
}

export const dashboardApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getCustomerDashboard: builder.query<{ data: CustomerDashboardData }, void>({
      query: () => '/dashboard/customer',
      providesTags: ['Dashboard']
    }),
    getVendorDashboard: builder.query<{ data: VendorDashboardData }, void>({
      query: () => '/dashboard/vendor',
      providesTags: ['Dashboard']
    }),
    getAdminDashboard: builder.query<{ data: AdminDashboardData }, void>({
      query: () => '/dashboard/admin',
      providesTags: ['Dashboard']
    }),
    getAdminHealth: builder.query<{ data: SystemHealth }, void>({
      query: () => '/dashboard/health'
    })
  })
});

export const {
  useGetCustomerDashboardQuery,
  useGetVendorDashboardQuery,
  useGetAdminDashboardQuery,
  useGetAdminHealthQuery
} = dashboardApi;
