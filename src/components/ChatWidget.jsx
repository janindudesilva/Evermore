import { useEffect, useRef, useState } from "react";
import { Link, useMatch } from "react-router-dom";
import { CheckCircle2, Image, LifeBuoy, MessageSquare, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import ChatCartAction from "./ChatCartAction";
import { useChatAvailability } from "../hooks/useChatAvailability";
import { rotateChatSessionApi, sendChatMessageApi } from "../utils/api";
import { resolveProductImage } from "../utils/productImages";

const QUICK_PROMPTS = [
  "Show me T-shirts",
  "Can I exchange a size?",
  "How long does delivery take?",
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

const UNVERIFIED_ACTIONS = new Set(["BACKEND_UNAVAILABLE", "CATALOGUE_UNCONFIRMED", "STOCK_UNCONFIRMED"]);
const CARD_ACTIONS = new Set(["FOUND", "IN_STOCK", "MULTIPLE_MATCHES"]);
const PRODUCT_STATES = new Set(["MATCHES", "EMPTY", "VARIANT_UNAVAILABLE"]);
const CHAT_RESULT_LABELS = {
  PARTIAL: "Catalogue check incomplete",
  INVENTORY_UNAVAILABLE: "Inventory unavailable",
  CLARIFICATION: "More details needed",
};
const CONTROL_CLASS = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-moss-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss disabled:opacity-50";
const WELCOME = "Hi! I can help you find an item, check your size, or answer questions about delivery and returns.";
const STATUS = {
  online: { label: "Online", dot: "bg-[#16865c]" },
  connecting: { label: "Connecting...", dot: "bg-[#b88626] motion-safe:animate-pulse" },
  offline: { label: "Temporarily unavailable", dot: "bg-[#b94a48]" },
};
const cardPrice = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function makeMessage(id, text, sender = "bot") {
  return { id, text, sender, time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) };
}

function getBadgeLabel(msg) {
  if (!msg.verified || UNVERIFIED_ACTIONS.has(msg.action) || msg.requiresAuth ||
      msg.route === "ACCOUNT_ORDER" || msg.routes?.includes("ACCOUNT_ORDER")) return null;
  if (msg.presentation && (msg.presentation.version !== 2 ||
      (msg.route === "PRODUCT" ? !PRODUCT_STATES.has(msg.presentation.state) ||
        (msg.presentation.state === "MATCHES" && !msg.cards?.length) : msg.presentation.state !== "POLICY"))) return null;
  if (msg.route === "PRODUCT") return hasShoppingVerification(msg) && Object.hasOwn(PRODUCT_BADGES, msg.action) ? PRODUCT_BADGES[msg.action] : null;
  return [msg.route, ...(msg.routes || [])].some((route) => route === "POLICY" || route === "CONTACT")
    ? "Store Information" : null;
}

function hasShoppingVerification(data) {
  const check = data?.verification;
  return check?.version === 1 && check.eligible === true && check.catalogueFactsVerified === true &&
    check.hardConstraints === "PASS" && check.operationComplete === true && check.evidenceAvailable === true;
}

function verifiedCards(data) {
  if (!data?.verified || !hasShoppingVerification(data) || data.route !== "PRODUCT" ||
      !CARD_ACTIONS.has(data.action) || !Array.isArray(data.products)) return [];
  if (data.presentation && (data.presentation.version !== 2 || data.presentation.state !== "MATCHES")) return [];
  const seen = new Set();
  return data.products.filter((product) => {
    if (typeof product?.id !== "string" || !/^[A-Za-z0-9_-]+$/.test(product.id) ||
        typeof product.name !== "string" || !product.name.trim() || seen.has(product.id)) return false;
    if (data.presentation && (product.url !== `/product/${product.id}` ||
        (product.price != null && (!Number.isFinite(product.price) || product.price < 0)))) return false;
    seen.add(product.id);
    return true;
  });
}

function thumbnailUrl(source) {
  if (typeof source !== "string" || !source.trim() || source.trimStart().startsWith("//") || /[\\\u0000-\u001f]/.test(source)) return null;
  try {
    const url = new URL(resolveProductImage(source), `${window.location.origin}/`);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function ProductThumbnail({ source }) {
  const [failed, setFailed] = useState(false);
  const imageClass = "aspect-square w-14 shrink-0 self-start rounded-lg bg-card object-cover";
  const url = thumbnailUrl(source);
  if (!failed && url) {
    return <img className={imageClass} src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  }
  return <span role="img" aria-label="Product image unavailable" className={`${imageClass} grid place-items-center border border-line/55 text-muted`}><Image className="h-4 w-4" aria-hidden="true" /></span>;
}

function ProductCards({ cards, comparison, close, cartActions }) {
  return (
    <div className="mt-3 border-t border-line pt-3">
      <h4 className="mb-2 text-xs font-semibold">{comparison ? "Compare products" : "Matching products"}</h4>
      <ul className={`grid min-w-0 gap-2 ${comparison ? "sm:grid-cols-2" : ""}`}>
        {cards.map((product) => {
          const sizes = Array.isArray(product.sizes) ? product.sizes : [];
          const availableSizes = sizes.filter((size) => Number.isInteger(product.stock?.[size]) && product.stock[size] > 0);
          const availability = availableSizes.length ? `In stock in ${availableSizes.join(", ")}`
            : sizes.length && sizes.every((size) => product.stock?.[size] === 0) ? "Out of stock" : "Availability unconfirmed";
          const canAdd = cartActions && availableSizes.length > 0;
          return (
            <li key={product.id} className={canAdd ? "min-w-0 rounded-xl border border-line bg-paper" : "min-w-0"}>
              <Link
                to={`/product/${product.id}`}
                onClick={close}
                className={`flex min-w-0 gap-2.5 rounded-xl bg-paper p-2.5 hover:bg-moss-soft/40 focus-visible:outline-2 focus-visible:outline-moss motion-safe:transition-colors ${canAdd ? "" : "h-full border border-line hover:border-moss"}`}
              >
                <ProductThumbnail source={product.image} />
                <span className="min-w-0 text-xs">
                  <span className="block text-[13px] leading-snug font-semibold">{product.name}</span>
                  <span className="block text-ink-soft">
                    {typeof product.color === "string" && product.color.trim() && <span className="capitalize">{product.color.trim().toLowerCase()} · </span>}
                    {Number.isFinite(product.price) && product.price >= 0 ? cardPrice.format(product.price) : "Price unavailable"}
                  </span>
                  {(comparison || product.status || availableSizes.length > 0) && <span className="mt-1 block text-moss">{comparison ? availability : product.status || availability}</span>}
                </span>
              </Link>
              {canAdd && <ChatCartAction productId={product.id} closeChat={close} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function cycleDialogFocus(event) {
  if (event.key !== "Tab") return;
  const focusable = event.currentTarget.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]');
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (document.activeElement !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
}

export default function ChatWidget({ opener, onOpen, onClose }) {
  const { user } = useAuth();
  const productId = useMatch("/product/:id")?.params.id;
  const owner = user?._id || null;
  const isOpen = Boolean(opener);
  const availability = useChatAvailability(isOpen);
  const status = STATUS[availability.status];
  const isOffline = availability.status === "offline";
  const [sessionId, setSessionId] = useState(null);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(null);
  const [failure, setFailure] = useState(null);
  const [messages, setMessages] = useState(() => [makeMessage("welcome", WELCOME)]);
  const dialogRef = useRef(null);
  const launcherRef = useRef(null);
  const triggerRef = useRef(null);
  const inputRef = useRef(null);
  const logRef = useRef(null);
  const followLatest = useRef(true);
  const activeRequest = useRef(null);
  const ownerRef = useRef(owner);
  const nextMessageId = useRef(0);

  useEffect(() => {
    if (!productId || isOpen) return;
    const launcher = launcherRef.current;
    const button = triggerRef.current;
    const main = document.querySelector("main");
    if (!main) return;
    let frame;
    const reposition = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const anchor = launcher.getBoundingClientRect();
        const headerBottom = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
        const gap = 8;
        const controls = Array.from(main.querySelectorAll("button, a[href], input, select"), (control) => control.getBoundingClientRect())
          .filter((rect) => rect.width && rect.height && rect.left < anchor.right + gap && rect.right > anchor.left - gap)
          .sort((a, b) => b.bottom - a.bottom);
        let bottom = anchor.bottom;
        for (const rect of controls) {
          if (bottom > rect.top - gap && bottom - anchor.height < rect.bottom + gap) bottom = rect.top - gap;
        }
        button.style.translate = bottom - anchor.height >= headerBottom + gap ? `0 ${bottom - anchor.bottom}px` : "";
      });
    };
    const observer = new ResizeObserver(reposition);
    observer.observe(main);
    observer.observe(launcher);
    window.addEventListener("scroll", reposition, { passive: true });
    window.addEventListener("resize", reposition);
    reposition();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", reposition);
      window.removeEventListener("resize", reposition);
      button.style.translate = "";
    };
  }, [productId, isOpen]);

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
    if (!opener) return;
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
        dialog.style.removeProperty("--chat-width");
        dialog.style.removeProperty("--chat-left");
        return;
      }
      dialog.style.setProperty("--chat-height", `${viewport.height}px`);
      dialog.style.setProperty("--chat-top", `${viewport.offsetTop}px`);
      dialog.style.setProperty("--chat-width", `${viewport.width}px`);
      dialog.style.setProperty("--chat-left", `${viewport.offsetLeft}px`);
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
      (opener.isConnected ? opener : trigger)?.focus({ preventScroll: true });
    };
  }, [opener]);

  useEffect(() => {
    const log = logRef.current;
    if (isOpen && followLatest.current && log) log.scrollTop = log.scrollHeight;
  }, [isOpen, messages, pending, failure, isOffline]);

  const close = onClose;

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
      if (data?.intent === "service_offline" || (data?.presentation?.version === 2 && data.presentation.state === "ASSISTANT_UNAVAILABLE") ||
          typeof data?.reply !== "string" || !data.reply.trim()) {
        availability.chatFailed();
        setFailure({ text: trimmed, replyId: turnId, connection: true });
        return;
      }
      if (data.decisionSource === "evermore_assistant") {
        availability.chatSucceeded();
      }

      const cards = verifiedCards(data);
      showReply({
        ...makeMessage(turnId, data.reply.replace(/\bEvermore (?:Shopping )?Assistant\b/gi, "Evermore AI Assistant")),
        verified: data.verified,
        verification: data.verification,
        presentation: data.presentation,
        route: data.route,
        routes: Array.isArray(data.routes) ? data.routes : [],
        action: data.action,
        intent: data.intent,
        requiresAuth: data.requiresAuth,
        guidancePath: data.guidancePath,
        cards,
        comparison: data.intent === "comparison" && cards.length > 0,
      });
      if (data.presentation?.version === 2 ? data.presentation.retryable === true &&
        ["PARTIAL", "INVENTORY_UNAVAILABLE"].includes(data.presentation.state) : data.action === "BACKEND_UNAVAILABLE") {
        setFailure({ text: trimmed, replyId: turnId });
      }
    } catch (error) {
      if (activeRequest.current !== request) return;
      if (error instanceof TypeError || error?.status === 408 || error?.status >= 500 ||
          (error?.invalidResponse && error.status >= 200 && error.status < 300)) {
        availability.chatFailed();
        setFailure({ text: trimmed, replyId: turnId, connection: true });
        return;
      }
      const description = error?.status === 429
        ? "Too many messages. Wait a moment before retrying."
        : "We couldn’t get a reply. Try again or contact support.";
      showReply(makeMessage(turnId, description));
      if (error?.status === 429) setFailure({ text: trimmed, replyId: turnId });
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
    <div ref={launcherRef} className="fixed z-50 [bottom:max(1rem,env(safe-area-inset-bottom))] [right:max(1rem,env(safe-area-inset-right))] sm:[bottom:max(1.5rem,env(safe-area-inset-bottom))] sm:[right:max(1.5rem,env(safe-area-inset-right))]">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-controls="evermore-chat"
        aria-expanded={isOpen}
        onClick={(event) => onOpen(event.currentTarget)}
        className="flex min-h-12 items-center gap-2.5 whitespace-nowrap rounded-full border border-moss bg-moss px-4 py-2.5 font-display text-sm font-semibold text-paper shadow-lg hover:bg-ink hover:shadow-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss motion-safe:transition-colors sm:px-5"
      >
        <MessageSquare className="h-4 w-4" aria-hidden="true" />
        Ask Evermore AI
        {availability.recent && <span className={`h-2 w-2 rounded-full ${status.dot}`} role="img" aria-label={status.label} />}
      </button>

      <dialog
        ref={dialogRef}
        id="evermore-chat"
        aria-labelledby="chat-widget-title"
        onCancel={(event) => { event.preventDefault(); close(); }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") availability.touch();
          cycleDialogFocus(event);
        }}
        className="fixed inset-auto top-[var(--chat-top,0px)] left-[var(--chat-left,0px)] m-0 h-[var(--chat-height,100dvh)] max-h-none w-[var(--chat-width,100%)] max-w-none overflow-hidden bg-paper p-0 text-ink shadow-2xl backdrop:bg-ink/30 sm:top-auto sm:right-6 sm:bottom-6 sm:left-auto sm:h-[min(40rem,calc(100dvh-3rem))] sm:w-[min(28rem,calc(100vw-3rem))] sm:rounded-2xl sm:border sm:border-line"
      >
        {isOpen && (
          <div className="flex h-full min-h-0 min-w-0 flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
            <header className="flex shrink-0 items-center justify-between gap-1 border-b border-line bg-card px-3 py-2 sm:px-4">
              <div className="min-w-0">
                <h2 id="chat-widget-title" className="flex items-center gap-1.5 font-display text-sm leading-tight font-semibold sm:text-base">
                  <span>Evermore AI Assistant</span>
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
                </h2>
                <p role="status" aria-live="polite" aria-atomic="true" className="mt-1 flex items-center gap-1.5 text-[11px] leading-tight text-ink-soft sm:text-xs">
                  <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${status.dot}`} />
                  {status.label}
                </p>
              </div>
              <div className="flex shrink-0">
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
              onPointerDown={availability.touch}
              onWheel={availability.touch}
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
                const guidance = path === "/account" && msg.route === "ACCOUNT_ORDER" && msg.intent === "order_tracking"
                  ? "View order history" : Object.hasOwn(GUIDANCE_LABELS, path) ? GUIDANCE_LABELS[path] : null;
                const isUser = msg.sender === "user";
                return (
                  <div key={msg.id} className={`flex min-w-0 flex-col ${isUser ? "items-end" : "items-start"}`}>
                    <div className={`min-w-0 rounded-2xl px-3 py-2.5 text-sm leading-relaxed ${
                      isUser ? "max-w-[90%] bg-moss text-paper" : "max-w-full border border-line bg-card"
                    }`}>
                      <p className="whitespace-pre-line">{msg.text}</p>
                      {msg.cards?.length > 0 && <ProductCards key={owner ?? "guest"} cards={msg.cards} comparison={msg.comparison} close={close}
                        cartActions={msg.presentation?.version === 2 && pending !== "reset"} />}
                      {guidance && <Link to={path} onClick={close} className="mt-1 inline-flex min-h-11 items-center font-medium text-wine underline">{guidance}</Link>}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 px-1 text-xs text-ink-soft">
                      <span>{msg.time}</span>
                      {badge && <span className="inline-flex items-center gap-1 font-medium text-moss"><CheckCircle2 className="h-3 w-3" aria-hidden="true" />{badge}</span>}
                      {msg.route === "PRODUCT" && msg.presentation?.version === 2 && msg.presentation.policyVerified === true &&
                        <span className="inline-flex items-center gap-1 font-medium text-moss"><CheckCircle2 className="h-3 w-3" aria-hidden="true" />Store Information</span>}
                      {msg.presentation?.version === 2 && Object.hasOwn(CHAT_RESULT_LABELS, msg.presentation.state) &&
                        <span>{CHAT_RESULT_LABELS[msg.presentation.state]}</span>}
                    </div>
                  </div>
                );
              })}

              {messages.length === 1 && (
                <div role="group" aria-label="Suggested topics" className="flex flex-wrap gap-2">
                  {QUICK_PROMPTS.map((message) => (
                    <button key={message} type="button" disabled={Boolean(pending) || isOffline} onClick={() => {
                      inputRef.current?.focus();
                      handleSend(message);
                    }} className="min-h-11 rounded-full border border-line bg-moss-soft px-3 text-left text-sm font-medium text-moss hover:border-moss hover:bg-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss disabled:opacity-55 motion-safe:transition-colors">
                      {message}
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

              {failure && !isOffline && (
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

            {isOffline && (
              <div className="mx-3 mb-2 shrink-0 rounded-xl border border-line bg-card px-3 pt-2 text-xs text-ink-soft sm:mx-4">
                <p>Our AI assistant is temporarily unavailable. Please try again in a moment.</p>
                <div className="flex flex-wrap gap-x-3">
                  <button type="button" disabled={Boolean(pending) || navigator.onLine === false} onClick={() => {
                    if (failure?.connection) handleSend(failure.text, failure.replyId);
                    else availability.retry();
                  }} className={`${CONTROL_CLASS} px-2 font-semibold text-moss`}>Retry</button>
                  <Link to="/contact" onClick={close} className={`${CONTROL_CLASS} px-2 underline`}>Contact Support</Link>
                </div>
              </div>
            )}

            <form onPointerDown={availability.touch} onSubmit={(event) => {
              event.preventDefault();
              if (!input.trim() || activeRequest.current || isOffline) return;
              handleSend(input);
              setInput("");
            }} className="flex shrink-0 items-center gap-2 border-t border-line bg-card p-3">
              <input
                ref={inputRef}
                type="text"
                aria-label="Message Evermore AI Assistant"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Ask about Evermore"
                className="min-h-11 min-w-0 flex-1 rounded-xl border border-line bg-paper px-3 text-base placeholder:text-ink-soft focus-visible:outline-2 focus-visible:outline-moss sm:text-sm"
              />
              <button type="submit" disabled={Boolean(pending) || isOffline || !input.trim()} aria-label="Send message" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-moss text-paper hover:bg-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss disabled:opacity-50">
                <Send className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          </div>
        )}
      </dialog>
    </div>
  );
}
