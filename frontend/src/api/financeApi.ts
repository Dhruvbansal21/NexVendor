import { baseApi } from './baseApi';

/* ----------------------------- types ----------------------------- */
export interface VendorEarnings {
  lifetimeGrossPaise: number;
  commissionPaidPaise: number;
  refundedPaise: number;
  heldInEscrowPaise: number;
  availableForPayoutPaise: number;
  paidOutPaise: number;
  outstandingAdjustmentsPaise: number;
  commissionPct: number;
  payoutAccountId: string | null;
  recentPayouts: Payout[];
}

export interface Payout {
  id: string;
  vendorId?: string;
  grossAmount: number;
  commission: number;
  refunds: number;
  commissionReversed?: number;
  adjustments: number;
  netAmount: number;
  status: 'processing' | 'paid' | 'failed';
  transferId: string | null;
  failureReason?: string | null;
  periodEnd: string;
  paidAt: string | null;
}

export interface SettlementSummary {
  capturedPaise: number;
  refundedPaise: number;
  netRevenuePaise: number;
  platformCommissionPaise: number;
  escrowHeldPaise: number;
  releasablePaise: number;
  paidOutPaise: number;
  outstandingAdjustmentsPaise: number;
  vendors: Array<{
    vendorId: string;
    gross: number;
    commission: number;
    refunded: number;
    held: number;
    releasable: number;
    paidOut: number;
  }>;
}

export interface ReconcileResult {
  balanced: boolean;
  checkedAt: string;
  checks: Array<{ name: string; passed: boolean; detail: Record<string, unknown> }>;
}

export interface AnalyticsPoint {
  date: string;
  gmv: number;
  commission: number;
  refunds: number;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
  data: Record<string, string>;
}

export type ReturnStatus =
  | 'requested'
  | 'approved'
  | 'rejected'
  | 'disputed'
  | 'resolved_refund'
  | 'resolved_rejected'
  | 'refunded';

export interface ReturnRequest {
  id: string;
  orderId: string;
  subOrderId: string;
  items: Array<{ productId: string; title: string; unitPrice: number; qty: number }>;
  amount: number;
  reason: string;
  status: ReturnStatus;
  vendorNote?: string;
  disputeReason?: string;
  createdAt: string;
}

