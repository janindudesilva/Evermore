import { createContext, useContext, useState, useEffect, useCallback } from "react";

const WishlistContext = createContext();

const STORAGE_KEY = "evermore_wishlist";

export function WishlistProvider({ children }) {
  const [wishlist, setWishlist] = useState(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  const syncStorage = useCallback((newList) => {
    setWishlist(newList);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(newList));
      window.dispatchEvent(new Event("wishlist_updated"));
    } catch (e) {
      console.error("Failed to persist wishlist to storage:", e);
    }
  }, []);

  useEffect(() => {
    const handleStorageUpdate = () => {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          setWishlist(JSON.parse(saved));
        }
      } catch (e) {
        // Ignore JSON errors
      }
    };

    window.addEventListener("storage", handleStorageUpdate);
    window.addEventListener("wishlist_updated", handleStorageUpdate);
    return () => {
      window.removeEventListener("storage", handleStorageUpdate);
      window.removeEventListener("wishlist_updated", handleStorageUpdate);
    };
  }, []);

  const isWishlisted = useCallback(
    (id) => {
      if (!id) return false;
      const strId = String(id);
      return wishlist.some((item) => String(item) === strId);
    },
    [wishlist]
  );

  const toggleWishlist = useCallback(
    (id) => {
      if (!id) return;
      const strId = String(id);
      const exists = wishlist.some((item) => String(item) === strId);
      const updated = exists
        ? wishlist.filter((item) => String(item) !== strId)
        : [...wishlist, strId];
      syncStorage(updated);
    },
    [wishlist, syncStorage]
  );

  const removeFromWishlist = useCallback(
    (id) => {
      if (!id) return;
      const strId = String(id);
      const updated = wishlist.filter((item) => String(item) !== strId);
      syncStorage(updated);
    },
    [wishlist, syncStorage]
  );

  const clearWishlist = useCallback(() => {
    syncStorage([]);
  }, [syncStorage]);

  return (
    <WishlistContext.Provider
      value={{
        wishlist,
        wishlistCount: wishlist.length,
        isWishlisted,
        toggleWishlist,
        removeFromWishlist,
        clearWishlist,
      }}
    >
      {children}
    </WishlistContext.Provider>
  );
}

export function useWishlist() {
  const context = useContext(WishlistContext);
  if (!context) {
    throw new Error("useWishlist must be used within a WishlistProvider");
  }
  return context;
}
