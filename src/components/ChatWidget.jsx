import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, ImageOff, LifeBuoy, MessageSquare, RotateCcw, Send, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { rotateChatSessionApi, sendChatMessageApi } from "../utils/api";

const QUICK_PROMPTS = [
  { label: "Check stock", message: "What items do you have in stock?" },
  { label: "Return policy", message: "What is your return policy?" },
  { label: "Shipping", message: "What is your shipping policy?" },
  { label: "Contact support", message: "How can I contact support?" },
];

const GUIDANCE_LABELS = {
  "/sign-in": "Sign in to your account",
  "/register": "Create an account",
  "/account": "Open your account",
  "/contact": "Contact support",
};

const PRODUCT_BADGES = {
  IN_STOCK: "In Stock",
  OUT_OF_STOCK: "Out of Stock",
  SIZE_UNAVAILABLE: "Size Unavailable",
  SIZE_NOT_OFFERED: "Size Unavailable",
  COLOR_MISMATCH: "Colour Unavailable",
  COLOR_UNAVAILABLE: "Colour Unavailable",
  FOUND: "Catalogue Verified",
  MULTIPLE_MATCHES: "Catalogue Verified",
  NO_MATCHES: "Catalogue Verified",
  PRODUCT_NOT_FOUND: "Catalogue Verified",
};

const TRANSIENT_ACTIONS = new Set(["BACKEND_UNAVAILABLE", "STOCK_UNCONFIRMED"]);
const CARD_ACTIONS = new Set(["FOUND", "IN_STOCK", "MULTIPLE_MATCHES"]);
const CONTROL_CLASS = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-moss-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss disabled:opacity-50";
const WELCOME = "Hello! I’m the Evermore Shopping Assistant. Ask me about stock, sizes, colours, or store policies.";

function makeMessage(id, text, sender = "bot") {
  return { id, text, sender, time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) };
}

function getBadgeLabel(msg) {
  if (!msg.verified || TRANSIENT_ACTIONS.has(msg.action) || msg.requiresAuth ||
      msg.route === "ACCOUNT_ORDER" || msg.routes?.includes("ACCOUNT_ORDER")) return null;
  if (msg.route === "PRODUCT") return Object.hasOwn(PRODUCT_BADGES, msg.action) ? PRODUCT_BADGES[msg.action] : null;
  return [msg.route, ...(msg.routes || [])].some((route) => route === "POLICY" || route === "CONTACT")
    ? "Store Information" : null;
}

function verifiedCards(data) {
  if (!data?.verified || data.route !== "PRODUCT" || !CARD_ACTIONS.has(data.action) || !Array.isArray(data.products)) return [];
  const seen = new Set();
  return data.products.filter((product) => {
    if (typeof product?.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(product.id) ||
        typeof product.name !== "string" || !product.name.trim() || seen.has(product.id)) return false;
    seen.add(product.id);
    return true;
  });
}

function ProductThumbnail({ source }) {
  const [failed, setFailed] = useState(false);
  const imageClass = "h-12 w-12 shrink-0 rounded-lg bg-card object-cover";
  if (!failed && typeof source === "string" && /^(?:https?:\/\/|\/(?!\/))[^\\\s]+$/i.test(source)) {
    return <img className={imageClass} src={source} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  }
  return <span className={`${imageClass} grid place-items-center text-muted`}><ImageOff className="h-4 w-4" aria-hidden="true" /></span>;
}

