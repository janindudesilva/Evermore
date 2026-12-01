import { useState, useRef, useEffect } from "react";
import { Link } from "react-router-dom";
import {
  MessageSquare,
  X,
  Send,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
  LogIn,
  RotateCcw,
} from "lucide-react";
import { sendChatMessageApi } from "../utils/api";

const QUICK_PROMPTS = [
  "Do you have the Everyday Tee in black size M?",
  "What items do you have in stock in size M?",
  "Do you carry Field Jackets in size L?",
  "Do you sell Nike shoes?",
];

export default function ChatWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const [sessionId, setSessionId] = useState(() => "session_" + Math.random().toString(36).slice(2, 11));
  const [inputMessage, setInputMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  // Requirement 9: Verified badge is FALSE on initial greetings & only true when backend confirms data
  const [messages, setMessages] = useState([
    {
      id: "welcome",
      sender: "bot",
      text: "Hello! I am the Evermore Shopping Assistant. Ask me about real-time stock availability, sizing, colours, or items in our collection.",
      verified: false,
      products: [],
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    },
  ]);

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);

  // Auto-scroll to latest message
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isLoading, isOpen]);

  // Focus input on widget open
  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => inputRef.current?.focus(), 150);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  // Handle ESC key to close
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && isOpen) {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  const handleSend = async (messageText = null) => {
    const textToSend = (messageText || inputMessage).trim();
    if (!textToSend || isLoading) return;

    setError(null);
    setInputMessage("");

    const userMessageId = `user-${Date.now()}`;
    const userMsg = {
      id: userMessageId,
      sender: "user",
      text: textToSend,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setIsLoading(true);

    try {
      const data = await sendChatMessageApi(textToSend, sessionId);

      const botMessageId = `bot-${Date.now()}`;
      const botMsg = {
        id: botMessageId,
        sender: "bot",
        text: data?.reply || "I received your request, but could not produce a response.",
        verified: Boolean(data?.verified),
        requiresAuth: Boolean(data?.requiresAuth),
        products: Array.isArray(data?.products) ? data.products : [],
        action: data?.action,
        route: data?.route,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      console.error("Chat communication failure:", err);
      setError("Unable to connect to Evermore Assistant. Please check your connection.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleReset = () => {
    const newSessionId = "session_" + Math.random().toString(36).slice(2, 11);
    setSessionId(newSessionId);
    setMessages([
      {
        id: "welcome",
        sender: "bot",
        text: "Conversation refreshed. How may I help you with our collection?",
        verified: false,
        products: [],
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    ]);
    setError(null);
  };

  return (
    <div className="fixed bottom-6 right-6 z-50 flex flex-col items-end">
      {/* Expanded Chat Drawer */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="Evermore AI Assistant"
          className="mb-3.5 w-[380px] max-w-[calc(100vw-2rem)] h-[560px] max-h-[calc(100vh-7rem)] bg-paper rounded-2xl shadow-2xl border border-line flex flex-col overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-200"
        >
          {/* Header */}
          <div className="bg-card border-b border-line px-4 py-3 flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <div className="w-8 h-8 rounded-full bg-moss text-paper flex items-center justify-center font-mono text-xs font-semibold shadow-xs">
                EA
              </div>
              <div>
                <div className="flex items-center space-x-1.5">
                  <h3 className="text-sm font-semibold tracking-tight text-ink">EVERMORE ASSISTANT</h3>
                  <Sparkles className="w-3.5 h-3.5 text-gold" />
                </div>
                <div className="flex items-center space-x-1 text-[11px] text-ink-soft">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>Real-Time Inventory Verified</span>
                </div>
              </div>
            </div>

            <div className="flex items-center space-x-1">
              <button
                type="button"
                onClick={handleReset}
                title="Reset conversation"
                className="p-1.5 rounded-md text-ink-soft hover:text-ink hover:bg-paper transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close assistant"
                className="p-1.5 rounded-md text-ink-soft hover:text-ink hover:bg-paper transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Quick Prompts Bar */}
          <div className="bg-paper/80 border-b border-line/50 px-3 py-2 flex items-center space-x-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[10px] font-mono uppercase tracking-wider text-muted shrink-0">Try:</span>
            {QUICK_PROMPTS.map((prompt, idx) => (
              <button
                key={idx}
                type="button"
                disabled={isLoading}
                onClick={() => handleSend(prompt)}
                className="shrink-0 text-[11px] px-2.5 py-1 rounded-full bg-card hover:bg-moss-soft text-ink border border-line/60 hover:border-moss transition-all cursor-pointer whitespace-nowrap"
              >
                {prompt}
              </button>
            ))}
          </div>

          {/* Messages Container */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-paper/50">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.sender === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-line shadow-xs ${
                    msg.sender === "user"
                      ? "bg-ink text-paper rounded-br-xs"
                      : "bg-card text-ink border border-line rounded-bl-xs"
                  }`}
                >
                  {msg.text}

                  {/* Requirement 8: Multiple product results rendered as readable separate items */}
                  {msg.products && msg.products.length > 0 && (() => {
                    const validProducts = msg.products.filter(
                      (p) => !p.status?.includes(": 0 available")
                    );
                    if (validProducts.length === 0) return null;
                    return (
                      <div className="mt-3 pt-2.5 border-t border-line/60 space-y-1.5">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-muted">
                          Available Items ({validProducts.length}):
                        </div>
                        <div className="grid grid-cols-1 gap-1.5">
                          {validProducts.map((prod, idx) => (
                            <div
                              key={idx}
                              onClick={() => handleSend(`Do you have the ${prod.name} in stock?`)}
                              className="p-2 rounded-xl bg-paper/90 border border-line/80 flex items-center justify-between hover:border-moss hover:bg-moss-soft/40 transition-all cursor-pointer group text-left"
                            >
                              <div className="min-w-0 flex-1 pr-2">
                                <div className="font-semibold text-xs text-ink truncate group-hover:text-moss">
                                  {prod.name}
                                </div>
                                <div className="text-[11px] text-ink-soft">
                                  {prod.color} • <span className="font-medium text-moss">{prod.status}</span>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="font-mono text-xs font-semibold text-ink">
                                  ${Number(prod.price).toFixed(2)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Sign-in prompt for protected actions */}
                  {msg.requiresAuth && (
                    <div className="mt-2.5 pt-2 border-t border-line/60">
                      <Link
                        to="/sign-in"
                        onClick={() => setIsOpen(false)}
                        className="inline-flex items-center space-x-1.5 text-xs font-medium text-wine hover:underline"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        <span>Sign In to Your Account</span>
                      </Link>
                    </div>
                  )}
                </div>

                {/* Sub-label with timestamp & verified badge (Requirement 9) */}
                <div className="flex items-center space-x-1.5 mt-1 px-1">
                  <span className="text-[10px] text-muted font-mono">{msg.time}</span>
                  {msg.verified && (
                    <span className="inline-flex items-center space-x-0.5 text-[10px] font-medium text-moss">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                      <span>{msg.action === "IN_STOCK" ? "In Stock" : "Catalogue Verified"}</span>
                    </span>
                  )}
                </div>
              </div>
            ))}

            {/* Loading Indicator */}
            {isLoading && (
              <div className="flex items-start space-x-2">
                <div className="bg-card text-ink border border-line rounded-2xl rounded-bl-xs px-3.5 py-2.5 text-xs flex items-center space-x-2 shadow-xs">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-moss" />
                  <span className="text-ink-soft">Checking live inventory & store data...</span>
                </div>
              </div>
            )}

            {/* Error Notification */}
            {error && (
              <div className="flex items-center space-x-2 p-2.5 rounded-lg bg-wine-soft text-wine text-xs border border-wine/30">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="flex-1">{error}</span>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="text-wine font-semibold hover:underline text-[11px]"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Input Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-3 bg-card border-t border-line flex items-center space-x-2"
          >
            <input
              ref={inputRef}
              type="text"
              value={inputMessage}
              onChange={(e) => setInputMessage(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isLoading}
              placeholder="Ask about items, sizes, or stock..."
              className="flex-1 bg-paper border border-line rounded-xl px-3.5 py-2 text-xs sm:text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-1 focus:ring-ink transition-all"
            />
            <button
              type="submit"
              disabled={isLoading || !inputMessage.trim()}
              title="Send message"
              className="p-2 rounded-xl bg-ink text-paper hover:bg-ink-soft disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-xs cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Floating Toggle Pill / Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="group relative flex items-center space-x-2.5 px-4 py-3 rounded-full bg-ink text-paper shadow-xl hover:shadow-2xl hover:scale-[1.02] active:scale-[0.98] transition-all cursor-pointer border border-line"
      >
        <span className="relative flex h-2.5 w-2.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500" />
        </span>
        <MessageSquare className="w-4 h-4 text-paper" />
        <span className="text-xs font-medium tracking-wide font-mono uppercase">
          {isOpen ? "Close Assistant" : "Ask Assistant"}
        </span>
      </button>
    </div>
  );
}
