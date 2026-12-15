import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useCart } from "../context/CartContext";
import { getProductByIdApi } from "../utils/api";

const control = "min-h-11 rounded-lg px-2 font-medium text-moss underline focus-visible:outline-2 focus-visible:outline-moss disabled:opacity-55";
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function availableSizes(product) {
  return [...new Set(product.sizes)].filter((size) => typeof size === "string" && size.trim() &&
    Object.hasOwn(product.stock || {}, size) && Number.isSafeInteger(product.stock[size]) && product.stock[size] > 0);
}

export default function ChatCartAction({ productId, closeChat }) {
  const { addConfirmedItem } = useCart();
  const [review, setReview] = useState(null);
  const [size, setSize] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [added, setAdded] = useState(false);
  const request = useRef(null);
  const sizeId = useId();
  const chooseSize = useRef(null);
  const start = useRef(null);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (review) chooseSize.current?.focus({ preventScroll: true });
  }, [review]);

  const check = async (confirm) => {
    if (request.current || (confirm && !size)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const product = await getProductByIdApi(productId, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        cache: "no-store",
        redirect: "error",
      });
      if (controller.signal.aborted) return;
      if ((product._id ?? product.id) !== productId || product.isActive === false ||
          typeof product.name !== "string" || !product.name.trim() ||
          !Number.isFinite(product.price) || product.price < 0 || !Array.isArray(product.sizes)) {
        setReview(null);
        setMessage("This item’s details couldn’t be verified. Please open the product page.");
        return;
      }
      const sizes = availableSizes(product);
      if (!sizes.length) {
        setReview(null);
        setMessage("This item has no sizes available to add right now.");
        return;
      }
      if (!confirm || product.price !== review.price || product.name !== review.name || product.color !== review.color || !sizes.includes(size)) {
        setReview({ name: product.name, color: product.color, price: product.price, sizes });
        setSize(sizes.includes(size) ? size : "");
        if (confirm) setMessage("Item details or availability changed. Review the item before confirming again.");
        return;
      }
      const result = addConfirmedItem(product, size);
      if (result === "added") {
        setReview(null);
        setSize("");
        setAdded(true);
        setMessage(`Added 1 ${product.name}, size ${size}, to your cart.`);
      } else {
        setMessage({
          limit: "Your cart already contains the available quantity in this size.",
          price_changed: "The price of this item changed since it was added. Open your cart to review it.",
          unavailable: "This size is unavailable to add right now.",
        }[result]);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setReview(null);
      setMessage(error?.status === 404 ? "This item is no longer available." : "Couldn’t check this item right now. Please try again.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  };

  const cancel = () => {
    request.current?.abort();
    request.current = null;
    setReview(null);
    setSize("");
    setBusy(false);
    setMessage("");
    requestAnimationFrame(() => start.current?.focus({ preventScroll: true }));
  };

  return (
    <div className="border-t border-line px-2.5 text-xs" aria-busy={busy}>
      {review ? (
        <div className="space-y-1 pt-2">
          <p className="font-semibold">1 × {review.name} · {money.format(review.price)}</p>
          {review.color && <p className="capitalize text-ink-soft">{review.color}</p>}
          <label className="block" htmlFor={sizeId}>Choose a size</label>
          <select id={sizeId} ref={chooseSize} value={size} disabled={busy} onChange={(event) => setSize(event.target.value)}
            className="min-h-11 w-full rounded-lg border border-line bg-paper px-2 focus-visible:outline-2 focus-visible:outline-moss">
            <option value="">Select a size</option>
            {review.sizes.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
          <div className="flex flex-wrap gap-x-1">
            <button type="button" className={control} disabled={busy || !size} onClick={() => check(true)}>Confirm add to cart</button>
            <button type="button" className={control} onClick={cancel}>Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" ref={start} className={control} disabled={busy} onClick={() => check(false)}>Add to cart</button>
      )}
      <p role="status" className={busy || message ? "pb-2 text-ink-soft" : "sr-only"}>{busy ? "Checking current availability…" : message}</p>
      {added && <Link to="/cart" onClick={closeChat} className={`${control} inline-flex items-center`}>View cart</Link>}
    </div>
  );
}
