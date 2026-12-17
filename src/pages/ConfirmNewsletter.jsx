import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { confirmNewsletterApi } from "../utils/api";

export default function ConfirmNewsletter() {
  const { hash, state } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get("token");
  return <Confirmation key={hash} token={token} confirmed={!token && state?.newsletterConfirmed === true} />;
}

function Confirmation({ token, confirmed }) {
  const navigate = useNavigate();
  const validToken = /^[A-Za-z0-9_-]{43}$/.test(token ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);

  async function confirm(event) {
    event.preventDefault();
    if (!validToken || pending) return;
    setPending(true);
    setError(null);
    try {
      await confirmNewsletterApi(token);
      navigate("/newsletter/confirm", { replace: true, state: { newsletterConfirmed: true } });
    } catch (err) {
      setError({ message: err.message || "We couldn’t confirm your subscription. Please try again.", expired: err.status === 410 });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mx-auto my-10 w-[calc(100%-2rem)] max-w-lg rounded-3xl border border-line bg-card px-6 py-8 text-center shadow-xs sm:my-16 sm:px-10">
      <p className="font-mono-label text-xs uppercase tracking-widest text-moss">The Evermore Journal</p>
      <h1 className="mt-3 font-display text-2xl font-semibold text-ink sm:text-3xl">{confirmed ? "Subscription confirmed" : "Confirm your subscription"}</h1>
      {confirmed ? (
        <p role="status" className="mt-3 text-sm text-ink-soft">You’re subscribed to the Evermore Journal.</p>
      ) : (
        <>
          {validToken && !error?.expired && (
            <form onSubmit={confirm}>
              <p className="mt-3 text-sm text-ink-soft">Confirm to receive new collections, restocks, and seasonal previews from THE EVERMORE.</p>
              <button type="submit" disabled={pending} className="mt-6 min-h-11 rounded-full bg-moss px-6 py-2 text-sm font-medium text-paper hover:bg-moss/90 disabled:opacity-60">
                {pending ? "Confirming…" : "Confirm"}
              </button>
            </form>
          )}
          {(error || !validToken) && (
            <p role="alert" className="mt-4 text-sm text-wine">{error?.message || "This confirmation link is missing or invalid. Sign up again to request a new email."}</p>
          )}
        </>
      )}
      <Link to={confirmed ? "/" : "#evermore-journal"} className="mt-5 inline-flex text-sm text-moss underline underline-offset-4">
        {confirmed ? "Back to Evermore" : "Go to newsletter signup"}
      </Link>
    </section>
  );
}
