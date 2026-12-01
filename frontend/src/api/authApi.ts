import { baseApi } from './baseApi';
import type { SavedAddress, User } from '../store/authSlice';

export interface AuthResponse {
  data: {
    token: string;
    user: User;
  };
}

export type NewAddressPayload = Omit<SavedAddress, 'id'>;

export const authApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    register: builder.mutation<AuthResponse, { name: string; email: string; password: string; role: 'customer' | 'vendor' }>({
      query: (credentials) => ({
        url: '/auth/register',
        method: 'POST',
        body: credentials
      })
    }),
    login: builder.mutation<AuthResponse, { email: string; password: string }>({
      query: (credentials) => ({
        url: '/auth/login',
        method: 'POST',
        body: credentials
      })
    }),
    getMe: builder.query<{ data: User }, void>({
      query: () => '/auth/me',
      providesTags: ['Profile']
    }),
    updateMe: builder.mutation<{ data: User }, { name?: string; phone?: string }>({
      query: (body) => ({
        url: '/auth/me',
        method: 'PATCH',
        body
      }),
      invalidatesTags: ['Profile']
    }),
    addAddress: builder.mutation<{ data: User }, NewAddressPayload>({
      query: (body) => ({
        url: '/auth/me/addresses',
        method: 'POST',
        body
      }),
      invalidatesTags: ['Profile']
    }),
    setDefaultAddress: builder.mutation<{ data: User }, string>({
      query: (addressId) => ({
        url: `/auth/me/addresses/${addressId}/default`,
        method: 'PATCH'
      }),
      invalidatesTags: ['Profile']
    }),
    deleteAddress: builder.mutation<{ data: User }, string>({
      query: (addressId) => ({
        url: `/auth/me/addresses/${addressId}`,
        method: 'DELETE'
      }),
      invalidatesTags: ['Profile']
    })
  })
});

export const {
  useRegisterMutation,
  useLoginMutation,
  useGetMeQuery,
  useUpdateMeMutation,
  useAddAddressMutation,
  useSetDefaultAddressMutation,
  useDeleteAddressMutation
} = authApi;
