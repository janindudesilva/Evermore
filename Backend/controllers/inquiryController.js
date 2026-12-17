import { createHash, randomBytes } from "node:crypto";
import Inquiry from "../models/Inquiry.js";
import Newsletter from "../models/Newsletter.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { confirmationHours, sendNewsletterConfirmation } from "../services/newsletterEmail.js";

const resendWaitMs = 60_000;
const tokenHash = (token) => createHash("sha256").update(token).digest("hex");
const isNewsletterToken = (token) => typeof token === "string" && /^[a-zA-Z0-9_-]{43}$/.test(token);
const isNewsletterEmail = (email) => email.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);

// POST /api/inquiries/contact
export async function submitContact(req, res) {
  try {
    const { name, email, subject, message } = req.body || {};

    if (!name || typeof name !== "string" || name.trim().length < 2) {
      return ApiResponse.error(res, "Full name is required (minimum 2 characters)", 400);
    }
    if (name.trim().length > 100) {
      return ApiResponse.error(res, "Name cannot exceed 100 characters", 400);
    }

    if (!email || typeof email !== "string") {
      return ApiResponse.error(res, "Email address is required", 400);
    }
    const emailRegex = /^\S+@\S+\.\S+$/;
    if (!emailRegex.test(email.trim())) {
      return ApiResponse.error(res, "Please provide a valid email address", 400);
    }

    if (subject && String(subject).length > 200) {
      return ApiResponse.error(res, "Subject cannot exceed 200 characters", 400);
    }

    if (!message || typeof message !== "string" || message.trim().length < 5) {
      return ApiResponse.error(res, "Message is required (minimum 5 characters)", 400);
    }
    if (message.trim().length > 5000) {
      return ApiResponse.error(res, "Message cannot exceed 5000 characters", 400);
    }

    // Persist contact inquiry in MongoDB
    const inquiry = await Inquiry.create({
      name: name.trim(),
      email: email.toLowerCase().trim(),
      subject: subject ? String(subject).trim() : "General Inquiry",
      message: message.trim(),
      status: "new",
      ip: req.ip || req.headers?.["x-forwarded-for"] || "",
    });

    return ApiResponse.success(
      res,
      "Thank you. Your inquiry has been received by our client service team. We will review your message and reply via email within 24-48 business hours.",
      {
        id: inquiry._id,
        receivedAt: inquiry.createdAt,
        status: inquiry.status,
      },
      200
    );
  } catch (err) {
    console.error("Contact inquiry submission error:", err.message);
    return ApiResponse.error(res, "Could not submit inquiry due to a database error. Please try again later.", 500);
  }
}

// POST /api/inquiries/newsletter
export async function submitNewsletter(req, res) {
  const { email, consent } = req.body || {};
  if (typeof email !== "string" || !email.trim()) return ApiResponse.error(res, "Email address is required", 400);
  const normalizedEmail = email.trim().toLowerCase();
  if (!isNewsletterEmail(normalizedEmail)) {
    return ApiResponse.error(res, "Please provide a valid email address", 400);
  }
  if (consent !== true) return ApiResponse.error(res, "Consent is required to subscribe to the newsletter", 400);

  const now = Date.now();
  const token = randomBytes(32).toString("base64url");
  const hash = tokenHash(token);
  try {
    let previous;
    try {
      previous = await Newsletter.findOneAndUpdate({
        email: normalizedEmail,
        status: { $in: ["pending", "unsubscribed"] },
        $or: [
          { lastConfirmationAttemptAt: null },
          { lastConfirmationAttemptAt: { $lte: new Date(now - resendWaitMs) } },
        ],
      }, {
        $set: {
          email: normalizedEmail,
          consent: true,
          status: "pending",
          subscribedAt: null,
          confirmationTokenHash: hash,
          confirmationExpiresAt: new Date(now + confirmationHours * 60 * 60 * 1000),
          lastConfirmationAttemptAt: new Date(now),
        },
      }, { upsert: true, runValidators: true, returnDocument: "before" }).select("+confirmationTokenHash").lean();
    } catch (error) {
      if (error.code !== 11000) throw error;
      const existing = await Newsletter.findOne({ email: normalizedEmail }).select("status lastConfirmationAttemptAt").lean();
      if (!existing) throw error;
      if (!existing.status || existing.status === "subscribed") {
        return ApiResponse.error(res, "This email address is already subscribed to the Evermore Journal.", 409);
      }
      const remaining = (existing.lastConfirmationAttemptAt?.getTime() ?? now) + resendWaitMs - now;
      res.setHeader("Retry-After", Math.max(1, Math.ceil(remaining / 1000)));
      return ApiResponse.error(res, "Please wait a minute before requesting another confirmation email.", 429);
    }

    try {
      await sendNewsletterConfirmation(normalizedEmail, token);
    } catch {
      // A failed resend should leave the last unexpired link usable. A newer change takes precedence.
      const restore = previous?.status === "pending" && previous.confirmationTokenHash && previous.confirmationExpiresAt > new Date();
      const tokenUpdate = restore
        ? { $set: { confirmationTokenHash: previous.confirmationTokenHash, confirmationExpiresAt: previous.confirmationExpiresAt } }
        : { $unset: { confirmationTokenHash: "", confirmationExpiresAt: "" } };
      await Newsletter.updateOne({ email: normalizedEmail, status: "pending", confirmationTokenHash: hash }, tokenUpdate);
      return ApiResponse.error(res, "We couldn’t send the confirmation email right now. Please try again in a minute.", 503);
    }

    return ApiResponse.success(res, "Check your inbox to confirm your subscription", { status: "pending" });
  } catch {
    console.error("Could not process newsletter signup.");
    return ApiResponse.error(res, "We couldn’t process your subscription right now. Please try again later.", 500);
  }
}

