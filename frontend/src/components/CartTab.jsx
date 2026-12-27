import { useEffect, useState } from 'react';
import { api } from '../api';
import { useToast } from './Toast.jsx';
import {
  ShoppingCart,
  Trash,
  RefreshCw,
  Store,
  Clock,
  Shield,
  Check,
  Plus,
  Minus,
  Lamp,
} from './icons.jsx';
import VegMark from './VegMark.jsx';
import { inr } from '../format.js';

function countItems(c) {
  return (c?.items || []).reduce((n, i) => n + (i.quantity || 0), 0);
}

export default function CartTab({ cart, refreshCart, onOrderPlaced, onBrowse }) {
  const toast = useToast();
  const [preview, setPreview] = useState(null);
  const [confirmHigh, setConfirmHigh] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [changingId, setChangingId] = useState(null);
  const [selectedKey, setSelectedKey] = useState('');

  // Carts are kept per restaurant. Fall back to a single cart for older payloads.
  const carts =
    Array.isArray(cart?.carts) && cart.carts.length > 0
      ? cart.carts
      : cart?.items?.length
        ? [
            {
              restaurant: cart.restaurant,
              items: cart.items,
              subtotal: cart.subtotal,
              delivery_fee: cart.delivery_fee ?? 30,
              total_amount: cart.total_amount,
              estimated_eta_minutes: cart.estimated_eta_minutes,
            },
          ]
        : [];

  const itemCount = carts.reduce((n, c) => n + countItems(c), 0);
  const activeId = carts.some((c) => c.restaurant?.id === selectedKey)
    ? selectedKey
    : carts[0]?.restaurant?.id || '';
  const active = carts.find((c) => c.restaurant?.id === activeId) || null;
  const items = active?.items || [];

  // Any change to the selected cart makes an old preview stale.
  const signature =
    JSON.stringify(items.map((i) => [i.dish_id, i.quantity])) + '|' + activeId;

  useEffect(() => {
    setPreview(null);
    setConfirmHigh(false);
  }, [signature]);

  async function handleClear() {
    if (clearing || placing || !activeId) return;
    setClearing(true);
    try {
      await api(`/api/cart?restaurant_id=${encodeURIComponent(activeId)}`, {
        method: 'DELETE',
      });
      await refreshCart();
      setPreview(null);
      toast('Cart cleared', 'success');
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error');
    } finally {
      setClearing(false);
    }
  }

  async function handleQty(item, nextQty) {
    if (changingId) return;
    setChangingId(item.dish_id);
    try {
      await api('/api/cart/item', {
        method: 'POST',
        body: { dish_id: item.dish_id, quantity: nextQty },
      });
      await refreshCart();
      if (nextQty === 0) toast(`${item.name} removed from cart`, 'success');
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error');
    } finally {
      setChangingId(null);
    }
  }

  async function handlePreview() {
    if (previewing || items.length === 0 || !activeId) return;
    setPreviewing(true);
    try {
      const res = await api('/api/order/preview', {
        method: 'POST',
        body: { restaurant_id: activeId, high_value_confirmed: confirmHigh },
      });
      setPreview(res);
      if (res?.requires_high_value_confirm) setConfirmHigh(false);
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error');
    } finally {
      setPreviewing(false);
    }
  }

  async function handlePlace() {
    if (placing || !preview) return;
    setPlacing(true);
    try {
      const res = await api('/api/order/place', {
        method: 'POST',
        body: {
          confirmation_id: preview.confirmation_id,
          high_value_confirmed: preview.requires_high_value_confirm ? confirmHigh : false,
        },
      });
      setPreview(null);
      setConfirmHigh(false);
      toast(`Order ${res.order_id} placed! Tracking it now.`, 'success');
      onOrderPlaced(res.order_id);
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error');
    } finally {
      setPlacing(false);
    }
  }

  const needsHighValue = Boolean(preview?.requires_high_value_confirm);
  const canPlace = Boolean(preview) && (!needsHighValue || confirmHigh) && !placing;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-200 px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-bold tracking-tight text-ink-950">Live Cart</h2>
          {itemCount > 0 && (
            <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-bold text-orange-800">
              {itemCount} item{itemCount > 1 ? 's' : ''}
            </span>
          )}
          {carts.length > 1 && (
            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-500">
              {carts.length} restaurants
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={refreshCart}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-500 transition hover:bg-stone-50 hover:text-ink-900"
            title="Refresh cart"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={!active || clearing}
            title={carts.length > 1 ? 'Clear this restaurant from the cart' : 'Clear cart'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-500 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{clearing ? 'Clearing…' : 'Clear'}</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        {carts.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-amber-100 to-orange-100 text-orange-700 ring-8 ring-amber-50">
              <ShoppingCart className="h-8 w-8" />
            </div>
            <h3 className="mt-4 font-display text-xl font-bold tracking-tight text-ink-950">
              Your cart is empty
            </h3>
            <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-stone-500">
              Make a wish in the chat, or browse restaurants and add a safe dish to your cart.
            </p>
            <button
              type="button"
              onClick={onBrowse}
              className="mt-5 inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 shadow-sm transition hover:border-amber-300 hover:bg-amber-50 hover:text-ink-900"
            >
              <Store className="h-4 w-4" />
              Browse restaurants
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Per-restaurant cart picker */}
            {carts.length > 1 && (
              <div className="space-y-2.5">
                <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs leading-relaxed text-ink-800">
                  <Lamp className="mt-0.5 h-4 w-4 shrink-0 text-orange-600" />
                  <p>
                    Your cart is kept separate for each restaurant. Pick one to preview and
                    order. Each restaurant becomes its own order.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {carts.map((c) => {
                    const selected = c.restaurant?.id === activeId;
                    return (
                      <button
                        key={c.restaurant?.id}
                        type="button"
                        onClick={() => setSelectedKey(c.restaurant?.id || '')}
                        aria-pressed={selected}
                        className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                          selected
                            ? 'border-ink-900 bg-ink-900 text-stone-50 shadow-sm'
                            : 'border-stone-200 bg-white text-stone-700 hover:border-amber-300 hover:bg-amber-50'
                        }`}
                      >
                        <Store className="h-3.5 w-3.5" />
                        <span className="max-w-[140px] truncate">
                          {c.restaurant?.name || 'Restaurant'}
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                            selected
                              ? 'bg-amber-300 text-ink-950'
                              : 'bg-stone-100 text-stone-600'
                          }`}
                        >
                          {countItems(c)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {active && (
              <>
                {active.restaurant?.name && (
                  <div className="flex items-center gap-2 rounded-xl bg-stone-50 px-3.5 py-2.5 text-xs font-medium text-stone-600">
                    <Store className="h-4 w-4 text-orange-600" />
                    Ordering from{' '}
                    <span className="font-bold text-ink-950">{active.restaurant.name}</span>
                  </div>
                )}

                {/* Item list */}
                <div className="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-white">
                  {items.map((it) => (
                    <div key={it.dish_id} className="px-3.5 py-3">
                      <div className="flex items-start gap-3">
                        <VegMark type={it.veg_type} className="mt-0.5" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold leading-snug text-stone-900">
                            {it.name}
                          </p>
                          <p className="mt-0.5 text-xs text-stone-500">{inr(it.price)} each</p>
                        </div>
                        <p className="shrink-0 text-sm font-bold text-ink-950">
                          {inr(it.total ?? it.price * it.quantity)}
                        </p>
                      </div>
                      <div className="mt-2 flex items-center justify-between pl-6">
                        <span className="text-[11px] font-medium text-stone-400">Quantity</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleQty(it, it.quantity - 1)}
                            disabled={changingId === it.dish_id}
                            aria-label={`Remove one ${it.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-stone-200 bg-white text-stone-700 transition hover:border-orange-300 hover:bg-orange-50 disabled:opacity-50"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <span className="w-6 text-center text-xs font-bold tabular-nums text-ink-950">
                            {it.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleQty(it, it.quantity + 1)}
                            disabled={changingId === it.dish_id}
                            aria-label={`Add one more ${it.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink-800 text-white transition hover:bg-ink-700 disabled:opacity-50"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Totals */}
                <div className="rounded-2xl border border-stone-200 bg-stone-50 px-4 py-3.5 text-sm">
                  <div className="flex items-center justify-between py-1 text-stone-600">
                    <span>Subtotal</span>
                    <span className="font-semibold text-ink-950">{inr(active.subtotal)}</span>
                  </div>
                  <div className="flex items-center justify-between py-1 text-stone-600">
                    <span>Delivery fee</span>
                    <span className="font-semibold text-ink-950">
                      {inr(active.delivery_fee ?? 30)}
                    </span>
                  </div>
                  <div className="my-2 border-t border-dashed border-stone-200" />
                  <div className="flex items-center justify-between py-1">
                    <span className="font-bold text-ink-950">Total</span>
                    <span className="text-base font-extrabold text-ink-950">
                      {inr(active.total_amount)}
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-1.5 text-xs text-stone-500">
                    <Clock className="h-3.5 w-3.5 text-orange-600" />
                    Estimated delivery in{' '}
                    <span className="font-semibold text-stone-700">
                      {active.estimated_eta_minutes || 0} min
                    </span>
                  </div>
                </div>

                {/* Preview button */}
                {!preview && (
                  <button
                    type="button"
                    onClick={handlePreview}
                    disabled={previewing}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-ink-900 px-4 py-3 text-sm font-semibold text-stone-50 shadow-sm shadow-ink-900/20 transition hover:bg-ink-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {previewing ? 'Preparing preview…' : 'Preview Order'}
                  </button>
                )}

                {/* Order preview */}
                {preview && (
                  <div className="animate-fade-up rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold tracking-tight text-ink-950">
                        Order Preview
                      </h3>
                      <span className="rounded-full border border-amber-200 bg-white px-2.5 py-1 font-mono text-[11px] font-bold text-orange-800">
                        {preview.confirmation_id}
                      </span>
                    </div>

                    {preview.restaurant?.name && (
                      <p className="mt-1 text-xs text-stone-500">
                        From{' '}
                        <span className="font-semibold text-stone-700">
                          {preview.restaurant.name}
                        </span>
                      </p>
                    )}

                    <div className="mt-3 space-y-1.5 rounded-xl border border-amber-100 bg-white px-3 py-2.5 text-xs">
                      {(preview.items || []).map((it) => (
                        <div
                          key={it.dish_id}
                          className="flex items-start justify-between gap-2"
                        >
                          <span className="text-stone-700">
                            <span className="font-semibold">{it.quantity}×</span> {it.name}
                          </span>
                          <span className="shrink-0 font-semibold text-ink-950">
                            {inr(it.total ?? it.price * it.quantity)}
                          </span>
                        </div>
                      ))}
                      <div className="mt-2 space-y-1 border-t border-dashed border-stone-200 pt-2">
                        <div className="flex justify-between text-stone-500">
                          <span>Subtotal</span>
                          <span className="font-semibold text-stone-800">
                            {inr(preview.subtotal)}
                          </span>
                        </div>
                        <div className="flex justify-between text-stone-500">
                          <span>Delivery fee</span>
                          <span className="font-semibold text-stone-800">
                            {inr(preview.delivery_fee ?? 30)}
                          </span>
                        </div>
                        <div className="flex justify-between pt-1 text-sm font-extrabold text-ink-950">
                          <span>Total</span>
                          <span>{inr(preview.total_amount)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 space-y-1 text-xs text-stone-500">
                      {preview.delivery_address && (
                        <p>
                          Deliver to:{' '}
                          <span className="font-medium text-stone-700">
                            {preview.delivery_address}
                          </span>
                        </p>
                      )}
                      <p className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-orange-600" />
                        Estimated delivery in{' '}
                        <span className="font-semibold text-stone-700">
                          {preview.estimated_eta_minutes || 0} min
                        </span>
                      </p>
                    </div>

                    {needsHighValue && (
                      <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3">
                        <div className="flex items-start gap-2">
                          <Shield className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                          <div>
                            <p className="text-xs font-bold text-amber-900">
                              High-value order: above ₹2,000
                            </p>
                            <p className="mt-0.5 text-xs leading-relaxed text-amber-800">
                              This order total is {inr(preview.total_amount)}. Please confirm
                              below before placing it.
                            </p>
                          </div>
                        </div>
                        <label className="mt-2.5 flex cursor-pointer items-start gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2.5">
                          <input
                            type="checkbox"
                            checked={confirmHigh}
                            onChange={(e) => setConfirmHigh(e.target.checked)}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-orange-600"
                          />
                          <span className="text-xs font-semibold text-stone-800">
                            I confirm this high-value order of {inr(preview.total_amount)}.
                          </span>
                        </label>
                      </div>
                    )}

                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                      <button
                        type="button"
                        onClick={handlePlace}
                        disabled={!canPlace}
                        className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm shadow-orange-200 transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {placing ? (
                          'Placing order…'
                        ) : (
                          <>
                            <Check className="h-4 w-4" />
                            Place Order
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handlePreview}
                        disabled={previewing || placing}
                        className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-600 transition hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {previewing ? 'Refreshing…' : 'Re-preview'}
                      </button>
                    </div>
                    <p className="mt-2 text-[11px] text-stone-400">
                      Preview is valid for 10 minutes. A new preview replaces the old one. Only
                      this restaurant's items are ordered.
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
