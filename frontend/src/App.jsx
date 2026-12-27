import { useCallback, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api';
import AuthPage from './components/AuthPage.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import CartTab from './components/CartTab.jsx';
import RestaurantsTab from './components/RestaurantsTab.jsx';
import OrderTrackerTab from './components/OrderTrackerTab.jsx';
import { useToast } from './components/Toast.jsx';
import {
  Lamp,
  ShoppingCart,
  Store,
  Truck,
  LogOut,
  MapPin,
  Shield,
  AlertTriangle,
} from './components/icons.jsx';
import { DIET_LABELS, allergenLabel, asList } from './format.js';

const EMPTY_CART = {
  items: [],
  subtotal: 0,
  delivery_fee: 0,
  total_amount: 0,
  restaurant: null,
  estimated_eta_minutes: 0,
  carts: [],
};

const ORDER_KEY = 'twiggy_active_order';
const ACTIVE_STATUSES = new Set(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']);

const TABS = [
  { id: 'cart', label: 'Live Cart & Checkout', short: 'Cart', Icon: ShoppingCart },
  { id: 'restaurants', label: 'Browse Restaurants', short: 'Browse', Icon: Store },
  { id: 'tracker', label: 'Order Tracker', short: 'Track', Icon: Truck },
];

function getSavedOrder() {
  try {
    return localStorage.getItem(ORDER_KEY);
  } catch {
    return null;
  }
}

function saveOrder(id) {
  try {
    if (id) localStorage.setItem(ORDER_KEY, id);
    else localStorage.removeItem(ORDER_KEY);
  } catch {
    // ignore
  }
}

export default function App() {
  const toast = useToast();
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState(null);
  const [tab, setTab] = useState('cart');
  const [cart, setCart] = useState(EMPTY_CART);
  const [orderId, setOrderId] = useState(getSavedOrder);
  const [orders, setOrders] = useState([]);
  const [liveOrder, setLiveOrder] = useState(null);

  const logout = useCallback(() => {
    setToken(null);
    saveOrder(null);
    setUser(null);
    setCart(EMPTY_CART);
    setOrderId(null);
    setOrders([]);
    setTab('cart');
  }, []);

  const refreshCart = useCallback(async () => {
    try {
      const data = await api('/api/cart');
      setCart(data || EMPTY_CART);
      return data;
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error');
      return null;
    }
  }, [toast]);

  const refreshOrders = useCallback(async () => {
    try {
      const data = await api('/api/orders');
      const list = Array.isArray(data) ? data : [];
      setOrders(list);
      return list;
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error');
      return [];
    }
  }, [toast]);

  // Restore session on first load.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!getToken()) {
        setBooting(false);
        return;
      }
      try {
        const me = await api('/api/auth/me');
        if (!cancelled) setUser(me);
      } catch {
        if (!cancelled) {
          setToken(null);
          setUser(null);
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load carts and orders once the user is known.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    refreshCart();

    (async () => {
      const list = await refreshOrders();
      if (cancelled) return;
      // Restore the saved order if it belongs to this user.
      // Otherwise pick the newest running order, or the newest order.
      const saved = getSavedOrder();
      const running = list.find((o) => ACTIVE_STATUSES.has(o.status));
      let next = null;
      if (saved && list.some((o) => o.order_id === saved)) next = saved;
      else if (running) next = running.order_id;
      setOrderId(next);
      saveOrder(next);
    })();

    return () => {
      cancelled = true;
    };
  }, [user, refreshCart, refreshOrders]);

  // G3: live order status pushed from the tracker's SSE stream, shown in chat too.
  useEffect(() => {
    const onStatus = (e) => setLiveOrder(e.detail || null);
    window.addEventListener('twiggy:order-status', onStatus);
    return () => window.removeEventListener('twiggy:order-status', onStatus);
  }, []);

  // Global 401 handler: kick back to the login screen.
  useEffect(() => {
    const onUnauthorized = () => {
      logout();
      toast('Your session expired. Please log in again.', 'error');
    };
    window.addEventListener('twiggy:unauthorized', onUnauthorized);
    return () => window.removeEventListener('twiggy:unauthorized', onUnauthorized);
  }, [logout, toast]);

  function handleAuth(data) {
    setToken(data?.token);
    setUser(data?.user || null);
    setTab('cart');
    if (data?.user?.name) toast(`Welcome, ${data.user.name}!`, 'success');
  }

  function handleOrderPlaced(id) {
    setOrderId(id);
    saveOrder(id);
    setTab('tracker');
    refreshCart();
    refreshOrders();
  }

  function selectOrder(id) {
    setOrderId(id);
    saveOrder(id);
  }

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-ink-950">
        <div className="flex flex-col items-center gap-3">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-200 via-amber-400 to-orange-500 text-ink-950 shadow-lg shadow-amber-900/40">
            <Lamp className="h-7 w-7" />
          </div>
          <div className="h-1 w-32 overflow-hidden rounded-full bg-white/10">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-amber-400" />
          </div>
          <p className="text-xs font-medium tracking-wide text-amber-200/70">Rubbing the lamp…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthPage onAuth={handleAuth} />;
  }

  const cartCount = (cart.items || []).reduce((n, i) => n + (i.quantity || 0), 0);
  const allergens = asList(user.allergens).map((a) => String(a).toLowerCase());
  const initial = (user.name || user.email || '?').trim().charAt(0).toUpperCase();

  return (
    <div className="flex min-h-screen flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-amber-400/25 bg-gradient-to-r from-ink-950 via-ink-900 to-ink-800 text-stone-50 shadow-[0_14px_40px_-24px_rgba(21,16,43,0.9)]">
        <div className="mx-auto flex w-full max-w-[1500px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 lg:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-200 via-amber-400 to-orange-500 text-ink-950 shadow-sm shadow-amber-900/40">
              <Lamp className="h-5 w-5" />
            </div>
            <div>
              <p className="font-display text-lg font-bold leading-tight tracking-tight text-amber-50">
                Twiggy Genie
              </p>
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-amber-200/70">
                Wish it · eat it
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 py-1 pl-1 pr-3 ring-1 ring-white/10">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-300 font-display text-xs font-bold text-ink-950">
                {initial}
              </span>
              <span className="max-w-[104px] truncate text-sm font-semibold text-stone-50 sm:max-w-[160px]">
                {user.name || user.email}
              </span>
            </span>

            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-stone-100">
              <MapPin className="h-3 w-3 text-amber-300" />
              {user.city}
            </span>

            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/25">
              <Shield className="h-3 w-3" />
              {DIET_LABELS[user.diet] || user.diet}
            </span>

            {allergens.length > 0 ? (
              allergens.map((a) => (
                <span
                  key={a}
                  title="Allergen on your profile"
                  className="inline-flex items-center gap-1 rounded-full border border-amber-400/40 bg-amber-400/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200"
                >
                  <AlertTriangle className="h-3 w-3" />
                  {allergenLabel(a)}
                </span>
              ))
            ) : (
              <span className="hidden rounded-full border border-white/15 px-2.5 py-1 text-[11px] font-medium text-stone-300 sm:inline">
                No allergens
              </span>
            )}

            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-stone-100 transition hover:bg-white/10 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>
        </div>
      </header>

      {/* Workspace */}
      <main className="mx-auto grid w-full max-w-[1500px] grid-cols-1 flex-1 gap-4 p-4 lg:grid-cols-2 lg:gap-5 lg:p-6">
        <div className="min-w-0 h-[70vh] min-h-[520px] lg:h-[calc(100vh-7.5rem)]">
          <ChatPanel user={user} onCartUpdate={setCart} liveOrder={liveOrder} />
        </div>

        <div className="flex min-w-0 h-[78vh] min-h-[560px] flex-col overflow-hidden rounded-3xl border border-stone-200 bg-white shadow-[0_22px_60px_-40px_rgba(33,26,64,0.5)] lg:h-[calc(100vh-7.5rem)]">
          {/* Tabs */}
          <div
            className="flex shrink-0 border-b border-stone-200 bg-stone-50/70"
            role="tablist"
            aria-label="Workspace tabs"
          >
            {TABS.map(({ id, label, short, Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(id)}
                  className={`relative flex flex-1 items-center justify-center gap-2 border-b-2 px-2 py-3 text-sm font-semibold transition sm:px-3 ${
                    active
                      ? 'border-orange-500 bg-orange-50/80 text-ink-900'
                      : 'border-transparent text-stone-500 hover:bg-stone-50 hover:text-ink-900'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="hidden sm:inline">{label}</span>
                  <span className="sm:hidden">{short}</span>
                  {id === 'cart' && cartCount > 0 && (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-ink-900 px-1.5 text-[10px] font-bold text-amber-200">
                      {cartCount}
                    </span>
                  )}
                  {id === 'tracker' && orderId && (
                    <span
                      className="h-2 w-2 animate-pulse rounded-full bg-emerald-500"
                      title="Order being tracked"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab content */}
          <div className="min-h-0 flex-1">
            {tab === 'cart' && (
              <CartTab
                cart={cart}
                refreshCart={refreshCart}
                onOrderPlaced={handleOrderPlaced}
                onBrowse={() => setTab('restaurants')}
              />
            )}
            {tab === 'restaurants' && <RestaurantsTab cart={cart} onCartUpdate={setCart} />}
            {tab === 'tracker' && (
              <OrderTrackerTab
                orderId={orderId}
                orders={orders}
                onSelectOrder={selectOrder}
                refreshOrders={refreshOrders}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
