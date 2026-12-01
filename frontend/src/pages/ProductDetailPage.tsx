import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  Store,
  CheckCircle,
  ShoppingCart,
  ArrowLeft,
  ShieldCheck,
  Truck,
  RotateCcw,
  Star,
  Trash2,
  PackageCheck,
  Scale,
  BadgeCheck,
  ArrowRight
} from 'lucide-react';
import {
  useGetProductQuery,
  useGetProductsQuery,
  useGetProductReviewsQuery,
  useUpsertProductReviewMutation,
  useDeleteMyReviewMutation
} from '../api/catalogueApi';
import { formatPrice, formatDate } from '../lib/formatters';
import { useAppDispatch, useAppSelector } from '../store';
import { addToCart } from '../store/cartSlice';
import { addToast } from '../store/toastSlice';
import { ErrorState } from '../components/common/ErrorState';
import { ProductCard } from '../components/common/ProductCard';

const StarRow: React.FC<{ rating: number; size?: 'sm' | 'md' }> = ({ rating, size = 'sm' }) => {
  const cls = size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5';
  const rounded = Math.round(rating);
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={`${cls} ${n <= rounded ? 'fill-amber-400 text-amber-400' : 'text-stone-300'}`}
        />
      ))}
    </span>
  );
};

export const ProductDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const dispatch = useAppDispatch();
  const user = useAppSelector((state) => state.auth.user);
  const [qty, setQty] = useState(1);

  const [reviewRating, setReviewRating] = useState(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewComment, setReviewComment] = useState('');

  const { data, isLoading, isError, error, refetch } = useGetProductQuery(id || '', {
    skip: !id
  });
  const product = data?.data;

  const { data: reviewsData, isLoading: reviewsLoading } = useGetProductReviewsQuery(
    { productId: id || '', limit: 20 },
    { skip: !id || !product }
  );

  const { data: relatedData } = useGetProductsQuery(
    { category: product?.category, limit: 5 },
    { skip: !product?.category }
  );

  const [upsertReview, { isLoading: isSubmittingReview }] = useUpsertProductReviewMutation();
  const [deleteMyReview, { isLoading: isDeletingReview }] = useDeleteMyReviewMutation();

  const reviews = reviewsData?.data ?? [];
  const summary = reviewsData?.summary ?? {
    average: product?.ratingAvg ?? 0,
    count: product?.reviewCount ?? 0,
    distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
  };
  const myExistingReview = user ? reviews.find((r) => r.userId === user.id) : undefined;
  const relatedProducts = (relatedData?.data ?? []).filter((p) => p.id !== product?.id).slice(0, 4);

  useEffect(() => {
    setQty(1);
  }, [id]);

  useEffect(() => {
    if (myExistingReview) {
      setReviewRating(myExistingReview.rating);
      setReviewTitle(myExistingReview.title || '');
      setReviewComment(myExistingReview.comment);
    } else {
      setReviewRating(5);
      setReviewTitle('');
      setReviewComment('');
    }
  }, [myExistingReview?.id, id]);

  if (isLoading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 animate-pulse">
        <div className="h-4 bg-stone-200 rounded w-28 mb-8" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
          <div className="aspect-[4/3] bg-stone-200 rounded-2xl" />
          <div className="space-y-4">
            <div className="h-6 bg-stone-200 rounded w-3/4" />
            <div className="h-4 bg-stone-200 rounded w-1/3" />
            <div className="h-8 bg-stone-200 rounded w-1/4 my-6" />
            <div className="h-20 bg-stone-200 rounded w-full" />
            <div className="h-12 bg-stone-200 rounded-xl w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (isError || !product) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <ErrorState
          title="Product Not Found"
          message="This product does not exist, has been removed, or belongs to a vendor currently pending review."
          code={(error as any)?.data?.error?.code || '404_NOT_FOUND'}
          onRetry={refetch}
        />
        <div className="text-center mt-6">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-xs font-semibold text-brand-600 hover:text-brand-700"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Return to catalogue</span>
          </Link>
        </div>
      </div>
    );
  }

  const isOutOfStock = product.stock <= 0;

  const handleAddToCart = () => {
    if (isOutOfStock) return;
    dispatch(
      addToCart({
        productId: product.id,
        title: product.title,
        unitPrice: product.price,
        storeName: product.storeName,
        imageUrl: product.imageUrl,
        stock: product.stock,
        qty
      })
    );
    dispatch(
      addToast({
        type: 'success',
        message: `Added ${qty} item(s) to your cart!`
      })
    );
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await upsertReview({
        productId: product.id,
        rating: reviewRating,
        title: reviewTitle.trim(),
        comment: reviewComment.trim()
      }).unwrap();
      dispatch(
        addToast({
          type: 'success',
          message: myExistingReview ? 'Your review was updated.' : 'Thank you! Your review has been published.'
        })
      );
    } catch (err: any) {
      dispatch(
        addToast({
          type: 'error',
          message: err?.data?.error?.message || 'Could not save review'
        })
      );
    }
  };

  const handleDeleteReview = async () => {
    try {
      await deleteMyReview(product.id).unwrap();
      setReviewRating(5);
      setReviewTitle('');
      setReviewComment('');
      dispatch(addToast({ type: 'info', message: 'Your review was removed.' }));
    } catch (err: any) {
      dispatch(
        addToast({
          type: 'error',
          message: err?.data?.error?.message || 'Could not delete review'
        })
      );
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Breadcrumb Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-800 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Catalogue</span>
        </Link>
        <div className="flex items-center gap-2 text-[11px] text-stone-400 font-medium">
          <Link to={`/?category=${encodeURIComponent(product.category)}#catalogue`} className="hover:text-brand-700 transition">
            {product.category}
          </Link>
          <span>/</span>
          <span className="text-stone-600 truncate max-w-[240px]">{product.title}</span>
        </div>
      </div>

      {/* Main Product Hero Card */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-10 lg:gap-16 bg-white rounded-3xl border border-stone-200/80 p-6 md:p-10 shadow-sm">
        {/* Product Image */}
        <div className="relative aspect-[4/3] rounded-2xl overflow-hidden bg-stone-100 border border-stone-100">
          <img
            src={product.imageUrl || 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=800&auto=format&fit=crop&q=80'}
            alt={product.title}
            className="w-full h-full object-cover"
            onError={(e) => {
              (e.target as HTMLImageElement).src =
                'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=800&auto=format&fit=crop&q=80';
            }}
          />
          {isOutOfStock && (
            <div className="absolute inset-0 bg-stone-900/60 backdrop-blur-xs flex items-center justify-center">
              <span className="bg-rose-600 text-white font-bold text-sm px-4 py-1.5 rounded-full uppercase tracking-wider shadow">
                Out of Stock
              </span>
            </div>
          )}
        </div>

        {/* Product Info & Actions */}
        <div className="flex flex-col">
          <div className="mb-4">
            <div className="flex flex-wrap items-center gap-2.5 mb-3">
              <Link
                to={`/?category=${encodeURIComponent(product.category)}#catalogue`}
                className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold bg-brand-50 text-brand-700 border border-brand-200/50 hover:bg-brand-100 transition"
              >
                {product.category}
              </Link>
              <a
                href="#reviews"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-700 hover:text-brand-700 transition"
              >
                <StarRow rating={summary.average} />
                <span>{summary.count > 0 ? summary.average.toFixed(1) : 'No ratings yet'}</span>
                {summary.count > 0 && (
                  <span className="text-stone-400 font-normal">
                    ({summary.count} {summary.count === 1 ? 'review' : 'reviews'})
                  </span>
                )}
              </a>
            </div>

            <h1 className="text-2xl md:text-3xl font-extrabold text-stone-900 tracking-tight leading-snug">
              {product.title}
            </h1>
          </div>

          {/* Store Snapshot Information */}
          <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-stone-50 border border-stone-100 mb-6">
            <div className="flex items-center gap-2">
              <Store className="w-4 h-4 text-brand-600" />
              <div className="flex items-center gap-1.5 text-xs text-stone-700 font-medium">
                <span>Sold by:</span>
                <strong className="font-bold text-stone-900">{product.storeName}</strong>
                <CheckCircle className="w-3.5 h-3.5 text-emerald-500" />
              </div>
            </div>
            <Link
              to={`/?vendorId=${encodeURIComponent(product.vendorId)}#catalogue`}
              className="text-[11px] font-semibold text-brand-600 hover:text-brand-700 inline-flex items-center gap-1"
            >
              <span>Storefront</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          {/* Price & Stock */}
          <div className="mb-6">
            <span className="text-xs font-semibold text-stone-400 block mb-1 uppercase tracking-wider">
              Price (Server Verified)
            </span>
            <div className="flex items-baseline gap-3">
              <span className="text-3xl font-extrabold text-stone-900">
                {formatPrice(product.price)}
              </span>
              <span
                className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                  isOutOfStock
                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                }`}
              >
                {isOutOfStock ? 'Unavailable' : `${product.stock} units available`}
              </span>
            </div>
          </div>

          {/* Description */}
          <div className="mb-8">
            <h3 className="text-xs font-bold text-stone-900 uppercase tracking-wider mb-2">
              About this item
            </h3>
            <p className="text-xs text-stone-600 leading-relaxed whitespace-pre-line">
              {product.description}
            </p>
          </div>

          {/* Quantity and Add to Cart */}
          <div className="mt-auto space-y-4 pt-6 border-t border-stone-100">
            <div className="flex items-center gap-4">
              <div className="flex items-center border border-stone-200 rounded-xl bg-stone-50 p-1">
                <button
                  type="button"
                  onClick={() => setQty(Math.max(1, qty - 1))}
                  disabled={qty <= 1 || isOutOfStock}
                  className="w-8 h-8 flex items-center justify-center font-bold text-stone-600 hover:bg-white rounded-lg transition disabled:opacity-40"
                >
                  -
                </button>
                <span className="w-10 text-center text-xs font-bold text-stone-900">
                  {qty}
                </span>
                <button
                  type="button"
                  onClick={() => setQty(Math.min(product.stock, qty + 1))}
                  disabled={qty >= product.stock || isOutOfStock}
                  className="w-8 h-8 flex items-center justify-center font-bold text-stone-600 hover:bg-white rounded-lg transition disabled:opacity-40"
                >
                  +
                </button>
              </div>

              <button
                type="button"
                onClick={handleAddToCart}
                disabled={isOutOfStock}
                className={`flex-1 py-3 px-6 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition shadow-sm ${
                  isOutOfStock
                    ? 'bg-stone-100 text-stone-400 cursor-not-allowed'
                    : 'bg-brand-600 text-white hover:bg-brand-700 active:scale-95 shadow-brand-500/20'
                }`}
              >
                <ShoppingCart className="w-4 h-4" />
                <span>{isOutOfStock ? 'Out of Stock' : 'Add to Shopping Cart'}</span>
              </button>
            </div>

            {/* Feature Perks */}
            <div className="grid grid-cols-3 gap-2 pt-4 text-[11px] text-stone-500 text-center">
              <div className="flex items-center justify-center gap-1.5 p-2 rounded-lg bg-stone-50">
                <ShieldCheck className="w-3.5 h-3.5 text-brand-600 flex-shrink-0" />
                <span>Escrow held</span>
              </div>
              <div className="flex items-center justify-center gap-1.5 p-2 rounded-lg bg-stone-50">
                <Truck className="w-3.5 h-3.5 text-brand-600 flex-shrink-0" />
                <span>Tracked dispatch</span>
              </div>
              <div className="flex items-center justify-center gap-1.5 p-2 rounded-lg bg-stone-50">
                <RotateCcw className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                <span>7-day returns</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Product Details & Return/Buyer Protection Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-3xl border border-stone-200/80 p-6 md:p-8 shadow-sm">
          <h2 className="font-display text-xl text-stone-900 tracking-tight mb-4">
            Product & Store Specifications
          </h2>
          <dl className="divide-y divide-stone-100 text-xs">
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-stone-500 font-medium">Seller Store</dt>
              <dd className="font-semibold text-stone-900 flex items-center gap-1.5">
                {product.storeName}
                <BadgeCheck className="w-3.5 h-3.5 text-emerald-600" />
              </dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-stone-500 font-medium">Category</dt>
              <dd className="font-semibold text-stone-900">{product.category}</dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-stone-500 font-medium">Availability</dt>
              <dd className="font-semibold text-stone-900">
                {isOutOfStock ? 'Currently out of stock' : `${product.stock} unit(s) ready to ship`}
              </dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-stone-500 font-medium">Fulfillment</dt>
              <dd className="font-semibold text-stone-900">Packed & shipped directly by {product.storeName}</dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-stone-500 font-medium">Item Reference</dt>
              <dd className="font-mono text-stone-700">#{product.id.slice(-8).toUpperCase()}</dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-stone-500 font-medium">Listed On</dt>
              <dd className="font-semibold text-stone-900">{formatDate(product.createdAt)}</dd>
            </div>
          </dl>
        </div>

        <div className="bg-white rounded-3xl border border-stone-200/80 p-6 md:p-8 shadow-sm">
          <h2 className="font-display text-xl text-stone-900 tracking-tight mb-4">
            Returns, Refunds & Buyer Protection
          </h2>
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-sand-50 border border-sand-200">
              <RotateCcw className="w-4 h-4 text-emerald-600 mt-0.5 flex-shrink-0" />
              <div>
                <p className="font-bold text-stone-900">7-Day Return Window</p>
                <p className="text-stone-600 mt-0.5 leading-relaxed">
                  Request a return within 7 days of delivery straight from your My Orders page. Approved returns refund automatically.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-sand-50 border border-sand-200">
              <ShieldCheck className="w-4 h-4 text-brand-600 mt-0.5 flex-shrink-0" />
              <div>
                <p className="font-bold text-stone-900">Escrow-Backed Checkout</p>
                <p className="text-stone-600 mt-0.5 leading-relaxed">
                  Your payment is held in platform escrow while your order is fulfilled and cleared after the post-delivery hold period.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 p-3.5 rounded-2xl bg-sand-50 border border-sand-200">
              <Scale className="w-4 h-4 text-stone-700 mt-0.5 flex-shrink-0" />
              <div>
                <p className="font-bold text-stone-900">Cancel Anytime Before Packing & Dispute Support</p>
                <p className="text-stone-600 mt-0.5 leading-relaxed">
                  Cancel pending/confirmed items before packing for an instant refund, or escalate a rejected return to platform admins.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Customer Reviews Section (MongoDB-backed) */}
      <section id="reviews" className="bg-white rounded-3xl border border-stone-200/80 p-6 md:p-8 shadow-sm scroll-mt-24">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-stone-100">
          <div>
            <h2 className="font-display text-2xl text-stone-900 tracking-tight">
              Customer Reviews
            </h2>
            <p className="text-xs text-stone-500 mt-1">
              Ratings and feedback verified against marketplace orders.
            </p>
          </div>
          {summary.count > 0 && (
            <div className="flex items-center gap-3 px-4 py-2 rounded-2xl bg-sand-50 border border-sand-200">
              <span className="font-display text-2xl text-stone-900">{summary.average.toFixed(1)}</span>
              <div>
                <StarRow rating={summary.average} />
                <p className="text-[11px] text-stone-500 mt-0.5">
                  Based on {summary.count} {summary.count === 1 ? 'review' : 'reviews'}
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left: Distribution & Write/Edit Review Form */}
          <div className="lg:col-span-5 space-y-6">
            {/* Rating Breakdown */}
            <div className="p-4 rounded-2xl bg-stone-50 border border-stone-100 space-y-2">
              {[5, 4, 3, 2, 1].map((star) => {
                const count = summary.distribution?.[star] ?? 0;
                const pct = summary.count > 0 ? Math.round((count / summary.count) * 100) : 0;
                return (
                  <div key={star} className="flex items-center gap-2.5 text-xs">
                    <span className="w-8 font-semibold text-stone-700 flex items-center gap-0.5">
                      {star}
                      <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                    </span>
                    <div className="flex-1 h-2 bg-stone-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-400 rounded-full transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-8 text-right text-[11px] text-stone-500">{count}</span>
                  </div>
                );
              })}
            </div>

            {/* Write / Edit Review Form */}
            {user?.role === 'customer' ? (
              <form onSubmit={handleReviewSubmit} className="p-5 rounded-2xl bg-sand-50 border border-sand-200 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-stone-800">
                    {myExistingReview ? 'Update your review' : 'Write a review'}
                  </h3>
                  {myExistingReview && (
                    <button
                      type="button"
                      onClick={handleDeleteReview}
                      disabled={isDeletingReview}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-700"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1.5">Your Rating</label>
                  <div className="flex items-center gap-1.5">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setReviewRating(n)}
                        className="p-1 rounded-lg hover:bg-white transition"
                        aria-label={`Rate ${n} star${n > 1 ? 's' : ''}`}
                      >
                        <Star
                          className={`w-5 h-5 ${
                            n <= reviewRating ? 'fill-amber-400 text-amber-400' : 'text-stone-300'
                          }`}
                        />
                      </button>
                    ))}
                    <span className="ml-2 text-xs font-semibold text-stone-700">{reviewRating}/5</span>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Headline (optional)
                  </label>
                  <input
                    type="text"
                    value={reviewTitle}
                    onChange={(e) => setReviewTitle(e.target.value)}
                    maxLength={120}
                    placeholder="Sum up your experience"
                    className="w-full px-3 py-2 bg-white border border-sand-200 rounded-xl text-xs text-stone-900 outline-none focus:border-brand-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-stone-600 mb-1">
                    Review
                  </label>
                  <textarea
                    required
                    minLength={5}
                    maxLength={1000}
                    rows={3}
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="What did you like or dislike? How was packaging & quality?"
                    className="w-full px-3 py-2 bg-white border border-sand-200 rounded-xl text-xs text-stone-900 outline-none focus:border-brand-500 resize-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingReview}
                  className="w-full py-2.5 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold transition active:scale-95 disabled:opacity-60"
                >
                  {isSubmittingReview
                    ? 'Saving...'
                    : myExistingReview
                    ? 'Update Review'
                    : 'Submit Review'}
                </button>
              </form>
            ) : (
              <div className="p-5 rounded-2xl bg-sand-50 border border-sand-200 text-xs text-stone-600">
                <p className="font-semibold text-stone-900 mb-1">Want to leave a review?</p>
                {user ? (
                  <p>Reviews can be posted using a customer account.</p>
                ) : (
                  <p>
                    <Link to="/login" className="font-semibold text-brand-600 hover:text-brand-700 underline">
                      Sign in as a customer
                    </Link>{' '}
                    to rate and review this item.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Right: Reviews Feed */}
          <div className="lg:col-span-7">
            {reviewsLoading ? (
              <div className="space-y-3 animate-pulse">
                {[1, 2].map((i) => (
                  <div key={i} className="h-28 bg-stone-100 rounded-2xl" />
                ))}
              </div>
            ) : reviews.length === 0 ? (
              <div className="p-8 rounded-2xl bg-stone-50 border border-stone-100 text-center text-xs text-stone-500">
                No customer reviews yet. Be the first buyer to share feedback!
              </div>
            ) : (
              <div className="space-y-4">
                {reviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="p-5 rounded-2xl border border-stone-200/80 bg-stone-50/40"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs text-stone-900">{rev.userName}</span>
                        {rev.verifiedPurchase && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <PackageCheck className="w-3 h-3" />
                            Verified Buyer
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-stone-400">{formatDate(rev.createdAt)}</span>
                    </div>

                    <div className="flex items-center gap-2 mb-1.5">
                      <StarRow rating={rev.rating} />
                      {rev.title && (
                        <span className="text-xs font-bold text-stone-900">{rev.title}</span>
                      )}
                    </div>

                    <p className="text-xs text-stone-600 leading-relaxed">{rev.comment}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Related Products Shelf */}
      {relatedProducts.length > 0 && (
        <section className="pt-2">
          <div className="flex items-end justify-between gap-4 mb-5">
            <div>
              <h2 className="font-display text-2xl text-stone-900 tracking-tight">
                More in {product.category}
              </h2>
              <p className="text-xs text-stone-500 mt-1">
                Explore similar verified items from marketplace sellers.
              </p>
            </div>
            <Link
              to={`/?category=${encodeURIComponent(product.category)}#catalogue`}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:gap-2.5 transition-all"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {relatedProducts.map((rel) => (
              <ProductCard key={rel.id} product={rel} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
