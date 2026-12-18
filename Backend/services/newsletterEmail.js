export const confirmationHours = 24;

function rejectSend(reason, status, providerReason) {
  console.warn("[newsletter] confirmation email failed", {
    reason,
    ...(status && { status }),
    ...(providerReason && { providerReason }),
  });
  throw new Error("Could not send newsletter confirmation");
}

async function classifyBrevoRejection(response) {
  if (response.status !== 401 && response.status !== 403) return undefined;

  const details = await response.json().catch(() => null);
  const message = typeof details?.message === "string" ? details.message.toLowerCase() : "";

  // Return only fixed labels. Provider messages may contain email or network details.
  if (/unrecogni[sz]ed ip|unauthori[sz]ed ip|ip address is not authori[sz]ed/.test(message)) {
    return "ip_not_authorized";
  }
  if (message.includes("access denied for resource") ||
      message.includes("required permission")) return "key_permission_denied";
  if (message.includes("key not found") || message.includes("invalid api key")) return "invalid_api_key";
  if (message.includes("sending platform") || message.includes("smtp account is not yet activated") ||
      message.includes("transactional platform")) return "sending_platform_unavailable";
  if (message.includes("sender") &&
      /not verified|not valid|invalid|not authenticated|not allowed|not authorized/.test(message)) {
    return "sender_not_allowed";
  }
  return "unclassified";
}

export async function sendNewsletterConfirmation(email, token, { unsubscribe = false } = {}) {
  const key = process.env.BREVO_API_KEY?.trim();
  const sender = process.env.NEWSLETTER_FROM_EMAIL?.trim();
  if (!key) rejectSend("missing_api_key");
  if (!/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(sender || "")) rejectSend("invalid_sender");

  const storefront = URL.parse(process.env.NEWSLETTER_PUBLIC_URL ?? "");
  if (!storefront) rejectSend("invalid_public_url");
  const isLocal = storefront.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(storefront.hostname) && process.env.NODE_ENV !== "production";
  if ((storefront.protocol !== "https:" && !isLocal) || storefront.username || storefront.password ||
      storefront.pathname !== "/" || storefront.search || storefront.hash) {
    rejectSend("invalid_public_url");
  }

  const link = new URL(unsubscribe ? "/newsletter/unsubscribe" : "/newsletter/confirm", storefront);
  link.hash = new URLSearchParams({ token }).toString();
  const subject = unsubscribe ? "Confirm your Evermore Journal unsubscribe request" : "Confirm your Evermore Journal subscription";
  const message = unsubscribe
    ? "Open the confirmation page and select Confirm to stop receiving the Evermore Journal."
    : "Confirm your subscription to the Evermore Journal for new collections, restocks, and seasonal previews.";
  const expiry = `This link expires in ${confirmationHours} hours. If you didn’t request this, you can ignore this email.`;
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": key, Accept: "application/json", "Content-Type": "application/json" },
    signal: AbortSignal.timeout(8000),
    redirect: "error",
    body: JSON.stringify({
      sender: { name: "THE EVERMORE", email: sender },
      to: [{ email }],
      subject,
      htmlContent: `<div style="background:#f6f2e9;padding:28px 16px;color:#26382c;font-family:Arial,sans-serif">
        <div style="max-width:520px;margin:auto;background:#fffdf6;border:1px solid #ded7c9;border-radius:18px;padding:28px">
          <p style="font-size:13px;letter-spacing:0.12em">THE EVERMORE</p>
          <h1 style="font-size:24px">${subject}</h1>
          <p style="line-height:1.5">${message}</p>
          <p><a href="${link}" style="display:inline-block;background:#26382c;color:#fffdf6;border-radius:24px;padding:12px 20px;text-decoration:none">Open confirmation page</a></p>
          <p style="font-size:14px;line-height:1.5">${expiry}</p>
        </div></div>`,
    }),
  }).catch((error) => rejectSend(error.name === "TimeoutError" ? "provider_timeout" : "provider_unreachable"));

  if (!response.ok) rejectSend("provider_rejected", response.status, await classifyBrevoRejection(response));
  const data = await response.json().catch(() => rejectSend("invalid_provider_response"));
  if (typeof data?.messageId !== "string" || !data.messageId.trim()) rejectSend("invalid_provider_response");
}
