import { useState, useRef, useEffect } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { Search, Heart, ShoppingBag, User, Menu, X, ArrowRight } from "lucide-react";
import { useCart } from "../context/CartContext";
import { useAuth } from "../context/AuthContext";
import { useWishlist } from "../context/WishlistContext";
import WishlistDrawer from "./WishlistDrawer";
import logo from "../assets/Evermore Logo.jpeg";

const links = [
  { to: "/", label: "Home" },
  { to: "/shop", label: "Shop" },
  { to: "/contact", label: "Contact" },
  { to: "/about", label: "About" },
];

export default function Navbar() {
  const navigate = useNavigate();
  const { count } = useCart();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const visibleLinks = isAdmin ? [...links, { to: "/admin", label: "Store Management" }] : links;
  const { wishlistCount } = useWishlist();

  const [menuOpen, setMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isWishlistOpen, setIsWishlistOpen] = useState(false);
  const searchInputRef = useRef(null);

  // Auto-focus search input when opened
  useEffect(() => {
    if (isSearchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isSearchOpen]);

  // Handle escape key to dismiss search or wishlist
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setIsSearchOpen(false);
        setIsWishlistOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const query = searchQuery.trim();
    if (query) {
      navigate(`/shop?q=${encodeURIComponent(query)}`);
    } else {
      navigate("/shop");
    }
    setIsSearchOpen(false);
  };

  return (
    <>
      <header className="sticky top-0 z-40 bg-paper/90 backdrop-blur border-b border-line">
        <div className="w-full max-w-[1440px] mx-auto flex items-center justify-between px-4 sm:px-6 lg:px-8 xl:px-10 py-3 sm:py-3.5">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <button
              onClick={() => setMenuOpen(!menuOpen)}
              className="md:hidden w-10 h-10 rounded-full flex items-center justify-center border border-line bg-card text-ink hover:border-gold/50 transition-colors"
              aria-label="Toggle Navigation Menu"
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            <Link to="/" className="flex items-center gap-2 font-display font-semibold text-base sm:text-lg lg:text-xl tracking-tight">
              <img src={logo} alt="The Evermore Logo" className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-cover shrink-0" />
              <span className="truncate">THE EVERMORE</span>
            </Link>
          </div>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1 bg-card border border-line rounded-full px-1.5 py-1.5">
            {visibleLinks.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.to === "/" || l.to === "/admin"}
                className={({ isActive }) =>
                  `px-4 py-1.5 rounded-full text-sm font-medium transition-colors ${
                    isActive ? "bg-moss text-paper" : "text-ink-soft hover:text-moss"
                  }`
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>

          {/* Header Action Buttons */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            {/* Search Button */}
            <button
              onClick={() => setIsSearchOpen((prev) => !prev)}
              className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center hover:bg-card border transition-colors ${
                isSearchOpen ? "bg-card border-line text-moss" : "border-transparent hover:border-line text-ink"
              }`}
              title="Search collection"
              aria-label="Search garments"
            >
              <Search size={17} strokeWidth={1.75} />
            </button>

            {/* Account / Sign-in */}
            <Link
              to={isAdmin ? "/admin/profile" : user ? "/account" : "/sign-in"}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center hover:bg-card border border-transparent hover:border-line transition-colors text-ink"
              title={user ? user.name : "Sign in"}
              aria-label={isAdmin ? "Admin profile" : user ? "User account" : "Sign in"}
            >
              <User size={17} strokeWidth={1.75} />
            </Link>

            {/* Wishlist / Favorites Button */}
            <button
              onClick={() => setIsWishlistOpen(true)}
              className="relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center hover:bg-card border border-transparent hover:border-line transition-colors text-ink"
              title="Saved Favorites"
              aria-label="View Wishlist"
            >
              <Heart
                size={17}
                strokeWidth={1.75}
                className={wishlistCount > 0 ? "fill-wine text-wine" : ""}
              />
              {wishlistCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-wine text-paper text-[10px] font-mono-label flex items-center justify-center">
                  {wishlistCount}
                </span>
              )}
            </button>

            {/* Shopping Bag Button */}
            <Link
              to="/cart"
              className="relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center hover:bg-card border border-transparent hover:border-line transition-colors text-ink"
              title="Shopping Cart"
              aria-label="View Cart"
            >
              <ShoppingBag size={17} strokeWidth={1.75} />
              {count > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-wine text-paper text-[10px] font-mono-label flex items-center justify-center">
                  {count}
                </span>
              )}
            </Link>
          </div>
        </div>

        {/* Expandable Search Input Bar */}
        {isSearchOpen && (
          <div className="border-t border-line bg-card/95 backdrop-blur px-4 py-3 animate-in slide-in-from-top duration-200 shadow-sm">
            <form
              onSubmit={handleSearchSubmit}
              className="w-full max-w-4xl mx-auto flex items-center gap-2"
            >
              <div className="relative flex-1">
                <Search
                  size={15}
                  className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search garments, jackets, essentials, tees..."
                  className="w-full pl-10 pr-12 py-2 rounded-full border border-line bg-paper text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-gold/40"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-muted hover:text-ink font-mono-label"
                  >
                    Clear
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-full bg-moss text-paper text-sm font-medium hover:opacity-90 transition-opacity shrink-0 flex items-center gap-1.5"
              >
                Search
                <ArrowRight size={14} />
              </button>
              <button
                type="button"
                onClick={() => setIsSearchOpen(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center border border-line bg-paper hover:bg-card text-muted hover:text-ink transition-colors shrink-0"
                aria-label="Close search"
              >
                <X size={15} />
              </button>
            </form>
          </div>
        )}

        {/* Mobile Drawer Menu */}
        {menuOpen && (
          <nav className="md:hidden border-t border-line bg-paper px-6 py-4 space-y-2 animate-in slide-in-from-top duration-200">
            {visibleLinks.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                end={l.to === "/" || l.to === "/admin"}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) =>
                  `block px-4 py-2.5 rounded-xl text-base font-medium transition-colors ${
                    isActive ? "bg-moss text-paper" : "text-ink bg-card border border-line"
                  }`
                }
              >
                {l.label}
              </NavLink>
            ))}
          </nav>
        )}
      </header>

      {/* Wishlist Slide-Over Drawer */}
      <WishlistDrawer
        isOpen={isWishlistOpen}
        onClose={() => setIsWishlistOpen(false)}
      />
    </>
  );
}
