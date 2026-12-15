import { useEffect, useState } from "react";
import { Routes, Route, useLocation } from "react-router-dom";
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

  useEffect(() => {
    if (location.pathname === "/contact" && ["#sizing", "#shipping", "#returns"].includes(location.hash)) {
      const section = document.getElementById(location.hash.slice(1));
      section?.scrollIntoView({ block: "start" });
      section?.focus({ preventScroll: true });
    } else if (location.state?.fromFooter) {
      window.scrollTo(0, 0);
      document.querySelector("main")?.focus({ preventScroll: true });
    }
  }, [location]);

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
