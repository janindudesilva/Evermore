import { Link, useNavigate } from "react-router-dom";
import { Minus, Plus, X, ArrowRight, ShoppingBag, ShieldCheck, Truck } from "lucide-react";
import { useCart } from "../context/CartContext";
import GarmentIcon from "../components/GarmentIcon";

export default function Cart() {
  const { items, updateQty, removeItem, subtotal } = useCart();
  const navigate = useNavigate();

  if (items.length === 0) {
    return (
      <div className="w-full max-w-[1440px] mx-auto px-6 py-24 text-center">
        <span className="w-16 h-16 rounded-full bg-card border border-line flex items-center justify-center mx-auto mb-5 text-muted">
          <ShoppingBag size={24} strokeWidth={1.5} />
        </span>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold mb-2">Your cart is empty</h1>
        <p className="text-muted text-sm sm:text-base mb-6 max-w-sm mx-auto">
          Nothing here yet — explore our collection to find your everyday essentials.
        </p>
        <Link
          to="/shop"
          className="inline-flex items-center gap-2 bg-moss text-paper px-6 py-3.5 rounded-full text-sm font-medium hover:bg-moss/90 transition-colors shadow-xs"
        >
          Browse the Collection <ArrowRight size={15} />
        </Link>
      </div>
    );
  }

  const shipping = subtotal >= 150 ? 0 : 15;
  const total = subtotal + shipping;

  return (
    <div className="w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 pt-6 sm:pt-10 pb-16 sm:pb-24">
      <div className="flex items-baseline justify-between mb-6 sm:mb-8 pb-4 border-b border-line">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold">Shopping Bag</h1>
        <span className="text-sm text-muted font-mono-label">
          {items.length} {items.length === 1 ? "garment" : "garments"}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        {/* Cart Items List */}
        <div className="lg:col-span-8 space-y-4">
          {items.map((item) => (
            <div
              key={item.key}
              className="flex flex-col sm:flex-row items-start sm:items-center gap-4 bg-card border border-line rounded-2xl p-4 sm:p-5 transition-all hover:border-gold/30"
            >
              <div className="flex items-center gap-4 w-full sm:w-auto">
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl bg-paper border border-line flex items-center justify-center shrink-0">
                  <GarmentIcon type={item.type} color={item.color} className="w-3/4 h-3/4" />
                </div>
                <div className="flex-1 min-w-0">
                  <Link
                    to={`/product/${item.id || item._id}`}
                    className="font-medium text-sm sm:text-base text-ink hover:text-moss transition-colors truncate block"
                  >
                    {item.name}
                  </Link>
                  <p className="text-xs text-muted font-mono-label mt-0.5">Size: {item.size}</p>
                  <p className="text-sm font-mono-label font-medium sm:hidden mt-1">${item.price}</p>
                </div>
                <button
                  onClick={() => removeItem(item.key)}
                  className="sm:hidden text-muted hover:text-wine transition-colors p-1 rounded-full"
                  aria-label="Remove item"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="flex items-center justify-between w-full sm:w-auto sm:ml-auto gap-4 sm:gap-6 pt-3 sm:pt-0 border-t sm:border-t-0 border-line/60">
                <div className="flex items-center gap-2 bg-paper border border-line rounded-full px-2.5 py-1">
                  <button
                    onClick={() => updateQty(item.key, item.qty - 1)}
                    className="p-1 hover:text-wine transition-colors"
                    aria-label="Decrease quantity"
                  >
                    <Minus size={13} />
                  </button>
                  <span className="font-mono-label text-sm w-5 text-center font-medium">{item.qty}</span>
                  <button
                    onClick={() => updateQty(item.key, item.qty + 1)}
                    className="p-1 hover:text-moss transition-colors"
                    aria-label="Increase quantity"
                  >
                    <Plus size={13} />
                  </button>
                </div>
                <p className="font-mono-label text-sm sm:text-base font-semibold w-20 text-right">
                  ${item.price * item.qty}
                </p>
                <button
                  onClick={() => removeItem(item.key)}
                  className="hidden sm:block text-muted hover:text-wine transition-colors p-1 rounded-full hover:bg-wine-soft/40"
                  aria-label="Remove item"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
          ))}

          <div className="pt-3">
            <Link
              to="/shop"
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-moss hover:underline"
            >
              ← Continue browsing garments
            </Link>
          </div>
        </div>

        {/* Sticky Order Summary on Laptop/Desktop */}
        <div className="lg:col-span-4 lg:sticky lg:top-24 space-y-4">
          <div className="bg-card border border-line rounded-3xl p-5 sm:p-6 shadow-xs">
            <h2 className="font-display text-lg font-semibold mb-4 text-ink">Order Summary</h2>

            <div className="space-y-3 text-sm pb-5 border-b border-line">
              <div className="flex justify-between text-muted">
                <span>Subtotal</span>
                <span className="font-mono-label font-medium text-ink">${subtotal}</span>
              </div>
              <div className="flex justify-between text-muted">
                <span>Standard Delivery</span>
                <span className="font-mono-label font-medium text-ink">
                  {shipping === 0 ? "FREE" : `$${shipping}`}
                </span>
              </div>
              {shipping > 0 && (
                <p className="text-[11px] text-muted italic">
                  Add ${150 - subtotal} more to qualify for Free Shipping.
                </p>
              )}
            </div>

            <div className="flex justify-between items-baseline pt-4 mb-6">
              <span className="font-medium text-base text-ink">Estimated Total</span>
              <span className="font-mono-label text-2xl font-semibold text-ink">${total}</span>
            </div>

            <button
              onClick={() => navigate("/checkout")}
              className="w-full flex items-center justify-center gap-2 bg-moss text-paper py-3.5 px-6 rounded-full text-sm font-medium hover:bg-moss/90 transition-all shadow-sm hover:shadow"
            >
              Proceed to Checkout <ArrowRight size={15} />
            </button>

            <div className="mt-5 pt-4 border-t border-line/60 space-y-2 text-xs text-muted">
              <div className="flex items-center gap-2">
                <Truck size={14} className="text-gold shrink-0" />
                <span>Tracked worldwide delivery (3-5 business days)</span>
              </div>
              <div className="flex items-center gap-2">
                <ShieldCheck size={14} className="text-gold shrink-0" />
                <span>Cash on Delivery & Secure verification</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