/* ----------------------------- endpoints ----------------------------- */
export const financeApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getVendorEarnings: builder.query<{ data: VendorEarnings }, void>({
      query: () => '/vendors/me/earnings',
      providesTags: ['Earnings']
    }),
    getVendorPayouts: builder.query<{ data: Payout[]; total: number }, void>({
      query: () => '/vendors/me/payouts?limit=50',
      providesTags: ['Earnings']
    }),
    updatePayoutAccount: builder.mutation<unknown, { payoutAccountId: string }>({
      query: (body) => ({ url: '/vendors/me', method: 'PATCH', body }),
      invalidatesTags: ['Earnings', 'Vendor']
    }),

    getSettlementSummary: builder.query<{ data: SettlementSummary }, void>({
      query: () => '/admin/settlements/summary',
      providesTags: ['Settlement']
    }),
    reconcile: builder.query<{ data: ReconcileResult }, void>({
      query: () => '/admin/settlements/reconcile',
      providesTags: ['Settlement']
    }),
    getAnalytics: builder.query<{ data: { series: AnalyticsPoint[] } }, number | void>({
      query: (days) => `/admin/analytics?days=${days ?? 30}`,
      providesTags: ['Settlement']
    }),
    getAllPayouts: builder.query<{ data: Payout[]; total: number }, void>({
      query: () => '/payouts?limit=50',
      providesTags: ['Settlement']
    }),
    runPayouts: builder.mutation<
      { data: { payoutsCreated: number; totalNetPaise: number; payouts: Payout[]; replayed?: boolean } },
      { idempotencyKey: string; until?: string }
    >({
      query: ({ idempotencyKey, until }) => ({
        url: '/payouts/run',
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: until ? { until } : {}
      }),
      invalidatesTags: ['Settlement', 'Earnings', 'Dashboard']
    }),

    setCommission: builder.mutation<unknown, { id: string; commissionPct: number }>({
      query: ({ id, commissionPct }) => ({ url: `/admin/vendors/${id}/commission`, method: 'PATCH', body: { commissionPct } }),
      invalidatesTags: ['Vendor']
    }),
    suspendVendor: builder.mutation<unknown, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/admin/vendors/${id}/suspend`, method: 'PATCH', body: { reason } }),
      invalidatesTags: ['Vendor', 'Product', 'Dashboard']
    }),
    reinstateVendor: builder.mutation<unknown, string>({
      query: (id) => ({ url: `/admin/vendors/${id}/reinstate`, method: 'PATCH' }),
      invalidatesTags: ['Vendor', 'Product', 'Dashboard']
    }),

    getNotifications: builder.query<{ data: { items: AppNotification[]; unread: number } }, void>({
      query: () => '/notifications?limit=20',
      providesTags: ['Notification']
    }),
    markNotificationRead: builder.mutation<unknown, string>({
      query: (id) => ({ url: `/notifications/${id}/read`, method: 'PATCH' }),
      invalidatesTags: ['Notification']
    }),
    markAllNotificationsRead: builder.mutation<unknown, void>({
      query: () => ({ url: '/notifications/read-all', method: 'POST' }),
      invalidatesTags: ['Notification']
    }),

    getMyReturns: builder.query<{ data: ReturnRequest[] }, void>({
      query: () => '/returns/mine',
      providesTags: ['Return']
    }),
    createReturn: builder.mutation<
      { data: ReturnRequest },
      { orderId: string; subOrderId: string; reason: string; items: Array<{ productId: string; qty: number }> }
    >({
      query: (body) => ({ url: '/returns', method: 'POST', body }),
      invalidatesTags: ['Return']
    }),
    openDispute: builder.mutation<unknown, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/returns/${id}/dispute`, method: 'POST', body: { reason } }),
      invalidatesTags: ['Return', 'Dispute']
    }),
    getVendorReturns: builder.query<{ data: ReturnRequest[] }, void>({
      query: () => '/vendors/me/returns',
      providesTags: ['Return']
    }),
    decideReturn: builder.mutation<unknown, { id: string; decision: 'approve' | 'reject'; note?: string }>({
      query: ({ id, ...body }) => ({ url: `/vendors/me/returns/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Return']
    }),
    getDisputes: builder.query<{ data: ReturnRequest[] }, void>({
      query: () => '/admin/disputes',
      providesTags: ['Dispute']
    }),
    resolveDispute: builder.mutation<unknown, { id: string; decision: 'refund' | 'reject'; note?: string }>({
      query: ({ id, ...body }) => ({ url: `/admin/disputes/${id}`, method: 'PATCH', body }),
      invalidatesTags: ['Dispute', 'Return', 'Settlement']
    })
  })
});

export const {
  useGetVendorEarningsQuery,
  useGetVendorPayoutsQuery,
  useUpdatePayoutAccountMutation,
  useGetSettlementSummaryQuery,
  useLazyReconcileQuery,
  useGetAnalyticsQuery,
  useGetAllPayoutsQuery,
  useRunPayoutsMutation,
  useSetCommissionMutation,
  useSuspendVendorMutation,
  useReinstateVendorMutation,
  useGetNotificationsQuery,
  useMarkNotificationReadMutation,
  useMarkAllNotificationsReadMutation,
  useGetMyReturnsQuery,
  useCreateReturnMutation,
  useOpenDisputeMutation,
  useGetVendorReturnsQuery,
  useDecideReturnMutation,
  useGetDisputesQuery,
  useResolveDisputeMutation
} = financeApi;
