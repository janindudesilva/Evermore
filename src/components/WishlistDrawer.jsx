import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { X, Trash2, ShoppingBag, Heart, ArrowRight } from "lucide-react";
import { useWishlist } from "../context/WishlistContext";
import { useCart } from "../context/CartContext";
import { getProductsApi } from "../utils/api";
import GarmentIcon from "./GarmentIcon";

export default function WishlistDrawer({ isOpen, onClose }) {
  const { wishlist, removeFromWishlist, clearWishlist } = useWishlist();
  const { addToCart } = useCart();
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [addedItem, setAddedItem] = useState(null);

  // Fetch product details for items in the wishlist
  useEffect(() => {
    if (!isOpen || wishlist.length === 0) {
      setProducts([]);
      return;
    }

    let isMounted = true;
    async function loadWishlistItems() {
      try {
        setLoading(true);
        const allProducts = await getProductsApi();
        if (isMounted) {
          const filtered = allProducts.filter((p) => {
            const id = String(p._id || p.id);
            return wishlist.includes(id);
          });
          setProducts(filtered);
        }
      } catch (err) {
        console.error("Failed to load wishlist items:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    loadWishlistItems();
    return () => {
      isMounted = false;
    };
  }, [isOpen, wishlist]);

  // Handle adding product directly to cart
  const handleAddToCart = (product) => {
    const size = product.sizes && product.sizes.length > 0 ? product.sizes[0] : "One Size";
    addToCart(product, size, 1);
    setAddedItem(product._id || product.id);
    setTimeout(() => setAddedItem(null), 2000);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden">
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-ink/40 backdrop-blur-xs transition-opacity animate-in fade-in duration-200"
      />

      <div className="absolute inset-y-0 right-0 max-w-full flex pl-4 sm:pl-10">
        <div className="w-screen max-w-full sm:max-w-md bg-paper border-l border-line flex flex-col shadow-2xl animate-in slide-in-from-right duration-300">
          {/* Header */}
          <div className="px-5 py-4 border-b border-line flex items-center justify-between bg-card/60">
            <div className="flex items-center gap-2">
              <Heart size={18} className="fill-wine text-wine" />
              <h2 className="font-display text-lg font-semibold tracking-tight text-ink">
                Saved Favorites ({wishlist.length})
              </h2>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center border border-line bg-paper hover:bg-card text-ink transition-colors"
              aria-label="Close wishlist"
            >
              <X size={16} />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 divide-y divide-line/60">
            {wishlist.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-16 px-4">
                <div className="w-16 h-16 rounded-full bg-card border border-line flex items-center justify-center mb-4 text-muted">
                  <Heart size={28} strokeWidth={1.5} />
                </div>
                <h3 className="font-display text-xl font-medium text-ink mb-1">Your wishlist is empty</h3>
                <p className="text-sm text-muted max-w-xs mb-6">
                  Click the heart icon on any garment while browsing to save your favorite pieces for later.
                </p>
                <Link
                  to="/shop"
                  onClick={onClose}
                  className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-moss text-paper text-sm font-medium hover:opacity-90 transition-opacity"
                >
                  Explore Collection
                  <ArrowRight size={15} />
                </Link>
              </div>
            ) : loading ? (
              <div className="space-y-4 py-2">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="flex gap-3 py-3 animate-pulse">
                    <div className="w-16 h-20 bg-card rounded-xl shrink-0" />
                    <div className="flex-1 space-y-2 py-1">
                      <div className="h-4 bg-card rounded w-3/4" />
                      <div className="h-3 bg-card rounded w-1/3" />
                      <div className="h-4 bg-card rounded w-1/4" />
                    </div>
                  </div>
                ))}
              </div>
            ) : products.length === 0 ? (
              <div className="text-center py-12 text-sm text-muted">
                <p>Saved items could not be loaded or are no longer available.</p>
                <button
                  onClick={clearWishlist}
                  className="mt-3 text-xs text-wine underline hover:opacity-80"
                >
                  Clear stale wishlist items
                </button>
              </div>
            ) : (
              products.map((prod) => {
                const prodId = prod._id || prod.id;
                const isJustAdded = addedItem === prodId;

                return (
                  <div key={prodId} className="flex items-center gap-3.5 py-4 group">
                    {/* Thumbnail */}
                    <Link
                      to={`/product/${prodId}`}
                      onClick={onClose}
                      className="w-16 h-20 rounded-xl bg-card border border-line flex items-center justify-center shrink-0 overflow-hidden hover:border-gold transition-colors"
                    >
                      <GarmentIcon type={prod.type || "jacket"} size={32} />
                    </Link>

                    {/* Details */}
                    <div className="flex-1 min-w-0">
                      <Link
                        to={`/product/${prodId}`}
                        onClick={onClose}
                        className="font-display font-medium text-sm text-ink hover:text-moss truncate block transition-colors"
                      >
                        {prod.name}
                      </Link>
                      <p className="text-xs text-muted mb-1.5">{prod.category || prod.line || "Apparel"}</p>
                      <p className="text-sm font-mono-label font-semibold text-ink">${prod.price}</p>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <button
                        onClick={() => removeFromWishlist(prodId)}
                        className="text-muted hover:text-wine p-1 rounded-full hover:bg-wine-soft/50 transition-colors"
                        title="Remove from wishlist"
                        aria-label="Remove item"
                      >
                        <Trash2 size={15} />
                      </button>
                      <button
                        onClick={() => handleAddToCart(prod)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                          isJustAdded
                            ? "bg-moss text-paper border-moss"
                            : "bg-paper text-ink border-line hover:border-gold hover:bg-card"
                        }`}
                      >
                        <ShoppingBag size={13} />
                        {isJustAdded ? "Added!" : "Add to Cart"}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer */}
          {wishlist.length > 0 && (
            <div className="px-5 py-3.5 border-t border-line bg-card/60 flex items-center justify-between">
              <button
                onClick={clearWishlist}
                className="text-xs text-muted hover:text-wine transition-colors"
              >
                Clear all favorites
              </button>
              <Link
                to="/shop"
                onClick={onClose}
                className="text-xs font-medium text-moss hover:underline flex items-center gap-1"
              >
                Continue shopping
                <ArrowRight size={13} />
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
