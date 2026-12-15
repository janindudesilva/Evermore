import Order from "../models/Order.js";

const ORDER_NUMBER = /(?<![\w-])EV-\d{9}(?![\w-])/gi;
const TRACKING = /\b(?:track(?:ing)?|status|check|progress|shipped|dispatched|delivered|arriv(?:e|ed|ing)|where)\b/i;
const PERSONAL_ORDER = /\bmy (?:evermore )?(?:(?:latest|last|recent) )?(?:order|parcel|package)\b/i;
const OTHER_ORDER_HELP = /\b(?:cancel|cancellation|refund|return|exchange|reschedule|change|address|password|payment|invoice|email|phone|damaged|wrong|missing)\b|\bupdate (?:my|the|an?)\b/i;
const GENERAL_INSTRUCTIONS = /^(?:hi[,!]?\s+)?(?:how|where) (?:do|can|should) i (?:track|check|see|view)\b/i;

const STATUS = new Map([
  ["pending", "Pending"], ["confirmed", "Confirmed"], ["processing", "Processing"],
  ["packed", "Packed"], ["shipped", "Shipped"], ["delivered", "Delivered"], ["cancelled", "Cancelled"],
]);

export function readTrackingRequest(message) {
  if (OTHER_ORDER_HELP.test(message)) return null;
  const references = [...new Set((message.match(ORDER_NUMBER) || []).map((number) => number.toUpperCase()))];
  if (!references.length && GENERAL_INSTRUCTIONS.test(message)) return null;
  const bareReference = /^#?\s*EV-\d{9}[.!?]*$/i.test(message);
  if (!bareReference && (!TRACKING.test(message) || (!references.length && !PERSONAL_ORDER.test(message)))) return null;
  return { reference: references.length === 1 ? references[0] : null };
}

export async function getChatOrderStatus(ownerId, reference) {
  const response = (action, reply, extras = {}) => ({
    route: "ACCOUNT_ORDER", intent: "order_tracking", action, reply, products: [],
    verified: false, requiresAuth: false, guidancePath: "/account", ...extras,
  });
  if (!ownerId) {
    return response("AUTH_REQUIRED", "Sign in to your Evermore account to check your order status.", {
      requiresAuth: true, guidancePath: "/sign-in",
    });
  }
  if (!reference) {
    return response("ORDER_REFERENCE_REQUIRED", "Please enter one Evermore order number beginning with EV-. You can find it in Order History on your Account page.");
  }

  const unavailable = () => response("ORDER_STATUS_UNAVAILABLE", "I couldn’t check the order status right now. Please try again or open Order History in your account.");
  try {
    const order = await Order.findOne({ user: ownerId, orderNumber: reference })
      .select("status -_id").maxTimeMS(3_000).lean();
    if (!order) return response("ORDER_NOT_FOUND", "I couldn’t find that order in your account. Check the order number in Order History and try again.");
    const status = STATUS.get(order.status);
    if (!status) return unavailable();
    return response("ORDER_STATUS_FOUND", `The latest recorded status of your Evermore order #${reference} is ${status}.`, { verified: true });
  } catch {
    return unavailable();
  }
}
