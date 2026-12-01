import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ShoppingBag,
  ShoppingCart,
  Search,
  User,
  LogOut,
  LayoutDashboard,
  Package,
  Store,
  ShieldCheck,
  ClipboardList,
  Wallet
} from 'lucide-react';
import { useAppDispatch, useAppSelector } from '../../store';
import { logout } from '../../store/authSlice';
import { addToast } from '../../store/toastSlice';
import { NotificationBell } from './NotificationBell';

export const Navbar: React.FC = () => {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const [searchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState(searchParams.get('search') || '');
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const auth = useAppSelector((state) => state.auth);
  const cartItems = useAppSelector((state) => state.cart.items);
  const cartCount = cartItems.reduce((acc, i) => acc + i.qty, 0);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/?search=${encodeURIComponent(searchQuery.trim())}`);
    } else {
      navigate('/');
    }
  };

  const handleLogout = () => {
    dispatch(logout());
    dispatch(addToast({ type: 'info', message: 'You have been logged out' }));
    setDropdownOpen(false);
    navigate('/');
  };

  return (
    <header className="sticky top-0 z-40 bg-sand-50/90 backdrop-blur-md border-b border-sand-200 shadow-sm">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-4">
          {/* Brand Logo */}
          <Link to="/" className="flex items-center gap-2.5 flex-shrink-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-brand-700 via-brand-600 to-brand-500 flex items-center justify-center text-white shadow-sm shadow-brand-500/20">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <span className="text-xl font-display font-semibold tracking-tight text-stone-900 block leading-tight">
                Nex<span className="text-brand-600">Vendor</span>
              </span>
              <span className="text-[10px] font-semibold tracking-wider text-stone-400 uppercase block leading-none">
                Makers & sellers
              </span>
            </div>
          </Link>

          {/* Search Bar */}
          <form onSubmit={handleSearch} className="flex-1 max-w-lg hidden sm:block">
            <div className="relative">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search for ceramics, coffee, prints, tools..."
                className="w-full pl-9 pr-4 py-2 bg-white/70 hover:bg-white focus:bg-white text-xs rounded-xl border border-sand-200 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 transition-all outline-none text-stone-800 placeholder-stone-400"
              />
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-2.5" />
            </div>
          </form>

          {/* Right Controls */}
          <div className="flex items-center gap-3">
            {auth.user && <NotificationBell />}

            {/* Cart Link */}
            <Link
              to="/cart"
              className="relative p-2 rounded-xl text-stone-600 hover:text-stone-900 hover:bg-stone-100 transition active:scale-95"
              title="Shopping Cart"
            >
              <ShoppingCart className="w-5 h-5" />
              {cartCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-brand-600 text-white font-bold text-[10px] w-5 h-5 rounded-full flex items-center justify-center shadow-sm">
                  {cartCount > 99 ? '99+' : cartCount}
                </span>
              )}
            </Link>

            {/* User Account / Navigation */}
            {auth.user ? (
              <div className="relative">
                <button
                  onClick={() => setDropdownOpen(!dropdownOpen)}
                  className="flex items-center gap-2 p-1.5 rounded-xl border border-stone-200/80 hover:bg-stone-50 transition"
                >
                  <div className="w-7 h-7 rounded-lg bg-brand-100 text-brand-700 font-bold text-xs flex items-center justify-center">
                    {auth.user.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="text-left hidden md:block pr-1">
                    <p className="text-xs font-semibold text-stone-800 leading-tight truncate max-w-[100px]">
                      {auth.user.name}
                    </p>
                    <p className="text-[10px] font-medium text-stone-400 uppercase tracking-wider">
                      {auth.user.role}
                    </p>
                  </div>
                </button>

                {dropdownOpen && (
                  <div
                    className="absolute right-0 mt-2 w-56 bg-white rounded-2xl shadow-xl border border-stone-100 py-2 z-50 animate-scale-up"
                    onMouseLeave={() => setDropdownOpen(false)}
                  >
                    <div className="px-4 py-2 border-b border-stone-100">
                      <p className="text-xs font-bold text-stone-900 truncate">{auth.user.name}</p>
                      <p className="text-[11px] text-stone-500 truncate">{auth.user.email}</p>
                    </div>

                    <Link
                      to="/profile"
                      onClick={() => setDropdownOpen(false)}
                      className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                    >
                      <User className="w-4 h-4 text-stone-400" />
                      <span>My Profile</span>
                    </Link>

                    {/* Role-specific Links */}
                    {auth.user.role === 'customer' && (
                      <Link
                        to="/my-orders"
                        onClick={() => setDropdownOpen(false)}
                        className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                      >
                        <ClipboardList className="w-4 h-4 text-stone-400" />
                        <span>My Orders</span>
                      </Link>
                    )}

                    {auth.user.role === 'vendor' && (
                      <>
                        <Link
                          to="/vendor/dashboard"
                          onClick={() => setDropdownOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                        >
                          <LayoutDashboard className="w-4 h-4 text-brand-600" />
                          <span>Vendor Dashboard</span>
                        </Link>
                        <Link
                          to="/vendor/products"
                          onClick={() => setDropdownOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                        >
                          <Package className="w-4 h-4 text-brand-600" />
                          <span>My Products</span>
                        </Link>
                        <Link
                          to="/vendor/orders"
                          onClick={() => setDropdownOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                        >
                          <ClipboardList className="w-4 h-4 text-brand-600" />
                          <span>Vendor Orders</span>
                        </Link>
                        <Link
                          to="/vendor/earnings"
                          onClick={() => setDropdownOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                        >
                          <Wallet className="w-4 h-4 text-brand-600" />
                          <span>Earnings and Payouts</span>
                        </Link>
                        <Link
                          to="/vendor/onboarding"
                          onClick={() => setDropdownOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                        >
                          <Store className="w-4 h-4 text-brand-600" />
                          <span>Store Settings & KYC</span>
                        </Link>
                      </>
                    )}

                    {auth.user.role === 'admin' && (
                      <>
                        <Link
                          to="/admin/dashboard"
                          onClick={() => setDropdownOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                        >
                          <LayoutDashboard className="w-4 h-4 text-brand-600" />
                          <span>Admin Dashboard</span>
                        </Link>
                        <Link
                          to="/admin/vendors"
                          onClick={() => setDropdownOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                        >
                          <ShieldCheck className="w-4 h-4 text-brand-600" />
                          <span>Vendor Approvals</span>
                        </Link>
                        <Link
                          to="/admin/orders"
                          onClick={() => setDropdownOpen(false)}
                          className="flex items-center gap-2 px-4 py-2 text-xs text-stone-700 hover:bg-stone-50 font-medium"
                        >
                          <ClipboardList className="w-4 h-4 text-brand-600" />
                          <span>All Marketplace Orders</span>
                        </Link>
                      </>
                    )}

                    <div className="border-t border-stone-100 my-1" />

                    <button
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2 px-4 py-2 text-xs text-rose-600 hover:bg-rose-50 font-medium text-left"
                    >
                      <LogOut className="w-4 h-4 text-rose-500" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  to="/login"
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-stone-700 hover:text-stone-900 hover:bg-stone-100 transition"
                >
                  Log In
                </Link>
                <Link
                  to="/register"
                  className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-brand-600 text-white hover:bg-brand-700 transition shadow-sm active:scale-95"
                >
                  Register
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