// POST /api/inquiries/newsletter/confirm
export async function confirmNewsletter(req, res) {
  const { token } = req.body || {};
  const invalidLink = "This confirmation link is invalid, expired, or already used. Sign up again to request a new email.";
  if (!isNewsletterToken(token)) return ApiResponse.error(res, invalidLink, 410);

  try {
    const now = new Date();
    const result = await Newsletter.updateOne({
      status: "pending",
      consent: true,
      confirmationTokenHash: tokenHash(token),
      confirmationExpiresAt: { $gt: now },
    }, {
      $set: { status: "subscribed", subscribedAt: now, unsubscribedAt: null },
      $unset: { confirmationTokenHash: "", confirmationExpiresAt: "" },
    });
    if (!result.modifiedCount) return ApiResponse.error(res, invalidLink, 410);
    return ApiResponse.success(res, "You’re subscribed to the Evermore Journal.", { status: "subscribed" });
  } catch {
    console.error("Could not confirm newsletter signup.");
    return ApiResponse.error(res, "We couldn’t confirm your subscription right now. Please try again.", 500);
  }
}

// POST /api/inquiries/newsletter/unsubscribe
export async function requestNewsletterUnsubscribe(req, res) {
  const { email } = req.body || {};
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!isNewsletterEmail(normalizedEmail)) return ApiResponse.error(res, "Please provide a valid email address", 400);

  try {
    const now = Date.now();
    const token = randomBytes(32).toString("base64url");
    const hash = tokenHash(token);
    const previous = await Newsletter.findOneAndUpdate({
      email: normalizedEmail,
      status: { $ne: "unsubscribed" },
      $or: [
        { lastUnsubscribeAttemptAt: null },
        { lastUnsubscribeAttemptAt: { $lte: new Date(now - resendWaitMs) } },
      ],
    }, {
      $set: {
        unsubscribeTokenHash: hash,
        unsubscribeExpiresAt: new Date(now + confirmationHours * 60 * 60 * 1000),
        lastUnsubscribeAttemptAt: new Date(now),
      },
    }, { returnDocument: "before" }).select("+unsubscribeTokenHash").lean();

    if (previous) {
      try {
        await sendNewsletterConfirmation(normalizedEmail, token, { unsubscribe: true });
      } catch {
        const restore = previous.unsubscribeTokenHash && previous.unsubscribeExpiresAt > new Date();
        const tokenUpdate = restore
          ? { $set: { unsubscribeTokenHash: previous.unsubscribeTokenHash, unsubscribeExpiresAt: previous.unsubscribeExpiresAt } }
          : { $unset: { unsubscribeTokenHash: "", unsubscribeExpiresAt: "" } };
        await Newsletter.updateOne({ _id: previous._id, unsubscribeTokenHash: hash }, tokenUpdate);
      }
    }
  } catch {
    console.error("Could not process newsletter unsubscribe link request.");
  }
  return ApiResponse.success(res, "If this address is on our mailing list, check your inbox for an unsubscribe link.", null, 202);
}

// POST /api/inquiries/newsletter/unsubscribe/confirm
export async function confirmNewsletterUnsubscribe(req, res) {
  const { token } = req.body || {};
  const invalidLink = "This unsubscribe link is invalid, expired, or already used. Request a new link if needed.";
  if (!isNewsletterToken(token)) return ApiResponse.error(res, invalidLink, 410);

  try {
    const now = new Date();
    const result = await Newsletter.updateOne({
      status: { $ne: "unsubscribed" },
      unsubscribeTokenHash: tokenHash(token),
      unsubscribeExpiresAt: { $gt: now },
    }, {
      $set: { status: "unsubscribed", unsubscribedAt: now },
      $unset: {
        unsubscribeTokenHash: "",
        unsubscribeExpiresAt: "",
        confirmationTokenHash: "",
        confirmationExpiresAt: "",
      },
    });
    if (!result.modifiedCount) return ApiResponse.error(res, invalidLink, 410);
    return ApiResponse.success(res, "You have been unsubscribed from the Evermore Journal.", { status: "unsubscribed" });
  } catch {
    console.error("Could not confirm newsletter unsubscribe.");
    return ApiResponse.error(res, "Could not complete your unsubscribe request. Please try again.", 500);
  }
}

// GET /api/inquiries (admin only)
export async function getInquiries(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const filter = {};
    if (req.query.status && ["new", "read", "resolved", "archived"].includes(req.query.status)) {
      filter.status = req.query.status;
    }

    const total = await Inquiry.countDocuments(filter);
    const inquiries = await Inquiry.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);

    return ApiResponse.success(res, "Inquiries retrieved", {
      inquiries,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (err) {
    console.error("Get inquiries error:", err.message);
    return ApiResponse.error(res, "Could not retrieve inquiries", 500);
  }
}

// PUT /api/inquiries/:id/status (admin only)
export async function updateInquiryStatus(req, res) {
  try {
    const { status, notes } = req.body || {};

    if (!status || !["new", "read", "resolved", "archived"].includes(status)) {
      return ApiResponse.error(res, "Valid status ('new', 'read', 'resolved', 'archived') is required", 400);
    }

    const updateData = { status };
    if (notes !== undefined) {
      updateData.notes = String(notes).trim().slice(0, 1000);
    }

    const inquiry = await Inquiry.findByIdAndUpdate(req.params.id, updateData, {
      returnDocument: "after",
      runValidators: true,
    });

    if (!inquiry) {
      return ApiResponse.error(res, "Inquiry not found", 404);
    }

    return ApiResponse.success(res, "Inquiry updated successfully", inquiry);
  } catch (err) {
    console.error("Update inquiry error:", err.message);
    return ApiResponse.error(res, "Could not update inquiry", 500);
  }
}
