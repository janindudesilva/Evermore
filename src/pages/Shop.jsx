import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, AlertCircle, Package, X } from "lucide-react";
import ProductCard from "../components/ProductCard";
import CategoryPills from "../components/CategoryPills";
import { categories } from "../data/shopCategories";
import { getProductsApi } from "../utils/api";

export default function Shop() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlQuery = searchParams.get("q") || "";
  const urlCategory = searchParams.get("category");
  const active = categories.includes(urlCategory) ? urlCategory : "All";

  const [search, setSearch] = useState(urlQuery);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const requestIdRef = useRef(0);

  // Sync state if URL query changes externally (e.g. from Navbar search)
  useEffect(() => {
    setSearch(urlQuery);
  }, [urlQuery]);

  // Debounce search input and update URL
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === urlQuery) return;
    const handler = setTimeout(() => {
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        if (trimmed) next.set("q", trimmed);
        else next.delete("q");
        return next;
      }, { replace: true });
    }, 300);

    return () => clearTimeout(handler);
  }, [search, urlQuery, setSearchParams]);

  const changeCategory = (category) => {
    if (category === active) return;
    const next = new URLSearchParams(searchParams);
    if (category === "All") next.delete("category");
    else next.set("category", category);
    setSearchParams(next);
  };

  // Fetch products with stale-response protection
  useEffect(() => {
    const currentRequestId = ++requestIdRef.current;

    async function loadProducts() {
      try {
        setLoading(true);
        setError(null);
        const data = await getProductsApi(active, urlQuery);

        // Ignore stale response if another request has been initiated
        if (currentRequestId === requestIdRef.current) {
          setProducts(data);
        }
      } catch (err) {
        if (currentRequestId === requestIdRef.current) {
          console.error("Shop fetch error:", err);
          setError(err.message || "Unable to load product collection.");
        }
      } finally {
        if (currentRequestId === requestIdRef.current) {
          setLoading(false);
        }
      }
    }

    loadProducts();
  }, [active, urlQuery]);

  const handleRetry = () => {
    requestIdRef.current++;
    setLoading(true);
    setError(null);
    getProductsApi(active, urlQuery)
      .then((data) => setProducts(data))
      .catch((err) => setError(err.message || "Unable to load product collection."))
      .finally(() => setLoading(false));
  };

  return (
    <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 pt-6 sm:pt-10 pb-16 sm:pb-24">
      <div className="mb-8">
        <p className="font-mono-label text-xs uppercase text-muted mb-2">Full Catalog</p>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <h1 className="font-display text-3xl sm:text-4xl font-semibold heading-rule">Shop All</h1>
          <div className="relative max-w-xs sm:max-w-sm w-full">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search garments..."
              className="w-full rounded-full border border-line bg-card pl-10 pr-9 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-gold/35"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink p-1 rounded-full transition-colors"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
        <CategoryPills categories={categories} active={active} onChange={changeCategory} />
      </div>

      {!loading && !error && (
        <p className="text-sm text-muted mb-6">
          Showing {products.length} {products.length === 1 ? "item" : "items"}
        </p>
      )}

      {error ? (
        <div className="bg-wine-soft text-wine border border-wine/20 rounded-2xl p-6 text-center my-6">
          <AlertCircle size={24} className="mx-auto mb-2" />
          <p className="font-medium text-sm mb-3">{error}</p>
          <button
            onClick={handleRetry}
            className="px-5 py-2 bg-paper text-ink border border-line rounded-full text-xs font-medium hover:border-gold transition-colors"
          >
            Retry
          </button>
        </div>
      ) : loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <div key={n} className="bg-card border border-line rounded-2xl p-4 animate-pulse">
              <div className="aspect-[4/5] bg-paper/60 rounded-xl mb-3" />
              <div className="h-3 bg-paper/60 rounded w-2/3 mb-2" />
              <div className="h-4 bg-paper/60 rounded w-1/2" />
            </div>
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="bg-card border border-line rounded-2xl p-12 text-center my-6">
          <Package size={36} className="mx-auto mb-3 text-muted" />
          <h3 className="font-display text-lg font-medium mb-1">No garments found</h3>
          <p className="text-sm text-muted max-w-sm mx-auto">
            We couldn't find any products matching your selected category or search term.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
          {products.map((p) => (
            <ProductCard key={p._id || p.id} product={p} />
          ))}
        </div>
      )}
    </div>
  );
}
