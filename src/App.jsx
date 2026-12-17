import { useLayoutEffect, useRef, useState } from "react";
import { Routes, Route, useLocation, useNavigationType } from "react-router-dom";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import Home from "./pages/Home";
import Shop from "./pages/Shop";
import ProductDetail from "./pages/ProductDetail";
import Cart from "./pages/Cart";
import Checkout from "./pages/Checkout";
import SignIn from "./pages/SignIn";
import Register from "./pages/Register";
import Contact from "./pages/Contact";
import ConfirmNewsletter from "./pages/ConfirmNewsletter";
import About from "./pages/About";
import Account from "./pages/Account";
import AdminDashboard from "./pages/AdminDashboard";
import AdminProfile from "./pages/AdminProfile";
import ChatWidget from "./components/ChatWidget";
import { CartProvider } from "./context/CartContext";
import { AuthProvider } from "./context/AuthContext";
import { WishlistProvider } from "./context/WishlistContext";

export default function App() {
  const [chatOpener, setChatOpener] = useState(null);
  const location = useLocation();
  const navigationType = useNavigationType();
  const previousLocation = useRef(null);
  const scrollPositions = useRef(new Map());

  useLayoutEffect(() => {
    if (!("scrollRestoration" in window.history)) return;
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => { window.history.scrollRestoration = previous; };
  }, []);

  useLayoutEffect(() => {
    const previous = previousLocation.current;
    previousLocation.current = location;
    const positions = scrollPositions.current;
    if (navigationType === "REPLACE" && previous && previous.key !== location.key) positions.delete(previous.key);

    let observer;
    const rememberPosition = () => {
      if (!observer) positions.set(location.key, window.scrollY);
    };
    const stopRestoring = () => {
      observer?.disconnect();
      observer = undefined;
      rememberPosition();
    };

    const savedTop = navigationType === "POP" ? positions.get(location.key) : undefined;
    const anchor = location.hash && document.getElementById(location.hash.slice(1));
    if (savedTop !== undefined) {
      const restore = () => {
        window.scrollTo({ top: savedTop, behavior: "instant" });
        if (Math.abs(window.scrollY - savedTop) <= 1) stopRestoring();
      };
      // A route's loading state can be shorter than the page the shopper left.
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(restore);
        observer.observe(document.body);
      }
      restore();
    } else if (anchor) {
      anchor.scrollIntoView({ block: "start", behavior: "instant" });
      anchor.focus({ preventScroll: true });
    } else if (previous && (previous.pathname !== location.pathname || (previous.hash && location.state?.fromFooter))) {
      window.scrollTo({ top: 0, behavior: "instant" });
      if (location.state?.fromFooter) document.querySelector("main")?.focus({ preventScroll: true });
    }

    rememberPosition();
    window.addEventListener("scroll", rememberPosition, { passive: true });
    const interactions = ["wheel", "touchstart", "pointerdown", "keydown"];
    if (observer) {
      for (const event of interactions) window.addEventListener(event, stopRestoring, { passive: true });
    }
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", rememberPosition);
      for (const event of interactions) window.removeEventListener(event, stopRestoring);
    };
  }, [location, navigationType]);

  return (
    <AuthProvider>
      <WishlistProvider>
        <CartProvider>
          <div className="min-h-screen flex flex-col bg-paper text-ink">
            <Navbar />
          <main className="flex-1" tabIndex={-1}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/shop" element={<Shop />} />
              <Route path="/product/:id" element={<ProductDetail />} />
              <Route path="/cart" element={<Cart />} />
              <Route path="/checkout" element={<Checkout />} />
              <Route path="/sign-in" element={<SignIn />} />
              <Route path="/register" element={<Register />} />
              <Route path="/contact" element={<Contact />} />
              <Route path="/newsletter/confirm" element={<ConfirmNewsletter />} />
              <Route path="/newsletter/unsubscribe" element={<ConfirmNewsletter unsubscribe />} />
              <Route path="/about" element={<About />} />
              <Route path="/account" element={<Account />} />
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="/admin/profile" element={<AdminProfile />} />
            </Routes>
          </main>
          <Footer onOpenChat={setChatOpener} chatOpen={Boolean(chatOpener)} />
          <ChatWidget opener={chatOpener} onOpen={setChatOpener} onClose={() => setChatOpener(null)} />
        </div>
      </CartProvider>
    </WishlistProvider>
  </AuthProvider>
);
}
