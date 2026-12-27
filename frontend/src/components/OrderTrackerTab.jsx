import { useEffect, useState } from 'react';
import { api, API_URL, getToken } from '../api';
import { useToast } from './Toast.jsx';
import { Truck, Clock, MapPin, Check, X, AlertTriangle, RefreshCw, Lamp } from './icons.jsx';
import { asList, inr } from '../format.js';

const STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

const STATUS_LABELS = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

const STATUS_STYLES = {
  PLACED: 'border-blue-200 bg-blue-50 text-blue-700',
  ACCEPTED: 'border-sky-200 bg-sky-50 text-sky-700',
  PREPARING: 'border-amber-200 bg-amber-50 text-amber-800',
  OUT_FOR_DELIVERY: 'border-orange-200 bg-orange-50 text-orange-800',
  DELIVERED: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  CANCELLED: 'border-red-200 bg-red-50 text-red-700',
};

const ACTIVE = new Set(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']);

function StatusBadge({ status }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
        STATUS_STYLES[status] || 'border-stone-200 bg-stone-50 text-stone-600'
      }`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {STATUS_LABELS[status] || status}
    </span>
  );
}

function Stepper({ status }) {
  const cancelled = status === 'CANCELLED';
  const idx = cancelled ? -1 : Math.max(0, STEPS.indexOf(status));

  return (
    <div className="flex items-start">
      {STEPS.map((step, i) => {
        const done = !cancelled && i < idx;
        const current = !cancelled && i === idx;
        const reachedLine = !cancelled && i <= idx;

        return (
          <div key={step} className="relative flex flex-1 flex-col items-center">
            {i > 0 && (
              <div
                className={`absolute left-[-50%] top-3.5 h-0.5 w-full -translate-y-1/2 rounded ${
                  reachedLine ? 'bg-emerald-500' : 'bg-stone-200'
                }`}
                aria-hidden="true"
              />
            )}
            <div
              className={`relative z-10 flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-bold transition ${
                cancelled
                  ? 'border-2 border-stone-200 bg-stone-100 text-stone-400'
                  : done
                    ? 'bg-emerald-500 text-white shadow-sm shadow-emerald-200'
                    : current
                      ? 'bg-orange-500 text-white shadow-sm shadow-orange-200 ring-4 ring-orange-100'
                      : 'border-2 border-stone-200 bg-white text-stone-400'
              }`}
            >
              {cancelled ? (
                i + 1
              ) : done ? (
                <Check className="h-3.5 w-3.5" />
              ) : current ? (
                i === STEPS.length - 1 ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
                )
              ) : (
                i + 1
              )}
            </div>
            <p
              className={`mt-2 max-w-[72px] text-center text-[10px] font-semibold leading-tight sm:max-w-none sm:text-[11px] ${
                cancelled
                  ? 'text-stone-400'
                  : done || current
                    ? 'text-stone-800'
                    : 'text-stone-400'
              }`}
            >
              {STATUS_LABELS[step]}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export default function OrderTrackerTab({
  orderId,
  orders = [],
  onSelectOrder,
  refreshOrders,
}) {
  const toast = useToast();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(Boolean(orderId));
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const terminal = Boolean(order) && !ACTIVE.has(order.status);

  // Reset the view when we switch to a different order.
  useEffect(() => {
    setOrder(null);
    setError('');
    setLoading(Boolean(orderId));
  }, [orderId]);

  // G3: live tracking over Server-Sent Events. The server pushes a 'status' event whenever
  // the simulated status changes (and closes on DELIVERED/CANCELLED). Reconnects on drops.
  useEffect(() => {
    if (!orderId) return;
    let alive = true;
    let controller = new AbortController();
    let retryTimer = null;
    let terminalSeen = false;

    async function readStream() {
      const token = getToken();
      let res;
      try {
        res = await fetch(`${API_URL}/api/orders/${encodeURIComponent(orderId)}/stream`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
      } catch (err) {
        if (!alive || err?.name === 'AbortError') return;
        retryTimer = window.setTimeout(connect, 3000);
        return;
      }

      if (!alive) return;
      if (res.status === 401) {
        window.dispatchEvent(new Event('twiggy:unauthorized'));
        return;
      }
      if (!res.ok || !res.body) {
        setLoading(false);
        setError(res.status === 404 ? 'Order not found' : 'Could not load this order');
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (alive) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n\n')) !== -1) {
            const raw = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            for (const line of raw.split('\n')) {
              if (!line.startsWith('data:')) continue;
              const payload = line.slice(5).trim();
              if (!payload) continue;
              let ev;
              try {
                ev = JSON.parse(payload);
              } catch {
                continue;
              }
              if (ev.type === 'status' && ev.order) {
                setOrder(ev.order);
                setLoading(false);
                setError('');
                window.dispatchEvent(
                  new CustomEvent('twiggy:order-status', { detail: ev.order })
                );
                if (!ACTIVE.has(ev.order.status)) {
                  terminalSeen = true;
                  if (refreshOrders) refreshOrders();
                }
              }
            }
          }
        }
      } catch {
        // Aborted or network drop; handled below.
      }
      if (alive && !terminalSeen) {
        retryTimer = window.setTimeout(connect, 2000);
      }
    }

    function connect() {
      if (!alive) return;
      controller = new AbortController();
      readStream();
    }

    connect();

    return () => {
      alive = false;
      if (retryTimer) window.clearTimeout(retryTimer);
      controller.abort();
    };
  }, [orderId, reloadKey, refreshOrders]);

  function refreshAll() {
    setReloadKey((k) => k + 1);
    if (refreshOrders) refreshOrders();
  }

  async function handleCancel() {
    if (!order || cancelling) return;
    setCancelling(true);
    try {
      const res = await api(`/api/orders/${encodeURIComponent(order.order_id)}/cancel`, {
        method: 'POST',
      });
      setOrder((prev) => (prev ? { ...prev, status: res?.status || 'CANCELLED' } : prev));
      toast(res?.message || 'Order cancelled', 'success');
      if (refreshOrders) refreshOrders();
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error');
      // Re-fetch so the status shown matches the server.
      refreshAll();
    } finally {
      setCancelling(false);
    }
  }

  const canCancel = Boolean(order) && (order.status === 'PLACED' || order.status === 'ACCEPTED');
  const items = asList(order?.items);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-stone-200 px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-bold tracking-tight text-ink-950">Order Tracker</h2>
          {orderId && (
            <span className="hidden truncate font-mono text-[11px] font-semibold text-stone-400 sm:inline">
              {orderId}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={refreshAll}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-500 transition hover:bg-stone-50 hover:text-ink-900"
          title="Refresh orders and status"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Refresh</span>
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        <div className="animate-fade-up space-y-4">
          {/* My orders: every order for this user, so a running order is easy to find again */}
          {orders.length > 0 && (
            <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white">
              <div className="flex items-center justify-between gap-2 px-4 py-2.5">
                <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-stone-400">
                  My orders
                </p>
                <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-bold text-stone-600">
                  {orders.length}
                </span>
              </div>
              <div className="max-h-56 divide-y divide-stone-100 overflow-y-auto border-t border-stone-100">
                {orders.map((o) => {
                  const selected = o.order_id === orderId;
                  return (
                    <button
                      key={o.order_id}
                      type="button"
                      onClick={() => onSelectOrder?.(o.order_id)}
                      aria-pressed={selected}
                      className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition ${
                        selected ? 'bg-amber-50/80' : 'hover:bg-stone-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-stone-900">
                          {o.restaurant_name || 'Order'}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-stone-400">
                          {o.order_id} · {inr(o.total_amount)}
                        </p>
                      </div>
                      <StatusBadge status={o.status} />
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!orderId ? (
            orders.length === 0 ? (
              <div className="flex min-h-[280px] flex-col items-center justify-center text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-amber-100 to-orange-100 text-orange-700 ring-8 ring-amber-50">
                  <Truck className="h-8 w-8" />
                </div>
                <h3 className="mt-4 font-display text-xl font-bold tracking-tight text-ink-950">
                  No active order
                </h3>
                <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-stone-500">
                  Place an order from the Live Cart tab, and you can track it here in real time.
                </p>
              </div>
            ) : (
              <p className="rounded-2xl border border-stone-200 bg-white px-4 py-6 text-center text-sm text-stone-500">
                Choose an order above to track it.
              </p>
            )
          ) : loading && !order ? (
            <div className="space-y-3">
              <div className="h-24 animate-pulse rounded-2xl border border-stone-200 bg-stone-100" />
              <div className="h-48 animate-pulse rounded-2xl border border-stone-200 bg-stone-100" />
            </div>
          ) : error && !order ? (
            <div className="flex min-h-[240px] flex-col items-center justify-center text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-500">
                <AlertTriangle className="h-7 w-7" />
              </div>
              <p className="mt-4 text-sm font-semibold text-stone-800">
                Could not load this order
              </p>
              <p className="mt-1 max-w-xs text-xs text-stone-500">{error}</p>
              <button
                type="button"
                onClick={refreshAll}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 shadow-sm transition hover:bg-stone-50"
              >
                <RefreshCw className="h-4 w-4" />
                Try again
              </button>
            </div>
          ) : order ? (
            <>
              {/* Progress */}
              <div className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-stone-400">
                    Order progress
                  </p>
                  <StatusBadge status={order.status} />
                </div>

                {order.status === 'CANCELLED' && (
                  <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                    <X className="mt-0.5 h-4 w-4 shrink-0" />
                    <p className="leading-relaxed">
                      This order was cancelled. You can start a new order from the Live Cart or
                      Browse tab.
                    </p>
                  </div>
                )}

                {order.status === 'DELIVERED' && (
                  <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <Lamp className="mt-0.5 h-4 w-4 shrink-0" />
                    <p className="leading-relaxed">Delivered. Enjoy your meal!</p>
                  </div>
                )}

                <Stepper status={order.status} />
              </div>

              {/* Details */}
              <div className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-400">
                      Order ID
                    </p>
                    <p className="font-mono text-sm font-bold text-ink-950">{order.order_id}</p>
                  </div>
                  {order.restaurant_name && (
                    <p className="text-right text-sm font-semibold text-stone-800">
                      {order.restaurant_name}
                    </p>
                  )}
                </div>

                {items.length > 0 && (
                  <div className="mt-3 space-y-1.5 rounded-xl bg-stone-50 px-3.5 py-3 text-xs">
                    {items.map((it) => (
                      <div
                        key={it.dish_id || it.name}
                        className="flex items-start justify-between gap-2"
                      >
                        <span className="text-stone-700">
                          <span className="font-semibold">{it.quantity}×</span> {it.name}
                        </span>
                        <span className="shrink-0 font-semibold text-ink-950">
                          {inr(it.total ?? (it.price || 0) * (it.quantity || 1))}
                        </span>
                      </div>
                    ))}
                    <div className="mt-1.5 flex items-center justify-between border-t border-dashed border-stone-200 pt-2 text-sm font-extrabold text-ink-950">
                      <span>Total</span>
                      <span>{inr(order.total_amount)}</span>
                    </div>
                  </div>
                )}

                <div className="mt-3 space-y-1.5 text-xs text-stone-500">
                  {order.delivery_address && (
                    <p className="flex items-start gap-1.5">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-600" />
                      <span>
                        Deliver to:{' '}
                        <span className="font-medium text-stone-700">
                          {order.delivery_address}
                        </span>
                      </span>
                    </p>
                  )}
                  <p className="flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-orange-600" />
                    Estimated delivery in{' '}
                    <span className="font-semibold text-stone-700">
                      {order.estimated_eta_minutes || 0} min
                    </span>
                  </p>
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={!canCancel || cancelling}
                  className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-red-600 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:border-stone-200 disabled:text-stone-400 disabled:hover:bg-white"
                >
                  <X className="h-4 w-4" />
                  {cancelling ? 'Cancelling…' : 'Cancel Order'}
                </button>

                {!terminal && (
                  <p className="inline-flex items-center gap-1.5 text-xs text-stone-400">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                    Live • pushed in real time
                  </p>
                )}
              </div>

              <p className="text-[11px] leading-relaxed text-stone-400">
                You can cancel only while the order is Placed or Accepted. Preparation starts after
                that.
              </p>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
