import { useEffect, useRef, useState } from 'react';
import { api, apiStream } from '../api';
import { useToast } from './Toast.jsx';
import { Lamp, Sparkles, Send, Wrench, ChevronDown, AlertTriangle } from './icons.jsx';
import { prettyJson } from '../format.js';
import Markdown from './Markdown.jsx';

const QUICK_PROMPTS = [
  'Order something spicy under ₹300',
  'Show top rated restaurants',
  'Something nice',
  'What is in my cart?',
];

let seq = 1;
const uid = () => `m${Date.now()}-${seq++}`;

function ToolTrace({ trace }) {
  const [open, setOpen] = useState(false);
  if (!Array.isArray(trace) || trace.length === 0) return null;
  const errors = trace.filter((t) => t.error).length;

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
          errors > 0
            ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
            : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-100'
        }`}
      >
        <Wrench className="h-3.5 w-3.5" />
        Tool Calls ({trace.length})
        {errors > 0 && (
          <span className="rounded-full bg-amber-200/70 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
            {errors} error{errors > 1 ? 's' : ''}
          </span>
        )}
        <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="mt-2 space-y-2">
          {trace.map((t, i) => (
            <div
              key={i}
              className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[11px] font-bold text-stone-800">
                  {t.tool}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                    t.error
                      ? 'bg-red-100 text-red-700'
                      : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  {t.error ? 'Error' : 'OK'}
                </span>
              </div>

              <p className="mb-1 mt-2.5 text-[10px] font-bold uppercase tracking-wide text-stone-400">
                Args
              </p>
              <pre className="max-h-36 overflow-auto rounded-lg border border-stone-200 bg-white p-2 font-mono text-[11px] leading-relaxed text-stone-700">
                {prettyJson(t.args)}
              </pre>

              <p className="mb-1 mt-2.5 text-[10px] font-bold uppercase tracking-wide text-stone-400">
                Output
              </p>
              <pre className="max-h-48 overflow-auto rounded-lg border border-stone-200 bg-white p-2 font-mono text-[11px] leading-relaxed text-stone-700">
                {String(prettyJson(t.output)).slice(0, 4000)}
              </pre>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function TypingDots() {
  return (
    <div className="flex items-center gap-1 py-0.5" aria-label="Genie is thinking">
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-orange-400 [animation-delay:-0.3s]" />
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-orange-400 [animation-delay:-0.15s]" />
      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-orange-400" />
    </div>
  );
}

const LIVE_STATUS_LABELS = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

function timeOfDayGreeting() {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function ChatPanel({ user, onCartUpdate, liveOrder }) {
  const toast = useToast();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  async function sendMessage(rawText) {
    const text = (rawText ?? input).trim();
    if (!text || sending) return;

    const history = messages
      .filter((m) => m.role === 'user' || (m.role === 'assistant' && !m.error))
      .map((m) => ({ role: m.role, content: m.content }));

    const assistantId = uid();
    setMessages((prev) => [
      ...prev,
      { id: uid(), role: 'user', content: text },
      { id: assistantId, role: 'assistant', content: '', tool_trace: [], streaming: true },
    ]);
    setInput('');
    setSending(true);

    const patchAssistant = (patch) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m
        )
      );
    };

    let gotAny = false;
    try {
      // Streamed reply (G1): token events append live text, tool events appear as they run.
      await apiStream('/api/chat/stream', {
        body: { message: text, history },
        onEvent: (ev) => {
          gotAny = true;
          if (ev.type === 'token') {
            patchAssistant((m) => ({ content: (m.content || '') + ev.text }));
          } else if (ev.type === 'replace') {
            patchAssistant({ content: ev.text || '' });
          } else if (ev.type === 'tool') {
            patchAssistant((m) => ({
              tool_trace: [
                ...(m.tool_trace || []),
                { tool: ev.tool, args: ev.args, output: ev.output, error: ev.error },
              ],
            }));
          } else if (ev.type === 'done') {
            patchAssistant({
              content: ev.reply || '(No reply)',
              tool_trace: ev.tool_trace || [],
              streaming: false,
            });
            if (ev.cart) onCartUpdate(ev.cart);
          } else if (ev.type === 'error') {
            patchAssistant({
              error: true,
              content: `Sorry, I could not complete that. ${ev.error}`,
              streaming: false,
            });
            if (ev.cart) onCartUpdate(ev.cart);
            toast(ev.error, 'error');
          }
        },
      });
      patchAssistant({ streaming: false });
    } catch (err) {
      if (err.status === 401) {
        patchAssistant({ streaming: false });
      } else if (!gotAny) {
        // Stream endpoint unavailable (old backend/proxy): fall back to the JSON endpoint.
        try {
          const res = await api('/api/chat', {
            method: 'POST',
            body: { message: text, history },
          });
          patchAssistant({
            content: res?.reply || '(No reply)',
            tool_trace: res?.tool_trace || [],
            streaming: false,
          });
          if (res?.cart) onCartUpdate(res.cart);
        } catch (err2) {
          if (err2.status !== 401) {
            patchAssistant({
              error: true,
              content: `Sorry, I could not complete that. ${err2.message}`,
              streaming: false,
            });
            toast(err2.message, 'error');
          } else {
            patchAssistant({ streaming: false });
          }
        }
      } else {
        patchAssistant({
          error: true,
          content: `Sorry, I could not complete that. ${err.message}`,
          streaming: false,
        });
        toast(err.message, 'error');
      }
    } finally {
      setSending(false);
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  const firstName = (user?.name || 'there').split(' ')[0];

  return (
    <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl border border-ink-800/60 bg-white shadow-[0_22px_60px_-40px_rgba(33,26,64,0.6)]">
      {/* Panel header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-ink-800 bg-gradient-to-r from-ink-950 via-ink-900 to-ink-800 px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-200 via-amber-400 to-orange-500 text-ink-950">
            <Lamp className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold leading-tight tracking-tight text-amber-50">
              Genie
            </h2>
            <p className="text-[11px] font-medium text-stone-300">
              Your food genie · ask for a dish
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-400/25">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Online
        </span>
      </div>

      {/* Messages */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-5">
        {messages.length === 0 && !sending && (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-amber-100 to-orange-100 text-orange-700 ring-8 ring-amber-50">
              <Lamp className="h-8 w-8" />
            </div>
            <h3 className="mt-4 font-display text-2xl font-bold tracking-tight text-ink-900">
              {timeOfDayGreeting()}, {firstName}
            </h3>
            <p className="mt-1.5 max-w-xs text-sm leading-relaxed text-stone-500">
              Tell me what you are craving. I will respect your diet and allergens and build your
              cart as we talk.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {QUICK_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => sendMessage(p)}
                  className="rounded-full border border-stone-200 bg-white px-3.5 py-1.5 text-xs font-medium text-stone-600 shadow-sm transition hover:border-amber-300 hover:bg-amber-50 hover:text-ink-900"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => {
          const isUser = m.role === 'user';
          return (
            <div
              key={m.id}
              className={`animate-fade-up flex ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              {isUser ? (
                <div className="max-w-[85%] rounded-2xl rounded-br-md bg-ink-800 px-4 py-2.5 text-sm leading-relaxed text-stone-50 shadow-sm shadow-ink-900/20">
                  <p className="whitespace-pre-wrap break-words">{m.content}</p>
                </div>
              ) : (
                <div className="flex max-w-[92%] items-start gap-2.5">
                  <div
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                      m.error
                        ? 'bg-red-100 text-red-600'
                        : 'bg-gradient-to-br from-amber-200 via-amber-400 to-orange-500 text-ink-950'
                    }`}
                  >
                    {m.error ? (
                      <AlertTriangle className="h-3.5 w-3.5" />
                    ) : (
                      <Lamp className="h-3.5 w-3.5" />
                    )}
                  </div>
                  <div
                    className={`min-w-0 rounded-2xl rounded-tl-md border px-4 py-3 text-sm leading-relaxed ${
                      m.error
                        ? 'border-red-200 bg-red-50 text-red-800'
                        : 'border-stone-200 bg-stone-50 text-stone-800'
                    }`}
                  >
                    {m.error ? (
                      <p className="whitespace-pre-wrap break-words">{m.content}</p>
                    ) : (
                      <Markdown text={m.content} />
                    )}
                    {!m.error && <ToolTrace trace={m.tool_trace} />}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {sending && (
          <div className="animate-fade-up flex items-start gap-2.5">
            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-amber-200 via-amber-400 to-orange-500 text-ink-950">
              <Lamp className="h-3.5 w-3.5" />
            </div>
            <div className="rounded-2xl rounded-tl-md border border-stone-200 bg-stone-50 px-4 py-3">
              <TypingDots />
            </div>
          </div>
        )}

        <div ref={endRef} />
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-stone-200 bg-white px-4 pb-4 pt-3 sm:px-5">
        {liveOrder && (
          <div className="mb-2.5 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold text-amber-900">
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />
            <span className="truncate">
              Order {liveOrder.order_id} · {LIVE_STATUS_LABELS[liveOrder.status] || liveOrder.status}
            </span>
            <span className="ml-auto hidden shrink-0 text-[10px] font-medium text-amber-700 sm:inline">
              live
            </span>
          </div>
        )}
        {messages.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                disabled={sending}
                onClick={() => sendMessage(p)}
                className="rounded-full border border-stone-200 bg-stone-50 px-3 py-1 text-[11px] font-medium text-stone-500 transition hover:border-amber-300 hover:bg-amber-50 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {p}
              </button>
            ))}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="flex items-end gap-2"
        >
          <label htmlFor="chat-input" className="sr-only">
            Message Genie
          </label>
          <textarea
            id="chat-input"
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={sending}
            placeholder="Ask Genie for a dish…"
            title="Ask Genie for a dish, a restaurant, or tell it what you feel like"
            className="max-h-32 min-h-[46px] flex-1 resize-none rounded-xl border border-stone-300 bg-white px-3.5 py-3 text-sm text-stone-900 placeholder:text-stone-400 outline-none transition focus:border-orange-500 focus:ring-4 focus:ring-orange-500/10 disabled:bg-stone-50"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="Send message"
            className="inline-flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl bg-orange-600 text-white shadow-sm shadow-orange-200 transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-stone-400">
          <Sparkles className="h-3 w-3 text-amber-500" />
          Genie can make mistakes. Check allergens before you order.
        </p>
      </div>
    </section>
  );
}
