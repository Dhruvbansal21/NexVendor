import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  CreditCard,
  ShieldCheck,
  ArrowLeft,
  CheckCircle2,
  Store,
  Lock
} from 'lucide-react';
import { useCreateOrderMutation } from '../api/orderApi';
import { useGetMeQuery } from '../api/authApi';
import { useAppDispatch, useAppSelector } from '../store';
import { clearCart } from '../store/cartSlice';
import { addToast } from '../store/toastSlice';
import { formatPrice } from '../lib/formatters';

export const CheckoutPage: React.FC = () => {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const [createOrder, { isLoading }] = useCreateOrderMutation();

  const auth = useAppSelector((state) => state.auth);
  const cartItems = useAppSelector((state) => state.cart.items);
  const { data: meData } = useGetMeQuery();
  const savedAddresses = meData?.data?.addresses || [];
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);

  // Generate Idempotency-Key with crypto.randomUUID() when page opens; reuse on retry!
  const [idempotencyKey, setIdempotencyKey] = useState<string>('');
  useEffect(() => {
    setIdempotencyKey(crypto.randomUUID());
  }, []);

  const [shippingAddress, setShippingAddress] = useState({
    fullName: auth.user?.name || '',
    street: '',
    city: 'Bangalore',
    state: 'Karnataka',
    postalCode: '560001',
    country: 'India',
    phone: '+919876543210'
  });

  useEffect(() => {
    if (savedAddresses.length > 0 && !selectedAddressId && !shippingAddress.street) {
      const def = savedAddresses.find((a) => a.isDefault) || savedAddresses[0];
      setSelectedAddressId(def.id);
      setShippingAddress({
        fullName: def.fullName,
        street: def.street,
        city: def.city,
        state: def.state,
        postalCode: def.postalCode,
        country: def.country || 'India',
        phone: def.phone
      });
    }
  }, [savedAddresses, selectedAddressId, shippingAddress.street]);

  const [paymentMethod, setPaymentMethod] = useState<'demo_card' | 'demo_fail'>('demo_card');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [conflictDetails, setConflictDetails] = useState<any[]>([]);

  const subtotalPaise = cartItems.reduce((acc, i) => acc + i.unitPrice * i.qty, 0);
  const stores = Array.from(new Set(cartItems.map((i) => i.storeName)));

  if (cartItems.length === 0) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center">
        <h2 className="text-lg font-bold text-stone-800 mb-2">Your cart is empty</h2>
        <p className="text-xs text-stone-500 mb-6">Add products to your cart before proceeding to checkout.</p>
        <Link
          to="/"
          className="inline-flex items-center gap-2 px-4 py-2 bg-brand-600 text-white rounded-lg text-xs font-semibold"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Browse Catalogue</span>
        </Link>
      </div>
    );
  }

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setConflictDetails([]);

    try {
      const payload = {
        idempotencyKey,
        items: cartItems.map((item) => ({
          productId: item.productId,
          qty: item.qty
        })),
        shippingAddress,
        paymentMethod
      };

      const res = await createOrder(payload).unwrap();
      dispatch(clearCart());
      dispatch(
        addToast({
          type: 'success',
          message: `Order #${res.data.id.slice(-6).toUpperCase()} placed. Processing payment…`
        })
      );

      navigate('/my-orders');
    } catch (err: any) {
      const errInfo = err.data?.error || {};
      setErrorMsg(errInfo.message || 'Order creation failed. Please try again.');
      if (errInfo.code === 'STOCK_UNAVAILABLE') {
        setConflictDetails(errInfo.details || []);
      }
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Reassurance banner */}
      <div className="mb-8 p-4 rounded-2xl bg-sand-100 border border-sand-200 flex items-start gap-3.5 text-stone-700 shadow-sm">
        <ShieldCheck className="w-5 h-5 text-brand-600 flex-shrink-0 mt-0.5" />
        <div className="text-xs">
          <strong className="font-bold block text-sm text-stone-900 mb-0.5">
            One basket, one payment, separate parcels.
          </strong>
          <p className="leading-relaxed">
            Your items are held for you the moment you place the order, then split into a
            separate order for each store so every seller can pack their own. Press the
            button twice and you will still only ever be charged once.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 mb-6 text-xs text-stone-500">
        <Link to="/cart" className="hover:text-stone-800 flex items-center gap-1 font-semibold">
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Cart</span>
        </Link>
        <span>/</span>
        <span className="text-stone-900 font-bold">Checkout</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Shipping & Payment Form */}
        <div className="lg:col-span-2">
          <form onSubmit={handlePlaceOrder} className="space-y-6">
            {/* Error / Conflict Alert */}
            {errorMsg && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
                <strong className="font-bold block mb-1">Could not complete order:</strong>
                <p>{errorMsg}</p>
                {conflictDetails.length > 0 && (
                  <ul className="list-disc pl-5 mt-2 space-y-1">
                    {conflictDetails.map((d, i) => (
                      <li key={i}>
                        Product ID {d.productId}: Requested {d.requestedQty} unit(s) exceeds available stock.
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Shipping Address Box */}
            <div className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm">
              <div className="flex items-center justify-between gap-2 mb-4 pb-3 border-b border-stone-100">
                <h2 className="text-base font-extrabold text-stone-900">
                  1. Shipping Address
                </h2>
                <Link to="/profile" className="text-xs font-semibold text-brand-600 hover:text-brand-700">
                  Manage saved addresses
                </Link>
              </div>

              {savedAddresses.length > 0 && (
                <div className="mb-5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-2">
                    Use a saved address
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {savedAddresses.map((addr) => (
                      <button
                        key={addr.id}
                        type="button"
                        onClick={() => {
                          setSelectedAddressId(addr.id);
                          setShippingAddress({
                            fullName: addr.fullName,
                            street: addr.street,
                            city: addr.city,
                            state: addr.state,
                            postalCode: addr.postalCode,
                            country: addr.country || 'India',
                            phone: addr.phone
                          });
                        }}
                        className={`text-left p-3 rounded-2xl border text-xs transition ${
                          selectedAddressId === addr.id
                            ? 'bg-brand-50/60 border-brand-300'
                            : 'bg-stone-50 border-stone-200 hover:bg-stone-100/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-0.5">
                          <span className="font-bold text-stone-900">{addr.label || 'Home'}</span>
                          {addr.isDefault && (
                            <span className="text-[10px] font-bold text-emerald-700">Default</span>
                          )}
                        </div>
                        <p className="text-[11px] text-stone-600 truncate">
                          {addr.street}, {addr.city} ({addr.postalCode})
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={shippingAddress.fullName}
                    onChange={(e) => setShippingAddress({ ...shippingAddress, fullName: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:bg-white focus:border-brand-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Phone Number</label>
                  <input
                    type="tel"
                    required
                    value={shippingAddress.phone}
                    onChange={(e) => setShippingAddress({ ...shippingAddress, phone: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:bg-white focus:border-brand-500 outline-none"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block font-semibold text-stone-700 mb-1">Street Address</label>
                  <input
                    type="text"
                    required
                    value={shippingAddress.street}
                    onChange={(e) => setShippingAddress({ ...shippingAddress, street: e.target.value })}
                    placeholder="House / Flat No., Street, Landmark"
                    className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:bg-white focus:border-brand-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">City</label>
                  <input
                    type="text"
                    required
                    value={shippingAddress.city}
                    onChange={(e) => setShippingAddress({ ...shippingAddress, city: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:bg-white focus:border-brand-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">State</label>
                  <input
                    type="text"
                    required
                    value={shippingAddress.state}
                    onChange={(e) => setShippingAddress({ ...shippingAddress, state: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:bg-white focus:border-brand-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Postal Code</label>
                  <input
                    type="text"
                    required
                    value={shippingAddress.postalCode}
                    onChange={(e) => setShippingAddress({ ...shippingAddress, postalCode: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:bg-white focus:border-brand-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-stone-700 mb-1">Country</label>
                  <input
                    type="text"
                    disabled
                    value={shippingAddress.country}
                    className="w-full px-3.5 py-2.5 bg-stone-100 border border-stone-200 rounded-xl text-xs text-stone-500 cursor-not-allowed"
                  />
                </div>
              </div>
            </div>

            {/* Payment Method Box */}
            <div className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm">
              <h2 className="text-base font-extrabold text-stone-900 mb-4 pb-3 border-b border-stone-100">
                2. Payment
              </h2>

              <fieldset className="space-y-3">
                <legend className="sr-only">Payment method</legend>
                {[
                  { id: 'demo_card' as const, title: 'Card (sandbox)', note: 'Captured by the payments service and held in escrow until delivery' },
                  { id: 'demo_fail' as const, title: 'Declined card (demo)', note: 'Simulates a failed payment to show the order saga ending safely' }
                ].map((m) => (
                  <label
                    key={m.id}
                    className={`flex items-center gap-3 p-4 rounded-2xl border cursor-pointer transition ${
                      paymentMethod === m.id ? 'bg-brand-50/60 border-brand-300' : 'bg-white border-stone-200 hover:bg-stone-50'
                    }`}
                  >
                    <input type="radio" name="paymentMethod" checked={paymentMethod === m.id} onChange={() => setPaymentMethod(m.id)} />
                    <div className="w-10 h-10 rounded-xl bg-brand-600 text-white flex items-center justify-center">
                      <CreditCard className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-stone-900">{m.title}</h3>
                      <p className="text-[11px] text-stone-500">{m.note}</p>
                    </div>
                  </label>
                ))}
              </fieldset>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isLoading}
              className="w-full py-3.5 px-6 rounded-2xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 active:scale-95 transition shadow-md shadow-brand-500/20 flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {isLoading ? (
                <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              <span>Place order ({formatPrice(subtotalPaise)})</span>
            </button>
          </form>
        </div>

        {/* Order Breakdown Sidebar */}
        <div>
          <div className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm sticky top-24">
            <h2 className="text-base font-extrabold text-stone-900 mb-4 pb-3 border-b border-stone-100">
              Order Items ({cartItems.length})
            </h2>

            <div className="space-y-4 mb-6 max-h-80 overflow-y-auto pr-1">
              {cartItems.map((item) => (
                <div key={item.productId} className="flex items-center gap-3 text-xs">
                  <img
                    src={item.imageUrl}
                    alt={item.title}
                    className="w-12 h-12 rounded-lg object-cover bg-stone-100 border border-stone-100 flex-shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-stone-900 truncate">{item.title}</p>
                    <p className="text-[11px] text-stone-400">
                      {item.qty} × {formatPrice(item.unitPrice)}
                    </p>
                    <div className="flex items-center gap-1 text-[10px] text-stone-500 mt-0.5">
                      <Store className="w-3 h-3 text-brand-600" />
                      <span className="truncate">{item.storeName}</span>
                    </div>
                  </div>
                  <span className="font-bold text-stone-900 flex-shrink-0">
                    {formatPrice(item.unitPrice * item.qty)}
                  </span>
                </div>
              ))}
            </div>

            <div className="border-t border-stone-100 pt-4 space-y-2 text-xs mb-6">
              <div className="flex justify-between text-stone-600">
                <span>Subtotal</span>
                <span className="font-semibold text-stone-900">{formatPrice(subtotalPaise)}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Shipping</span>
                <span className="font-semibold text-emerald-600">Free</span>
              </div>
              <div className="pt-2 border-t border-stone-100 flex justify-between text-sm font-extrabold text-stone-900">
                <span>Total Due</span>
                <span className="text-brand-600">{formatPrice(subtotalPaise)}</span>
              </div>
            </div>

            <div className="p-3 bg-stone-50 rounded-xl border border-stone-100 text-[11px] text-stone-500 space-y-1">
              <div className="flex items-center gap-1 font-semibold text-stone-700">
                <ShieldCheck className="w-3.5 h-3.5 text-brand-600" />
                <span>Your order is protected</span>
              </div>
              <p className="text-[10px] text-stone-400 leading-relaxed">
                Stock is reserved the moment you confirm, and a repeated submission can
                never create a second order or a second charge.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