function ProductCards({ cards, comparison, close }) {
  return (
    <div className="mt-3 border-t border-line pt-3">
      <h4 className="mb-2 text-xs font-semibold">{comparison ? "Compare products" : "Matching products"}</h4>
      <ul className={`grid min-w-0 gap-2 ${comparison ? "sm:grid-cols-2" : ""}`}>
        {cards.map((product) => {
          const sizes = Array.isArray(product.sizes) ? product.sizes : [];
          const availableSizes = sizes.filter((size) => Number.isInteger(product.stock?.[size]) && product.stock[size] > 0);
          const availability = availableSizes.length ? `In stock in ${availableSizes.join(", ")}`
            : sizes.length && sizes.every((size) => product.stock?.[size] === 0) ? "Out of stock" : "Availability unconfirmed";
          return (
            <li key={product.id} className="min-w-0">
              <Link
                to={`/product/${product.id}`}
                onClick={close}
                className="flex h-full min-w-0 gap-2 rounded-xl border border-line bg-paper p-2 hover:border-moss hover:bg-moss-soft/40 focus-visible:outline-2 focus-visible:outline-moss"
              >
                <ProductThumbnail source={product.image} />
                <span className="min-w-0 text-xs">
                  <span className="block font-semibold">{product.name}</span>
                  <span className="block text-ink-soft">
                    {product.color && <span className="capitalize">{product.color} · </span>}
                    {Number.isFinite(product.price) && product.price >= 0 ? `$${product.price.toFixed(2)}` : "Price unavailable"}
                  </span>
                  {(comparison || product.status) && <span className="mt-1 block">{comparison ? availability : product.status}</span>}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function cycleDialogFocus(event) {
  if (event.key !== "Tab") return;
  const focusable = event.currentTarget.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), [tabindex="0"]');
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (document.activeElement !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}

export default function ChatWidget() {
  const { user } = useAuth();
  const owner = user?._id || null;
  const [isOpen, setIsOpen] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(null);
  const [failure, setFailure] = useState(null);
  const [messages, setMessages] = useState(() => [makeMessage("welcome", WELCOME)]);
  const dialogRef = useRef(null);
  const triggerRef = useRef(null);
  const inputRef = useRef(null);
  const logRef = useRef(null);
  const followLatest = useRef(true);
  const activeRequest = useRef(null);
  const ownerRef = useRef(owner);
  const nextMessageId = useRef(0);

  useEffect(() => {
    if (ownerRef.current === owner) return;
    ownerRef.current = owner;
    activeRequest.current = null;
    followLatest.current = true;
    setSessionId(null);
    setInput("");
    setPending(null);
    setFailure(null);
    setMessages([makeMessage("welcome", WELCOME)]);
  }, [owner]);

  useEffect(() => {
    if (!isOpen) return;
    const dialog = dialogRef.current;
    const trigger = triggerRef.current;
    dialog.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    inputRef.current.focus({ preventScroll: true });

    const viewport = window.visualViewport;
    const fitViewport = () => {
      if (!viewport || window.matchMedia("(min-width: 640px)").matches || viewport.scale !== 1) {
        dialog.style.removeProperty("--chat-height");
        dialog.style.removeProperty("--chat-top");
        return;
      }
      dialog.style.setProperty("--chat-height", `${viewport.height}px`);
      dialog.style.setProperty("--chat-top", `${viewport.offsetTop}px`);
    };
    fitViewport();
    viewport?.addEventListener("resize", fitViewport);
    viewport?.addEventListener("scroll", fitViewport);
    window.addEventListener("resize", fitViewport);
    return () => {
      viewport?.removeEventListener("resize", fitViewport);
      viewport?.removeEventListener("scroll", fitViewport);
      window.removeEventListener("resize", fitViewport);
      dialog.close();
      document.body.style.overflow = previousOverflow;
      trigger?.focus({ preventScroll: true });
    };
  }, [isOpen]);

  useEffect(() => {
    const log = logRef.current;
    if (isOpen && followLatest.current && log) log.scrollTop = log.scrollHeight;
  }, [isOpen, messages, pending, failure]);

  const close = () => setIsOpen(false);

  const handleSend = async (text, replyId) => {
    const trimmed = text.trim();
    if (!trimmed || activeRequest.current) return;
    const request = Symbol();
    activeRequest.current = request;
    followLatest.current = true;
    const turnId = replyId ?? `reply-${++nextMessageId.current}`;
    if (!replyId) {
      setMessages((previous) => [...previous, makeMessage(`user-${turnId}`, trimmed, "user")]);
    }
    setFailure(null);
    setPending("send");

    const showReply = (reply) => setMessages((previous) => previous.some((msg) => msg.id === turnId)
      ? previous.map((msg) => msg.id === turnId ? reply : msg)
      : [...previous, reply]);

    try {
      const data = await sendChatMessageApi(trimmed, sessionId);
      if (activeRequest.current !== request) return;
      if (data?.sessionId) setSessionId(data.sessionId);
      if (typeof data?.reply !== "string" || !data.reply.trim()) throw new Error("Empty chat reply");

      const cards = verifiedCards(data);
      showReply({
        ...makeMessage(turnId, data.reply),
        verified: data.verified,
        route: data.route,
        routes: Array.isArray(data.routes) ? data.routes : [],
        action: data.action,
        requiresAuth: data.requiresAuth,
        guidancePath: data.guidancePath,
        cards,
        comparison: data.intent === "comparison" && cards.length === 2,
      });
      if (TRANSIENT_ACTIONS.has(data.action)) {
        setFailure({ text: trimmed, replyId: turnId });
      }
    } catch (error) {
      if (activeRequest.current !== request) return;
      const description = error?.status === 429
        ? "Too many messages. Wait a moment before retrying."
        : "We couldn’t get a reply. Try again or contact support.";
      showReply(makeMessage(turnId, description));
      setFailure({ text: trimmed, replyId: turnId });
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setPending(null);
      }
    }
  };

  const handleReset = async () => {
    if (activeRequest.current) return;
    inputRef.current?.focus({ preventScroll: true });
    const request = Symbol();
    activeRequest.current = request;
    setPending("reset");
    setFailure(null);
    followLatest.current = true;

    try {
      const newSessionId = await rotateChatSessionApi(sessionId);
      if (activeRequest.current !== request) return;
      if (!newSessionId) throw new Error("Reset returned no chat session");
      setSessionId(newSessionId);
      setInput("");
      setMessages([makeMessage("welcome", "Conversation reset. How can I help?")]);
    } catch {
      if (activeRequest.current === request) setFailure({ reset: true });
    } finally {
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setPending(null);
      }
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-50 sm:bottom-6 sm:right-6">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-controls="evermore-chat"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(true)}
        className="flex min-h-11 items-center gap-2 rounded-full border border-line bg-ink px-4 py-3 text-xs font-medium text-paper shadow-xl hover:bg-ink-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss"
      >
        <MessageSquare className="h-4 w-4" aria-hidden="true" />
        Ask Assistant
      </button>

      <dialog
        ref={dialogRef}
        id="evermore-chat"
        aria-labelledby="chat-widget-title"
        onCancel={(event) => { event.preventDefault(); close(); }}
        onKeyDown={cycleDialogFocus}
        className="fixed inset-auto top-[var(--chat-top,0px)] right-0 m-0 h-[var(--chat-height,100dvh)] max-h-none w-full max-w-none overflow-hidden bg-paper p-0 text-ink shadow-2xl backdrop:bg-ink/30 sm:top-auto sm:right-6 sm:bottom-6 sm:h-[min(40rem,calc(100dvh-3rem))] sm:w-[min(28rem,calc(100vw-3rem))] sm:rounded-2xl sm:border sm:border-line"
      >
        {isOpen && (
          <div className="flex h-full min-h-0 min-w-0 flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
            <header className="flex shrink-0 items-center justify-between gap-1 border-b border-line bg-card px-3 py-2">
              <h2 id="chat-widget-title" className="min-w-0 text-sm font-semibold">Evermore Assistant</h2>
              <div className="flex shrink-0 gap-1">
                <Link to="/contact" onClick={close} aria-label="Contact support" title="Contact support" className={CONTROL_CLASS}>
                  <LifeBuoy className="h-4 w-4" aria-hidden="true" />
                </Link>
                <button type="button" onClick={handleReset} disabled={Boolean(pending)} aria-label="Reset conversation" title="Reset conversation" className={CONTROL_CLASS}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                </button>
                <button type="button" onClick={close} aria-label="Close assistant" title="Close assistant" className={CONTROL_CLASS}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </header>

            <div
              ref={logRef}
              onScroll={(event) => {
                const log = event.currentTarget;
                followLatest.current = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
              }}
              aria-label="Conversation messages"
              role="log"
              tabIndex={0}
              className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-moss [overflow-wrap:anywhere] sm:p-4"
            >
              {messages.map((msg) => {
                const badge = getBadgeLabel(msg);
                const path = msg.requiresAuth ? "/sign-in" : msg.guidancePath;
                const guidance = Object.hasOwn(GUIDANCE_LABELS, path) ? GUIDANCE_LABELS[path] : null;
                const isUser = msg.sender === "user";
                return (
                  <div key={msg.id} className={`flex min-w-0 flex-col ${isUser ? "items-end" : "items-start"}`}>
                    <div className={`min-w-0 rounded-2xl px-3 py-2.5 text-sm leading-relaxed ${
                      isUser ? "max-w-[90%] bg-ink text-paper" : "max-w-full border border-line bg-card"
                    }`}>
                      <p className="whitespace-pre-line">{msg.text}</p>
                      {msg.cards?.length > 0 && <ProductCards cards={msg.cards} comparison={msg.comparison} close={close} />}
                      {guidance && <Link to={path} onClick={close} className="mt-1 inline-flex min-h-11 items-center font-medium text-wine underline">{guidance}</Link>}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 px-1 text-xs text-ink-soft">
                      <span>{msg.time}</span>
                      {badge && <span className="inline-flex items-center gap-1 font-medium text-moss"><CheckCircle2 className="h-3 w-3" aria-hidden="true" />{badge}</span>}
                    </div>
                  </div>
                );
              })}

              {messages.length === 1 && (
                <div aria-label="Suggested topics" className="flex flex-wrap gap-2">
                  {QUICK_PROMPTS.map(({ label, message }) => (
                    <button key={label} type="button" disabled={Boolean(pending)} onClick={() => {
                      inputRef.current?.focus();
                      handleSend(message);
                    }} className={`${CONTROL_CLASS} rounded-full border border-line bg-card px-3 text-xs`}>
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {pending && (
                <div role="status" className="flex items-center gap-2 text-xs text-ink-soft">
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-moss motion-safe:animate-pulse" />
                  {pending === "reset" ? "Resetting conversation…" : "Assistant is typing…"}
                </div>
              )}

              {failure && (
                <div className="rounded-lg border border-line bg-card px-3 text-sm">
                  {failure.reset && <p role="alert" className="pt-2">We couldn’t reset the conversation. Your messages are still here.</p>}
                  <div className="flex flex-wrap gap-x-3">
                    <button type="button" onClick={() => {
                      inputRef.current?.focus();
                      if (failure.reset) handleReset();
                      else handleSend(failure.text, failure.replyId);
                    }} className={`${CONTROL_CLASS} px-2 font-semibold text-wine`}>
                      {failure.reset ? "Retry reset" : "Retry"}
                    </button>
                    <Link to="/contact" onClick={close} className={`${CONTROL_CLASS} px-2 underline`}>Contact support</Link>
                  </div>
                </div>
              )}
            </div>

            <form onSubmit={(event) => {
              event.preventDefault();
              if (!input.trim() || activeRequest.current) return;
              handleSend(input);
              setInput("");
            }} className="flex shrink-0 items-center gap-2 border-t border-line bg-card p-3">
              <input
                ref={inputRef}
                type="text"
                aria-label="Message Evermore Assistant"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Ask about products or store policies"
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-paper px-3 text-base placeholder:text-muted focus-visible:outline-2 focus-visible:outline-moss sm:text-sm"
              />
              <button type="submit" disabled={Boolean(pending) || !input.trim()} aria-label="Send message" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ink text-paper hover:bg-ink-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss disabled:opacity-50">
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          </div>
        )}
      </dialog>
    </div>
  );
}
