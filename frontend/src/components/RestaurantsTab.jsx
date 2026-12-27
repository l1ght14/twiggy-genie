import { useEffect, useState } from 'react';
import { api } from '../api';
import { useToast } from './Toast.jsx';
import {
  Search,
  Star,
  MapPin,
  Clock,
  ArrowLeft,
  AlertTriangle,
  Flame,
  Plus,
  Minus,
  RefreshCw,
  Store,
  ChevronDown,
} from './icons.jsx';
import VegMark from './VegMark.jsx';
import { allergenLabel, asList, inr } from '../format.js';

const CUISINES = [
  'South Indian',
  'North Indian',
  'Chinese',
  'Biryani',
  'Street Food',
  'Healthy',
  'Desserts',
  'Seafood',
];

const ETA_OPTIONS = [
  { label: 'Any ETA', value: '' },
  { label: '≤ 30 min', value: '30' },
  { label: '≤ 45 min', value: '45' },
  { label: '≤ 60 min', value: '60' },
];

const selectCls =
  'w-full appearance-none rounded-xl border border-stone-300 bg-white py-2.5 pl-3.5 pr-9 text-sm text-stone-800 outline-none transition focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10';

export default function RestaurantsTab({ cart, onCartUpdate }) {
  const toast = useToast();

  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [maxEta, setMaxEta] = useState('');
  const [restaurants, setRestaurants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [selectedId, setSelectedId] = useState(null);
  const [menu, setMenu] = useState(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [addingId, setAddingId] = useState(null);

  // Debounce the search box so we do not fire a request per keystroke.
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(query.trim()), 300);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (debounced) params.set('query', debounced);
    if (cuisine) params.set('cuisine', cuisine);
    if (maxEta) params.set('max_eta', maxEta);
    const qs = params.toString();

    api(`/api/restaurants${qs ? `?${qs}` : ''}`)
      .then((data) => {
        if (!alive) return;
        setRestaurants(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        if (!alive) return;
        if (err.status !== 401) {
          setError(err.message);
          toast(err.message, 'error');
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [debounced, cuisine, maxEta, reloadKey, toast]);

  async function openRestaurant(r) {
    if (!r.is_open) return;
    setSelectedId(r.id);
    setMenu(null);
    setMenuLoading(true);
    try {
      const data = await api(`/api/restaurants/${encodeURIComponent(r.id)}/menu`);
      setMenu(data);
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error');
      setSelectedId(null);
    } finally {
      setMenuLoading(false);
    }
  }

  // Current quantity of each dish across every restaurant cart.
  const qtyByDish = new Map();
  (cart?.items || []).forEach((it) => {
    if (it?.dish_id) qtyByDish.set(it.dish_id, it.quantity || 0);
  });

  async function changeQty(dish, nextQty) {
    if (addingId) return;
    const current = qtyByDish.get(dish.id) || 0;
    setAddingId(dish.id);
    try {
      const updated = await api('/api/cart/item', {
        method: 'POST',
        body: { dish_id: dish.id, quantity: nextQty },
      });
      onCartUpdate(updated);
      if (nextQty === 0) toast(`${dish.name} removed from cart`, 'success');
      else if (current === 0) toast(`${dish.name} added to cart`, 'success');
    } catch (err) {
      // Backend guardrail blocks (allergen, closed restaurant, diet) show up here.
      if (err.status !== 401) toast(err.message, 'error');
    } finally {
      setAddingId(null);
    }
  }

  function closeMenu() {
    setSelectedId(null);
    setMenu(null);
  }

  const hasFilters = Boolean(query || cuisine || maxEta);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Header / filter bar */}
      <div className="shrink-0 border-b border-stone-200 px-4 py-3.5 sm:px-5">
        {selectedId ? (
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={closeMenu}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-600 transition hover:bg-stone-50 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to restaurants
            </button>
            <span className="truncate text-sm font-bold tracking-tight text-stone-900">
              {menu?.restaurant?.name || 'Menu'}
            </span>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold tracking-tight text-stone-900">
                Browse Restaurants
              </h2>
              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-2.5 py-1.5 text-xs font-semibold text-stone-500 transition hover:bg-stone-50 hover:text-stone-800"
                title="Refresh restaurants"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_1.3fr]">
              <div className="relative">
                <select
                  aria-label="Filter by cuisine"
                  value={cuisine}
                  onChange={(e) => setCuisine(e.target.value)}
                  className={selectCls}
                >
                  <option value="">All cuisines</option>
                  {CUISINES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              </div>

              <div className="relative">
                <select
                  aria-label="Filter by max ETA"
                  value={maxEta}
                  onChange={(e) => setMaxEta(e.target.value)}
                  className={selectCls}
                >
                  {ETA_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                <input
                  type="search"
                  aria-label="Search restaurants or dishes"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search restaurant or dish…"
                  className="w-full rounded-xl border border-stone-300 bg-white py-2.5 pl-9 pr-3 text-sm text-stone-800 placeholder:text-stone-400 outline-none transition focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10"
                />
              </div>
            </div>
          </>
        )}
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        {selectedId ? (
          menuLoading ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-32 animate-pulse rounded-2xl border border-stone-200 bg-stone-100"
                />
              ))}
            </div>
          ) : menu ? (
            <div className="animate-fade-up space-y-4">
              {/* Restaurant summary */}
              <div className="rounded-2xl border border-ink-800 bg-gradient-to-br from-ink-950 via-ink-900 to-ink-800 p-4 text-stone-100 shadow-[0_18px_40px_-28px_rgba(21,16,43,0.9)]">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-display text-lg font-bold tracking-tight text-amber-50">
                      {menu.restaurant.name}
                    </h3>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-300">
                      <span className="font-semibold text-amber-300">
                        {menu.restaurant.cuisine}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Star className="h-3 w-3 text-amber-500" />
                        {Number(menu.restaurant.rating).toFixed(1)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3" />
                        {menu.restaurant.distance_km} km
                      </span>
                    </p>
                  </div>
                  {menu.restaurant.is_open ? (
                    <span className="rounded-full bg-emerald-400/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-300 ring-1 ring-emerald-400/25">
                      Open
                    </span>
                  ) : (
                    <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-stone-300">
                      Closed
                    </span>
                  )}
                </div>
                {menu.restaurant.description && (
                  <p className="mt-2 text-xs leading-relaxed text-stone-300">
                    {menu.restaurant.description}
                  </p>
                )}
              </div>

              {menu.note && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p className="leading-relaxed">{menu.note}</p>
                </div>
              )}

              {menu.blocked_for_allergens_count > 0 && (
                <p className="text-xs text-stone-500">
                  {menu.blocked_for_allergens_count} dish
                  {menu.blocked_for_allergens_count > 1 ? 'es were' : ' was'} hidden to keep you
                  safe from your allergens.
                </p>
              )}

              {menu.dishes?.length > 0 ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {menu.dishes.map((d) => {
                    const dishAllergens = asList(d.allergens);
                    const busy = addingId === d.id;
                    const qty = qtyByDish.get(d.id) || 0;
                    return (
                      <div
                        key={d.id}
                        className="flex flex-col rounded-2xl border border-stone-200 bg-white p-3.5 transition hover:border-amber-300 hover:shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-start gap-2">
                            <VegMark type={d.veg_type} className="mt-0.5" />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold leading-snug text-stone-900">
                                {d.name}
                              </p>
                              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-stone-500">
                                {d.jain_friendly && (
                                  <span className="rounded bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-700">
                                    Jain
                                  </span>
                                )}
                                <span
                                  className="inline-flex items-center gap-0.5"
                                  title={`Spice level ${d.spice_level} of 5`}
                                >
                                  {Array.from({ length: Math.min(5, d.spice_level || 0) }).map(
                                    (_, i) => (
                                      <Flame key={i} className="h-3 w-3 text-orange-500" />
                                    )
                                  )}
                                </span>
                                <span className="inline-flex items-center gap-0.5">
                                  <Star className="h-3 w-3 text-amber-500" />
                                  {Number(d.rating).toFixed(1)}
                                </span>
                                <span>{d.prep_minutes} min prep</span>
                              </p>
                            </div>
                          </div>
                          <p className="shrink-0 text-sm font-bold text-stone-900">
                            {inr(d.price)}
                          </p>
                        </div>

                        {dishAllergens.length > 0 && (
                          <p className="mt-2 text-[11px] text-stone-400">
                            Contains: {dishAllergens.map(allergenLabel).join(', ')}
                          </p>
                        )}

                        {qty > 0 ? (
                          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-2 py-1.5">
                            <span className="pl-1.5 text-xs font-semibold text-ink-800">
                              In your cart
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => changeQty(d, qty - 1)}
                                disabled={busy}
                                aria-label={`Remove one ${d.name}`}
                                className="flex h-7 w-7 items-center justify-center rounded-lg border border-stone-200 bg-white text-ink-800 transition hover:border-orange-300 hover:bg-orange-50 disabled:opacity-50"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="w-6 text-center text-sm font-bold tabular-nums text-ink-950">
                                {qty}
                              </span>
                              <button
                                type="button"
                                onClick={() => changeQty(d, qty + 1)}
                                disabled={busy}
                                aria-label={`Add one more ${d.name}`}
                                className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink-800 text-white transition hover:bg-ink-700 disabled:opacity-50"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => changeQty(d, 1)}
                            disabled={busy || !menu.restaurant.is_open}
                            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 text-xs font-semibold text-orange-800 transition hover:border-orange-400 hover:bg-orange-100 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {busy ? (
                              'Adding…'
                            ) : (
                              <>
                                <Plus className="h-3.5 w-3.5" />
                                Add to Cart
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50 px-4 py-8 text-center">
                  <p className="text-sm font-semibold text-stone-700">
                    No safe dishes here for your profile
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    Every dish was filtered out by your diet or allergens. Try another restaurant.
                  </p>
                </div>
              )}
            </div>
          ) : null
        ) : loading ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-36 animate-pulse rounded-2xl border border-stone-200 bg-stone-100"
              />
            ))}
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50 text-red-500">
              <AlertTriangle className="h-7 w-7" />
            </div>
            <p className="mt-4 text-sm font-semibold text-stone-800">
              Could not load restaurants
            </p>
            <p className="mt-1 max-w-xs text-xs text-stone-500">{error}</p>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 shadow-sm transition hover:bg-stone-50"
            >
              <RefreshCw className="h-4 w-4" />
              Try again
            </button>
          </div>
        ) : restaurants.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-stone-100 text-stone-400">
              <Store className="h-7 w-7" />
            </div>
            <p className="mt-4 text-sm font-semibold text-stone-800">
              No restaurants match your filters
            </p>
            <p className="mt-1 max-w-xs text-xs text-stone-500">
              {hasFilters
                ? 'Try a different cuisine, a higher ETA, or a new search.'
                : 'There are no restaurants in your city yet.'}
            </p>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setCuisine('');
                  setMaxEta('');
                }}
                className="mt-4 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 shadow-sm transition hover:bg-stone-50"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {restaurants.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => openRestaurant(r)}
                disabled={!r.is_open}
                aria-disabled={!r.is_open}
                className={`group relative w-full rounded-2xl border p-4 text-left transition ${
                  r.is_open
                    ? 'border-stone-200 bg-white hover:border-orange-300 hover:shadow-md hover:shadow-orange-100/70'
                    : 'cursor-not-allowed border-stone-200 bg-stone-50 opacity-70'
                }`}
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-ink-900 to-ink-700 font-display text-lg font-bold text-amber-300"
                  >
                    {(r.name || '?').trim().charAt(0).toUpperCase()}
                  </span>
                  <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-bold text-stone-900">{r.name}</h3>
                      {r.is_open ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                          Open
                        </span>
                      ) : (
                        <span className="rounded-full bg-stone-200 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-stone-600">
                          Closed
                        </span>
                      )}
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone-500">
                      <span className="font-semibold text-orange-700">{r.cuisine}</span>
                      <span className="text-stone-300">•</span>
                      <span title={`Price band ${r.price_band} of 4`}>
                        {'₹'.repeat(Math.max(1, Number(r.price_band) || 1))}
                      </span>
                    </p>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-xs font-bold text-white">
                    <Star className="h-3 w-3" />
                    {Number(r.rating).toFixed(1)}
                  </span>
                  </div>
                </div>

                {r.description && (
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-stone-500">
                    {r.description}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-stone-600">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5 text-stone-400" />
                    {r.distance_km} km
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5 text-stone-400" />
                    {r.estimated_delivery_eta_minutes} min ETA
                  </span>
                  {r.is_open && (
                    <span className="ml-auto font-semibold text-orange-700 transition group-hover:text-orange-800">
                      View menu →
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
