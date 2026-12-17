import { useState } from "react";
import { Link } from "react-router-dom";
import { AtSign, MessageSquare, CheckCircle2 } from "lucide-react";
import logo from "../assets/Evermore Logo.jpeg";
import { SUPPORT_EMAIL } from "../data/support";
import { submitNewsletterApi, unsubscribeNewsletterApi } from "../utils/api";

const shopLinks = ["New Arrivals", "Essentials", "Outerwear", "Featured"].map((label) => ({
  label,
  to: `/shop?${new URLSearchParams({ category: label })}`,
}));
const supportLinks = [
  { label: "Contact Us", to: "/contact" },
  { label: "Sizing Guide", to: "/contact#sizing" },
  { label: "Shipping", to: "/contact#shipping" },
  { label: "Returns", to: "/contact#returns" },
];
const companyLinks = [{ label: "About", to: "/about" }];
const iconClass = "w-8 h-8 rounded-full bg-paper border border-line flex items-center justify-center text-ink-soft hover:text-ink hover:border-gold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss transition-colors";

export default function Footer({ onOpenChat, chatOpen }) {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [mode, setMode] = useState("subscribe"); // "subscribe" | "unsubscribe"
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState(null);
  const [isError, setIsError] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading || !email.trim()) return;

    if (mode === "subscribe" && !consent) {
      setIsError(true);
      setMessage("Please confirm your consent to receive newsletters.");
      return;
    }

    try {
      setLoading(true);
      setMessage(null);
      setIsError(false);

      if (mode === "subscribe") {
        const res = await submitNewsletterApi(email, consent);
        setMessage(res.message);
        setEmail("");
        setConsent(false);
      } else {
        const res = await unsubscribeNewsletterApi(email);
        setMessage(res.message || "You have been unsubscribed from the newsletter.");
        setEmail("");
      }
    } catch (err) {
      setIsError(true);
      setMessage(err.status ? err.message : "We couldn’t reach the store right now. Please try again in a moment.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <footer className="mt-16 sm:mt-24 border-t border-line/60 bg-paper">
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 pt-10 sm:pt-14 pb-10 sm:pb-14">
        <div className="bg-card border border-line rounded-3xl px-5 sm:px-8 lg:px-12 py-8 sm:py-12 text-center mb-10 sm:mb-14 shadow-xs">
          <p className="font-mono-label text-xs text-muted uppercase mb-3">Stay Stitched In</p>
          <h3 className="font-display text-2xl sm:text-3xl font-semibold mb-3">
            {mode === "subscribe" ? "Join the mailing list" : "Unsubscribe from mailing list"}
          </h3>
          <p className="text-ink-soft text-sm sm:text-base mb-7 max-w-lg mx-auto">
            {mode === "subscribe"
              ? "New drops, restocks, and seasonal previews — delivered thoughtfully."
              : "Enter your email address to remove yourself from our newsletter list."}
          </p>

          {message && (
            <div
              role={isError ? "alert" : "status"}
              className={`mb-4 max-w-sm mx-auto p-3 rounded-xl text-xs flex items-center justify-center gap-2 ${
                isError ? "bg-wine-soft text-wine border border-wine/20" : "bg-moss-soft text-moss border border-moss/20"
              }`}
            >
              {!isError && <CheckCircle2 size={14} />}
              <span>{message}</span>
            </div>
          )}

          <form id="evermore-journal" tabIndex={-1} className="mx-auto max-w-md scroll-mt-24 space-y-3" onSubmit={handleSubmit}>
            <div className="flex flex-col sm:flex-row items-center gap-2.5">
              <input
                type="email"
                aria-label="Email address for the Evermore Journal"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email"
                className="w-full sm:flex-1 rounded-full border border-line bg-paper px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold/35"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full sm:w-auto rounded-full bg-moss text-paper px-6 py-2.5 text-sm font-medium whitespace-nowrap hover:bg-moss/90 transition-colors disabled:opacity-50"
              >
                {loading ? "Processing..." : mode === "subscribe" ? "Subscribe" : "Unsubscribe"}
              </button>
            </div>

            {mode === "subscribe" && (
              <label className="flex items-center justify-center gap-2 text-xs text-muted cursor-pointer text-left px-2">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  required
                  className="rounded border-line text-moss focus:ring-gold/35 shrink-0"
                />
                <span>I agree to receive THE EVERMORE journal and agree to the privacy policy.</span>
              </label>
            )}

            <div className="pt-1">
              {mode === "subscribe" ? (
                <button
                  type="button"
                  onClick={() => {
                    setMode("unsubscribe");
                    setMessage(null);
                    setIsError(false);
                  }}
                  className="text-xs text-muted hover:text-ink underline transition-colors"
                >
                  Need to unsubscribe?
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMode("subscribe");
                    setMessage(null);
                    setIsError(false);
                  }}
                  className="text-xs text-muted hover:text-ink underline transition-colors"
                >
                  ← Back to newsletter subscription
                </button>
              )}
            </div>
          </form>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-8 lg:gap-10 pb-10 sm:pb-12 border-b border-line">
          <div className="col-span-2 md:col-span-1 lg:col-span-2">
            <div className="flex items-center gap-2 font-display font-semibold mb-2">
              <img src={logo} alt="The Evermore Logo" className="w-6 h-6 rounded-full object-cover" />
              THE EVERMORE
            </div>
            <p className="text-sm text-muted mb-4 max-w-xs">Considered clothing, made from natural fibers and crafted to last.</p>
            <div className="flex gap-2">
              <a href={`mailto:${SUPPORT_EMAIL}`} aria-label="Email Evermore support" className={iconClass}>
                <AtSign size={14} strokeWidth={1.75} aria-hidden="true" />
              </a>
              <button type="button" aria-label="Open Evermore AI Assistant" aria-haspopup="dialog"
                aria-controls="evermore-chat" aria-expanded={chatOpen} className={iconClass}
                onClick={(event) => onOpenChat(event.currentTarget)}>
                <MessageSquare size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
          <FooterCol title="Shop" items={shopLinks} />
          <FooterCol title="Support" items={supportLinks} />
          <FooterCol title="Company" items={companyLinks} />
        </div>
        <p className="text-xs text-muted text-center pt-6 font-mono-label">
          © 2026 THE EVERMORE. All rights reserved.
        </p>
      </div>
    </footer>
  );
}

function FooterCol({ title, items }) {
  return (
    <div>
      <p className="font-mono-label text-xs uppercase text-muted mb-3">{title}</p>
      <ul className="space-y-2 text-sm text-ink-soft">
        {items.map(({ label, to }) => (
          <li key={to}>
            <Link to={to} state={{ fromFooter: true }} className="rounded-sm hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss transition-colors">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
