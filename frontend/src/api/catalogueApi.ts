import { baseApi } from './baseApi';

export interface Product {
  id: string;
  vendorId: string;
  storeName: string;
  vendorStatus: 'pending' | 'verified' | 'rejected';
  title: string;
  description: string;
  price: number; // paise
  category: string;
  stock: number;
  imageUrl: string;
  status: 'draft' | 'active';
  ratingAvg?: number;
  reviewCount?: number;
  createdAt: string;
}

export interface ProductReview {
  id: string;
  productId: string;
  userId: string;
  userName: string;
  rating: number;
  title?: string;
  comment: string;
  verifiedPurchase: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RatingSummary {
  average: number;
  count: number;
  distribution: Record<number, number>;
}

export interface ReviewsResponse {
  data: ProductReview[];
  summary: RatingSummary;
  page: number;
  limit: number;
  total: number;
}

export interface ProductsResponse {
  data: Product[];
  page: number;
  limit: number;
  total: number;
}

export interface CategoryCount {
  category: string;
  count: number;
}

export const catalogueApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getProducts: builder.query<
      ProductsResponse,
      { search?: string; category?: string; vendorId?: string; inStock?: boolean; page?: number; limit?: number; sort?: string }
    >({
      query: (params) => ({
        url: '/catalogue/products',
        params
      }),
      providesTags: ['Product']
    }),
    getProduct: builder.query<{ data: Product }, string>({
      query: (id) => `/catalogue/products/${id}`,
      providesTags: (result, error, id) => [{ type: 'Product', id }]
    }),
    getProductReviews: builder.query<ReviewsResponse, { productId: string; page?: number; limit?: number }>({
      query: ({ productId, ...params }) => ({
        url: `/catalogue/products/${productId}/reviews`,
        params
      }),
      providesTags: (result, error, { productId }) => [{ type: 'Review', id: productId }]
    }),
    upsertProductReview: builder.mutation<
      { data: { review: ProductReview; summary: RatingSummary } },
      { productId: string; rating: number; title?: string; comment: string }
    >({
      query: ({ productId, ...body }) => ({
        url: `/catalogue/products/${productId}/reviews`,
        method: 'POST',
        body
      }),
      invalidatesTags: (result, error, { productId }) => [
        { type: 'Review', id: productId },
        { type: 'Product', id: productId },
        'Product'
      ]
    }),
    deleteMyReview: builder.mutation<{ data: { message: string; summary: RatingSummary } }, string>({
      query: (productId) => ({
        url: `/catalogue/products/${productId}/reviews/mine`,
        method: 'DELETE'
      }),
      invalidatesTags: (result, error, productId) => [
        { type: 'Review', id: productId },
        { type: 'Product', id: productId },
        'Product'
      ]
    }),
    getCategories: builder.query<{ data: CategoryCount[] }, void>({
      query: () => '/catalogue/categories',
      providesTags: ['Category']
    }),
    getMyProducts: builder.query<ProductsResponse, { search?: string; status?: string; page?: number; limit?: number }>({
      query: (params) => ({
        url: '/catalogue/my-products',
        params
      }),
      providesTags: ['MyProduct']
    }),
    createProduct: builder.mutation<{ data: Product }, Partial<Product>>({
      query: (body) => ({
        url: '/catalogue/products',
        method: 'POST',
        body
      }),
      invalidatesTags: ['Product', 'MyProduct', 'Category', 'Dashboard']
    }),
    updateProduct: builder.mutation<{ data: Product }, { id: string; body: Partial<Product> }>({
      query: ({ id, body }) => ({
        url: `/catalogue/products/${id}`,
        method: 'PATCH',
        body
      }),
      invalidatesTags: (result, error, { id }) => [
        { type: 'Product', id },
        'Product',
        'MyProduct',
        'Category',
        'Dashboard'
      ]
    }),
    deleteProduct: builder.mutation<{ data: { message: string } }, string>({
      query: (id) => ({
        url: `/catalogue/products/${id}`,
        method: 'DELETE'
      }),
      invalidatesTags: ['Product', 'MyProduct', 'Category', 'Dashboard']
    })
  })
});

export const {
  useGetProductsQuery,
  useGetProductQuery,
  useGetProductReviewsQuery,
  useUpsertProductReviewMutation,
  useDeleteMyReviewMutation,
  useGetCategoriesQuery,
  useGetMyProductsQuery,
  useCreateProductMutation,
  useUpdateProductMutation,
  useDeleteProductMutation
} = catalogueApi;
