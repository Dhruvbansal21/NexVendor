import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  User as UserIcon,
  Mail,
  Phone,
  ShieldCheck,
  MapPin,
  Plus,
  Trash2,
  CheckCircle2,
  Save,
  ClipboardList,
  Calendar
} from 'lucide-react';
import {
  useGetMeQuery,
  useUpdateMeMutation,
  useAddAddressMutation,
  useSetDefaultAddressMutation,
  useDeleteAddressMutation
} from '../api/authApi';
import { useAppDispatch } from '../store';
import { updateUser } from '../store/authSlice';
import { addToast } from '../store/toastSlice';
import { formatDate } from '../lib/formatters';
import { ErrorState } from '../components/common/ErrorState';

const EMPTY_ADDRESS = {
  label: 'Home',
  fullName: '',
  phone: '',
  street: '',
  city: '',
  state: '',
  postalCode: '',
  country: 'India',
  isDefault: false
};

export const ProfilePage: React.FC = () => {
  const dispatch = useAppDispatch();
  const { data, isLoading, isError, error, refetch } = useGetMeQuery();
  const [updateMe, { isLoading: isSavingProfile }] = useUpdateMeMutation();
  const [addAddress, { isLoading: isAddingAddr }] = useAddAddressMutation();
  const [setDefaultAddress] = useSetDefaultAddressMutation();
  const [deleteAddress] = useDeleteAddressMutation();

  const user = data?.data;

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newAddress, setNewAddress] = useState(EMPTY_ADDRESS);

  useEffect(() => {
    if (user) {
      setName(user.name || '');
      setPhone(user.phone || '');
      setNewAddress((prev) => ({
        ...prev,
        fullName: prev.fullName || user.name || '',
        phone: prev.phone || user.phone || ''
      }));
    }
  }, [user]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await updateMe({ name: name.trim(), phone: phone.trim() }).unwrap();
      dispatch(updateUser(res.data));
      dispatch(addToast({ type: 'success', message: 'Profile updated successfully' }));
    } catch (err: any) {
      dispatch(addToast({ type: 'error', message: err.data?.error?.message || 'Could not update profile' }));
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await addAddress(newAddress).unwrap();
      dispatch(updateUser(res.data));
      dispatch(addToast({ type: 'success', message: 'Shipping address saved' }));
      setNewAddress({ ...EMPTY_ADDRESS, fullName: res.data.name || '', phone: res.data.phone || '' });
      setShowAddForm(false);
    } catch (err: any) {
      dispatch(addToast({ type: 'error', message: err.data?.error?.message || 'Could not save address' }));
    }
  };

  const handleSetDefault = async (addressId: string) => {
    try {
      const res = await setDefaultAddress(addressId).unwrap();
      dispatch(updateUser(res.data));
      dispatch(addToast({ type: 'success', message: 'Default address updated' }));
    } catch (err: any) {
      dispatch(addToast({ type: 'error', message: err.data?.error?.message || 'Could not update default address' }));
    }
  };

  const handleDeleteAddress = async (addressId: string) => {
    if (!window.confirm('Remove this saved address?')) return;
    try {
      const res = await deleteAddress(addressId).unwrap();
      dispatch(updateUser(res.data));
      dispatch(addToast({ type: 'info', message: 'Saved address removed' }));
    } catch (err: any) {
      dispatch(addToast({ type: 'error', message: err.data?.error?.message || 'Could not remove address' }));
    }
  };

  if (isLoading) {
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 animate-pulse">
        <div className="h-7 bg-stone-200 rounded w-48" />
        <div className="h-56 bg-stone-200 rounded-3xl" />
        <div className="h-64 bg-stone-200 rounded-3xl" />
      </div>
    );
  }

  if (isError || !user) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16">
        <ErrorState
          title="Could not load your profile"
          message={(error as any)?.data?.error?.message || 'Check if the auth service is running'}
          onRetry={refetch}
        />
      </div>
    );
  }

  const addresses = user.addresses || [];
  const isCustomer = user.role === 'customer';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-2xl font-extrabold text-stone-900 tracking-tight">My Profile</h1>
          <p className="text-xs text-stone-500 mt-1">
            {isCustomer
              ? 'View your account details and manage saved shipping addresses for faster checkout'
              : 'View and update your account details'}
          </p>
        </div>

        {isCustomer ? (
          <Link
            to="/my-orders"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-stone-200 hover:bg-stone-50 text-xs font-bold text-stone-700 transition shadow-sm"
          >
            <ClipboardList className="w-4 h-4 text-brand-600" />
            <span>My Orders</span>
          </Link>
        ) : (
          <Link
            to={user.role === 'vendor' ? '/vendor/dashboard' : '/admin/dashboard'}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-stone-200 hover:bg-stone-50 text-xs font-bold text-stone-700 transition shadow-sm"
          >
            <ShieldCheck className="w-4 h-4 text-brand-600" />
            <span>{user.role === 'vendor' ? 'Vendor Dashboard' : 'Admin Dashboard'}</span>
          </Link>
        )}
      </div>

      <div className={`grid grid-cols-1 ${isCustomer ? 'lg:grid-cols-3' : 'md:grid-cols-2'} gap-8`}>
        {/* Account Overview & Edit Form */}
        <div className={isCustomer ? 'lg:col-span-1 space-y-6' : 'contents'}>
          <div className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm">
            <div className="flex items-center gap-3.5 pb-5 border-b border-stone-100">
              <div className="w-12 h-12 rounded-2xl bg-brand-100 text-brand-700 font-extrabold text-lg flex items-center justify-center flex-shrink-0">
                {user.name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-extrabold text-stone-900 truncate">{user.name}</h2>
                <p className="text-xs text-stone-500 truncate">{user.email}</p>
                <span className="inline-flex items-center gap-1 mt-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-brand-50 text-brand-700 border border-brand-200/60">
                  <ShieldCheck className="w-3 h-3" />
                  {user.role}
                </span>
              </div>
            </div>

            <div className="pt-4 space-y-2.5 text-xs text-stone-600">
              <div className="flex items-center justify-between">
                <span className="text-stone-400 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5" /> Email
                </span>
                <span className="font-semibold text-stone-800 truncate max-w-[170px]">{user.email}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-stone-400 flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5" /> Phone
                </span>
                <span className="font-semibold text-stone-800">{user.phone || 'Not added'}</span>
              </div>
              {user.createdAt && (
                <div className="flex items-center justify-between">
                  <span className="text-stone-400 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5" /> Member since
                  </span>
                  <span className="font-semibold text-stone-800">{formatDate(user.createdAt)}</span>
                </div>
              )}
              <div className="flex items-center justify-between pt-1">
                <span className="text-stone-400">Account ID</span>
                <span className="font-mono text-[11px] font-semibold text-stone-600">
                  #{user.id.slice(-8).toUpperCase()}
                </span>
              </div>
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm space-y-4">
            <h3 className="text-sm font-extrabold text-stone-900 flex items-center gap-2 pb-3 border-b border-stone-100">
              <UserIcon className="w-4 h-4 text-brand-600" />
              <span>Edit Details</span>
            </h3>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:bg-white focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 outline-none transition"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Phone Number</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 9876543210"
                className="w-full px-3.5 py-2.5 bg-stone-50 border border-stone-200 rounded-xl text-xs focus:bg-white focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 outline-none transition"
              />
            </div>

            <button
              type="submit"
              disabled={isSavingProfile}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 active:scale-95 transition shadow-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              <span>{isSavingProfile ? 'Saving…' : 'Save Changes'}</span>
            </button>
          </form>
        </div>

        {/* Saved Shipping Addresses (Customer only) */}
        {isCustomer && (
        <div className="lg:col-span-2">
          <div className="bg-white rounded-3xl border border-stone-200/80 p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-5 border-b border-stone-100">
              <div>
                <h2 className="text-base font-extrabold text-stone-900 flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-brand-600" />
                  <span>Saved Shipping Addresses</span>
                </h2>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  Select a saved address in one click when placing orders at checkout
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-brand-600 hover:bg-brand-700 text-white active:scale-95 transition shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showAddForm ? 'Cancel' : 'Add Address'}</span>
              </button>
            </div>

            {showAddForm && (
              <form
                onSubmit={handleAddAddress}
                className="mb-6 p-5 rounded-2xl bg-stone-50 border border-stone-200/80 space-y-4 text-xs"
              >
                <h3 className="text-xs font-extrabold text-stone-900 uppercase tracking-wider">
                  New Shipping Address
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Address Label</label>
                    <input
                      type="text"
                      value={newAddress.label}
                      onChange={(e) => setNewAddress({ ...newAddress, label: e.target.value })}
                      placeholder="Home, Work, Hostel..."
                      className="w-full px-3.5 py-2 bg-white border border-stone-200 rounded-xl text-xs focus:border-brand-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Recipient Full Name</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={newAddress.fullName}
                      onChange={(e) => setNewAddress({ ...newAddress, fullName: e.target.value })}
                      className="w-full px-3.5 py-2 bg-white border border-stone-200 rounded-xl text-xs focus:border-brand-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Phone Number</label>
                    <input
                      type="tel"
                      required
                      minLength={5}
                      value={newAddress.phone}
                      onChange={(e) => setNewAddress({ ...newAddress, phone: e.target.value })}
                      placeholder="+91 9876543210"
                      className="w-full px-3.5 py-2 bg-white border border-stone-200 rounded-xl text-xs focus:border-brand-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Postal Code</label>
                    <input
                      type="text"
                      required
                      minLength={4}
                      value={newAddress.postalCode}
                      onChange={(e) => setNewAddress({ ...newAddress, postalCode: e.target.value })}
                      placeholder="560038"
                      className="w-full px-3.5 py-2 bg-white border border-stone-200 rounded-xl text-xs focus:border-brand-500 outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-stone-700 mb-1">Street Address</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={newAddress.street}
                      onChange={(e) => setNewAddress({ ...newAddress, street: e.target.value })}
                      placeholder="House / Flat No., Street, Landmark"
                      className="w-full px-3.5 py-2 bg-white border border-stone-200 rounded-xl text-xs focus:border-brand-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">City</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={newAddress.city}
                      onChange={(e) => setNewAddress({ ...newAddress, city: e.target.value })}
                      placeholder="Bengaluru"
                      className="w-full px-3.5 py-2 bg-white border border-stone-200 rounded-xl text-xs focus:border-brand-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">State</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={newAddress.state}
                      onChange={(e) => setNewAddress({ ...newAddress, state: e.target.value })}
                      placeholder="Karnataka"
                      className="w-full px-3.5 py-2 bg-white border border-stone-200 rounded-xl text-xs focus:border-brand-500 outline-none"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs text-stone-600 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={newAddress.isDefault}
                    onChange={(e) => setNewAddress({ ...newAddress, isDefault: e.target.checked })}
                  />
                  <span>Set as my default shipping address</span>
                </label>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isAddingAddr}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 active:scale-95 transition disabled:opacity-50"
                  >
                    {isAddingAddr ? 'Saving…' : 'Save Address'}
                  </button>
                </div>
              </form>
            )}

            {addresses.length === 0 ? (
              <div className="py-12 text-center border border-dashed border-stone-200 rounded-2xl bg-stone-50/50">
                <MapPin className="w-8 h-8 text-stone-300 mx-auto mb-2" />
                <p className="text-xs font-bold text-stone-700">No saved addresses yet</p>
                <p className="text-[11px] text-stone-400 mt-1">
                  Add a shipping address here to auto-fill it during checkout.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {addresses.map((addr) => (
                  <div
                    key={addr.id}
                    className={`p-4 rounded-2xl border transition flex flex-col justify-between ${
                      addr.isDefault
                        ? 'bg-brand-50/40 border-brand-200'
                        : 'bg-stone-50/60 border-stone-200/80'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-white border border-stone-200 text-stone-700">
                          {addr.label || 'Home'}
                        </span>
                        {addr.isDefault && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <CheckCircle2 className="w-3 h-3" /> Default
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-bold text-stone-900">{addr.fullName}</p>
                      <p className="text-xs text-stone-600 mt-1 leading-relaxed">
                        {addr.street}, {addr.city}, {addr.state} — {addr.postalCode}
                      </p>
                      <p className="text-[11px] text-stone-500 mt-1">{addr.country} • {addr.phone}</p>
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-4 pt-3 border-t border-stone-200/70 text-[11px]">
                      {!addr.isDefault ? (
                        <button
                          type="button"
                          onClick={() => handleSetDefault(addr.id)}
                          className="font-bold text-brand-600 hover:text-brand-700 transition"
                        >
                          Set as default
                        </button>
                      ) : (
                        <span className="text-stone-400 font-medium">Used at checkout</span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteAddress(addr.id)}
                        className="inline-flex items-center gap-1 font-semibold text-rose-600 hover:text-rose-700 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        )}
      </div>
    </div>
  );
};
