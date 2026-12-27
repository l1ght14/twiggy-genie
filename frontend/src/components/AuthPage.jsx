import { useState } from 'react';
import { api } from '../api';
import { useToast } from './Toast.jsx';
import { Lamp, Shield, Wrench, Truck, ChevronDown } from './icons.jsx';
import { allergenLabel } from '../format.js';

const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'];
const DIET_LABELS = {
  veg: 'Vegetarian',
  jain: 'Jain',
  eggetarian: 'Eggetarian',
  nonveg: 'Non-vegetarian',
};
const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'];

const EMPTY_SIGNUP = {
  name: '',
  email: '',
  password: '',
  city: 'Bengaluru',
  address: '',
  diet: 'veg',
  allergens: [],
  budget: 500,
};

const inputCls =
  'w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 outline-none transition focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10';
const labelCls = 'mb-1.5 block text-xs font-semibold uppercase tracking-wide text-stone-500';
const primaryBtn =
  'inline-flex w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 py-3 text-sm font-semibold text-white shadow-sm shadow-orange-200 transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-60';

export default function AuthPage({ onAuth }) {
  const toast = useToast();
  const [mode, setMode] = useState('login');
  const [login, setLogin] = useState({ email: '', password: '' });
  const [signup, setSignup] = useState(EMPTY_SIGNUP);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function switchMode(next) {
    setMode(next);
    setError('');
  }

  function toggleAllergen(a) {
    setSignup((s) => ({
      ...s,
      allergens: s.allergens.includes(a)
        ? s.allergens.filter((x) => x !== a)
        : [...s.allergens, a],
    }));
  }

  async function submitLogin(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        auth: false,
        body: { email: login.email.trim(), password: login.password },
      });
      onAuth(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitSignup(e) {
    e.preventDefault();
    if (busy) return;
    if (!signup.name.trim() || !signup.email.trim() || !signup.password || !signup.address.trim()) {
      setError('Please fill in all the required fields.');
      return;
    }
    if (signup.password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const data = await api('/api/auth/signup', {
        method: 'POST',
        auth: false,
        body: {
          name: signup.name.trim(),
          email: signup.email.trim(),
          password: signup.password,
          city: signup.city,
          address: signup.address.trim(),
          diet: signup.diet,
          allergens: signup.allergens,
          budget: Number(signup.budget) || 500,
        },
      });
      toast('Account created. Welcome to Twiggy Genie!', 'success');
      onAuth(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-ink-950 via-ink-900 to-ink-700 p-10 text-stone-50 lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-amber-300/10" />
        <div className="pointer-events-none absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-amber-300/10" />
        <div className="pointer-events-none absolute right-16 top-40 h-44 w-44 rounded-full bg-orange-500/10 blur-2xl" />

        <div className="relative flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-200 via-amber-400 to-orange-500 text-ink-950 shadow-lg shadow-amber-900/40">
            <Lamp className="h-6 w-6" />
          </div>
          <div>
            <p className="font-display text-xl font-bold leading-tight tracking-tight text-amber-50">
              Twiggy Genie
            </p>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-200/70">
              Wish it · eat it
            </p>
          </div>
        </div>

        <div className="relative max-w-md">
          <h1 className="font-display text-5xl font-bold leading-[1.08] tracking-tight text-amber-50">
            Make a wish. We handle the menu.
          </h1>
          <p className="mt-5 text-base leading-relaxed text-stone-300">
            Genie finds a safe dish for your diet and allergens, builds your cart, and tracks the
            order to your door.
          </p>

          <ul className="mt-8 space-y-3.5 text-sm">
            <li className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-amber-300">
                <Shield className="h-4 w-4" />
              </span>
              <span>
                <span className="font-semibold text-stone-50">Personalised for you.</span>
                <span className="block text-stone-300">
                  Your city, diet, allergens, and budget are respected on every order.
                </span>
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-amber-300">
                <Wrench className="h-4 w-4" />
              </span>
              <span>
                <span className="font-semibold text-stone-50">Transparent tool calls.</span>
                <span className="block text-stone-300">
                  See every search, menu check, and cart action Genie runs.
                </span>
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-amber-300">
                <Truck className="h-4 w-4" />
              </span>
              <span>
                <span className="font-semibold text-stone-50">Preview, confirm, track.</span>
                <span className="block text-stone-300">
                  Review your order, confirm, and watch it move in real time.
                </span>
              </span>
            </li>
          </ul>
        </div>

        <p className="relative text-xs text-stone-400">
          Prices in INR. Delivery fee ₹30 per restaurant. Payments are simulated.
        </p>
      </aside>

      {/* Form panel */}
      <main className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-200 via-amber-400 to-orange-500 text-ink-950 shadow-sm shadow-amber-900/30">
              <Lamp className="h-5 w-5" />
            </div>
            <div>
              <p className="font-display text-lg font-bold leading-tight tracking-tight text-ink-950">
                Twiggy Genie
              </p>
              <p className="text-[11px] font-medium text-stone-400">AI food ordering assistant</p>
            </div>
          </div>

          <div className="rounded-3xl border border-stone-200 bg-white p-6 shadow-[0_24px_60px_-38px_rgba(33,26,64,0.5)] sm:p-7">
            <div className="mb-5 inline-flex w-full rounded-xl bg-stone-100 p-1" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => switchMode('login')}
                className={`flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                  mode === 'login'
                    ? 'bg-white text-stone-900 shadow-sm'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                Log in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                onClick={() => switchMode('signup')}
                className={`flex-1 rounded-lg px-4 py-2 text-sm font-semibold transition ${
                  mode === 'signup'
                    ? 'bg-white text-stone-900 shadow-sm'
                    : 'text-stone-500 hover:text-stone-800'
                }`}
              >
                Sign up
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
              >
                {error}
              </div>
            )}

            {mode === 'login' ? (
              <form onSubmit={submitLogin} className="space-y-4">
                <h2 className="font-display text-2xl font-bold tracking-tight text-ink-950">
                  Welcome back
                </h2>
                <div>
                  <label htmlFor="login-email" className={labelCls}>
                    Email
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={login.email}
                    onChange={(e) => setLogin((s) => ({ ...s, email: e.target.value }))}
                    placeholder="you@example.com"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="login-password" className={labelCls}>
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={login.password}
                    onChange={(e) => setLogin((s) => ({ ...s, password: e.target.value }))}
                    placeholder="Your password"
                    className={inputCls}
                  />
                </div>
                <button type="submit" disabled={busy} className={primaryBtn}>
                  {busy ? 'Logging in…' : 'Log in'}
                </button>
                <p className="text-center text-xs text-stone-500">
                  New here?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('signup')}
                    className="font-semibold text-orange-700 hover:text-orange-800"
                  >
                    Create an account
                  </button>
                </p>
              </form>
            ) : (
              <form onSubmit={submitSignup} className="space-y-4">
                <h2 className="font-display text-2xl font-bold tracking-tight text-ink-950">
                  Create your account
                </h2>

                <div>
                  <label htmlFor="su-name" className={labelCls}>
                    Name
                  </label>
                  <input
                    id="su-name"
                    type="text"
                    required
                    autoComplete="name"
                    value={signup.name}
                    onChange={(e) => setSignup((s) => ({ ...s, name: e.target.value }))}
                    placeholder="Aarav Sharma"
                    className={inputCls}
                  />
                </div>

                <div>
                  <label htmlFor="su-email" className={labelCls}>
                    Email
                  </label>
                  <input
                    id="su-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={signup.email}
                    onChange={(e) => setSignup((s) => ({ ...s, email: e.target.value }))}
                    placeholder="you@example.com"
                    className={inputCls}
                  />
                </div>

                <div>
                  <label htmlFor="su-password" className={labelCls}>
                    Password
                  </label>
                  <input
                    id="su-password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={signup.password}
                    onChange={(e) => setSignup((s) => ({ ...s, password: e.target.value }))}
                    placeholder="At least 6 characters"
                    className={inputCls}
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="su-city" className={labelCls}>
                      City
                    </label>
                    <div className="relative">
                      <select
                        id="su-city"
                        value={signup.city}
                        onChange={(e) => setSignup((s) => ({ ...s, city: e.target.value }))}
                        className={`${inputCls} appearance-none pr-9`}
                      >
                        {CITIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="su-diet" className={labelCls}>
                      Diet
                    </label>
                    <div className="relative">
                      <select
                        id="su-diet"
                        value={signup.diet}
                        onChange={(e) => setSignup((s) => ({ ...s, diet: e.target.value }))}
                        className={`${inputCls} appearance-none pr-9`}
                      >
                        {DIETS.map((d) => (
                          <option key={d} value={d}>
                            {DIET_LABELS[d]}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
                    </div>
                  </div>
                </div>

                <div>
                  <label htmlFor="su-address" className={labelCls}>
                    Delivery address
                  </label>
                  <input
                    id="su-address"
                    type="text"
                    required
                    autoComplete="street-address"
                    value={signup.address}
                    onChange={(e) => setSignup((s) => ({ ...s, address: e.target.value }))}
                    placeholder="Flat 4B, 12 MG Road"
                    className={inputCls}
                  />
                </div>

                <fieldset>
                  <legend className={labelCls}>Allergens</legend>
                  <div className="flex flex-wrap gap-2">
                    {ALLERGENS.map((a) => (
                      <label key={a} className="cursor-pointer">
                        <input
                          type="checkbox"
                          className="peer sr-only"
                          checked={signup.allergens.includes(a)}
                          onChange={() => toggleAllergen(a)}
                        />
                        <span className="inline-flex items-center rounded-full border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-600 transition peer-checked:border-orange-600 peer-checked:bg-orange-600 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-orange-300">
                          {allergenLabel(a)}
                        </span>
                      </label>
                    ))}
                  </div>
                  <p className="mt-1.5 text-[11px] text-stone-400">
                    We hide dishes that contain these allergens.
                  </p>
                </fieldset>

                <div>
                  <label htmlFor="su-budget" className={labelCls}>
                    Budget per order (₹)
                  </label>
                  <input
                    id="su-budget"
                    type="number"
                    min="1"
                    step="1"
                    value={signup.budget}
                    onChange={(e) => setSignup((s) => ({ ...s, budget: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <button type="submit" disabled={busy} className={primaryBtn}>
                  {busy ? 'Creating account…' : 'Create account'}
                </button>
                <p className="text-center text-xs text-stone-500">
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-orange-700 hover:text-orange-800"
                  >
                    Log in
                  </button>
                </p>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
