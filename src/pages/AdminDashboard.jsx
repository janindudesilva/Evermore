import { useState, useEffect, useCallback, useRef } from "react";
import { Link, Navigate } from "react-router-dom";
import {
  Plus,
  Package,
  ShoppingBag,
  LayoutGrid,
  Trash2,
  Edit2,
  AlertCircle,
  X,
  RefreshCw,
  MessageSquare,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import GarmentIcon from "../components/GarmentIcon";
import GarmentColoursField from "../components/GarmentColoursField";
import AdminSignOutButton from "../components/AdminSignOutButton";
import DeactivateProductDialog from "../components/DeactivateProductDialog";
import ProductImagePicker from "../components/ProductImagePicker";
import { getProductsApi, fetchJson } from "../utils/api";
import { getProductImages, saveProductWithUploads } from "../utils/productImages";
import { getProductColours, getProductPricing, getProductSwatch } from "../utils/productDetails";

const ALL_SIZES = ["XS", "S", "M", "L", "XL", "XXL"];

export default function AdminDashboard() {
  const { user, loading: authLoading, authFetch } = useAuth();
  const [tab, setTab] = useState("products"); // "products" | "orders" | "inquiries"

  // Products state & pagination (Task C)
  const [items, setItems] = useState([]);
  const [productsPage, setProductsPage] = useState(1);
  const productsLimit = 10;
  const [productsPagination, setProductsPagination] = useState({ page: 1, limit: 10, total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [deactivation, setDeactivation] = useState(null);
  const productListHeading = useRef(null);

  // Orders state & pagination (Task C)
  const [orders, setOrders] = useState([]);
  const [ordersPage, setOrdersPage] = useState(1);
  const ordersLimit = 10;
  const [ordersPagination, setOrdersPagination] = useState({ page: 1, limit: 10, total: 0, pages: 1 });
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState(null);

  // Inquiries state & pagination (Part A & C)
  const [inquiries, setInquiries] = useState([]);
  const [inquiriesPage, setInquiriesPage] = useState(1);
  const inquiriesLimit = 10;
  const [inquiriesPagination, setInquiriesPagination] = useState({ page: 1, limit: 10, total: 0, pages: 1 });
  const [inquiriesLoading, setInquiriesLoading] = useState(false);
  const [inquiriesError, setInquiriesError] = useState(null);

  // Form states
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({
    name: "",
    price: "",
    salePrice: "",
    category: "Essentials",
    type: "tee",
    colours: [],
    description: "",
    images: [],
    sizes: [],
    stock: {},
  });
  const [saving, setSaving] = useState(false);
  const [selectedImages, setSelectedImages] = useState([]);
  const [removedImages, setRemovedImages] = useState([]);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [saveError, setSaveError] = useState(null);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);

  const fetchItems = useCallback(async (page = productsPage) => {
    try {
      setLoading(true);
      setError(null);
      const data = await getProductsApi("All", "", page, productsLimit);
      setItems(data);
      if (data.pagination) {
        setProductsPagination(data.pagination);
        setProductsPage(data.pagination.page);
      }
    } catch (err) {
      console.error("Admin fetch items error:", err);
      setError(err.message || "Could not load products from server.");
    } finally {
      setLoading(false);
    }
  }, [productsPage, productsLimit]);

  const fetchOrders = useCallback(async (page = ordersPage) => {
    try {
      setOrdersLoading(true);
      setOrdersError(null);
      const res = await authFetch(`/api/orders?page=${page}&limit=${ordersLimit}`);
      const data = await res.json();
      if (res.ok && data.success) {
        const orderList = Array.isArray(data.data?.orders)
          ? data.data.orders
          : Array.isArray(data.data)
          ? data.data
          : [];

        setOrders(
          orderList.map((o) => ({
            rawId: o._id,
            id: o.orderNumber ? `#${o.orderNumber}` : `#${o._id}`,
            customer: o.customer?.name || o.user?.name || o.guestInfo?.name || "Customer",
            email: o.customer?.email || o.guestInfo?.email || "",
            total: o.total,
            status: o.status || "pending",
            paymentMethod: o.paymentMethod || "cod",
            paymentStatus: o.paymentStatus || "pending",
            createdAt: o.createdAt,
          }))
        );
        if (data.data?.pagination) {
          setOrdersPagination(data.data.pagination);
          setOrdersPage(data.data.pagination.page);
        }
      } else {
        throw new Error(data.message || "Failed to load orders");
      }
    } catch (err) {
      console.error("Admin fetch orders error:", err);
      setOrdersError(err.message || "Could not fetch orders from server.");
    } finally {
      setOrdersLoading(false);
    }
  }, [authFetch, ordersPage, ordersLimit]);

  const fetchInquiries = useCallback(async (page = inquiriesPage) => {
    try {
      setInquiriesLoading(true);
      setInquiriesError(null);
      const res = await authFetch(`/api/inquiries?page=${page}&limit=${inquiriesLimit}`);
      const data = await res.json();
      if (res.ok && data.success) {
        setInquiries(data.data?.inquiries || []);
        if (data.data?.pagination) {
          setInquiriesPagination(data.data.pagination);
          setInquiriesPage(data.data.pagination.page);
        }
      } else {
        throw new Error(data.message || "Failed to load inquiries");
      }
    } catch (err) {
      console.error("Admin fetch inquiries error:", err);
      setInquiriesError(err.message || "Could not fetch customer inquiries.");
    } finally {
      setInquiriesLoading(false);
    }
  }, [authFetch, inquiriesPage, inquiriesLimit]);

  useEffect(() => {
    if (user && user.role === "admin") {
      fetchItems(1);
      fetchOrders(1);
      fetchInquiries(1);
    }
  }, [user]);

  const resetForm = () => {
    setEditingId(null);
    setSelectedImages([]);
    setRemovedImages([]);
    setSaveError(null);
    setForm({
      name: "",
      price: "",
      salePrice: "",
      category: "Essentials",
      type: "tee",
      colours: [],
      description: "",
      images: [],
      sizes: [],
      stock: {},
    });
  };

  const startEdit = (product) => {
    const prodId = product._id || product.id;
    const { regularPrice, salePrice } = getProductPricing(product);
    setEditingId(prodId);
    setSelectedImages([]);
    setRemovedImages([]);
    setSaveError(null);

    const productSizes = Array.isArray(product.sizes) ? product.sizes : [];
    const rawStock = product.stock instanceof Map
      ? Object.fromEntries(product.stock)
      : (product.stock || {});

    const stockMap = {};
    for (const s of productSizes) {
      stockMap[s] = rawStock[s] !== undefined ? rawStock[s] : 0;
    }

    setForm({
      name: product.name || "",
      price: regularPrice == null ? "" : String(regularPrice),
      salePrice: salePrice == null ? "" : String(salePrice),
      category: product.category || "Essentials",
      type: product.type || "tee",
      colours: getProductColours(product),
      description: product.description || "",
      images: product.images || [],
      sizes: productSizes,
      stock: stockMap,
    });
  };

  const toggleSize = (size) => {
    setForm((prev) => {
      const exists = prev.sizes.includes(size);
      const newSizes = exists ? prev.sizes.filter((s) => s !== size) : [...prev.sizes, size];
      const newStock = { ...prev.stock };
      if (exists) {
        delete newStock[size];
      } else if (newStock[size] === undefined) {
        newStock[size] = 0;
      }
      return { ...prev, sizes: newSizes, stock: newStock };
    });
  };

  const handleStockChange = (size, val) => {
    if (val === "") {
      setForm((prev) => ({
        ...prev,
        stock: { ...prev.stock, [size]: "" },
      }));
      return;
    }
    const parsed = parseInt(val, 10);
    if (isNaN(parsed) || parsed < 0) return;
    setForm((prev) => ({
      ...prev,
      stock: { ...prev.stock, [size]: parsed },
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaveError(null);
    if (!form.name.trim() || !form.price) {
      setSaveError("Name and price are required.");
      return;
    }
    if (!form.colours.length) {
      setSaveError("Add at least one colour.");
      return;
    }
    const salePrice = form.salePrice === "" ? null : Number(form.salePrice);
    if (salePrice !== null && (salePrice <= 0 || salePrice >= Number(form.price))) {
      setSaveError("Sale price must be positive and below the regular price.");
      return;
    }
    if (form.sizes.length === 0) {
      setSaveError("Please select at least one available clothing size.");
      return;
    }

    try {
      setSaving(true);
      const stockPayload = {};
      for (const size of form.sizes) {
        const val = form.stock[size];
        if (
          val === "" ||
          val === undefined ||
          val === null ||
          isNaN(Number(val)) ||
          Number(val) < 0 ||
          !Number.isInteger(Number(val))
        ) {
          setSaveError(`Please enter a valid non-negative integer stock quantity for size ${size}.`);
          return;
        }
        stockPayload[size] = Number(val);
      }

      const payload = {
        name: form.name.trim(),
        line: form.category,
        category: form.category,
        type: form.type,
        colors: form.colours,
        price: Number(form.price),
        salePrice,
        description: form.description || `${form.name} in ${form.category}`,
        sizes: form.sizes,
        stock: stockPayload,
      };

      const endpoint = editingId ? `/api/products/${editingId}` : "/api/products";
      const method = editingId ? "PUT" : "POST";
      const imageChanges = selectedImages.length > 0 || removedImages.length > 0;
      if (selectedImages.length) setUploadProgress(0);
      const res = imageChanges
        ? await saveProductWithUploads(endpoint, method, { ...payload, removedImages }, selectedImages, setUploadProgress)
        : await fetchJson(endpoint, { method, body: JSON.stringify(payload) });

      if (!res.success || !res.data) throw new Error(res.message || "Failed to save product.");
      setUploadProgress(null);
      await fetchItems(editingId ? productsPage : 1);
      resetForm();
    } catch (err) {
      setSaveError(err.message || "Failed to save product.");
    } finally {
      setUploadProgress(null);
      setSaving(false);
    }
  };

  const deactivateProduct = async (id) => {
    const res = await fetchJson(`/api/products/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.success) throw new Error(res.message || "Failed to deactivate product.");
    await fetchItems(items.length === 1 && productsPage > 1 ? productsPage - 1 : productsPage);
    if (editingId === id) resetForm();
  };

  const handleStatusChange = async (rawId, newStatus) => {
    try {
      setUpdatingOrderId(rawId);
      const res = await fetchJson(`/api/orders/${rawId}/status`, {
        method: "PUT",
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.success && res.data) {
        await fetchOrders(ordersPage);
      } else {
        throw new Error(res.message || "Failed to update status");
      }
    } catch (err) {
      alert(err.message || "Failed to transition order status.");
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleRecordPayment = async (rawId) => {
    if (!confirm("Confirm manual Cash on Delivery payment collection for this order?")) return;
    try {
      setUpdatingOrderId(rawId);
      const res = await fetchJson(`/api/orders/${rawId}/payment`, {
        method: "PUT",
        body: JSON.stringify({ note: "COD collected by administrator via dashboard" }),
      });
      if (res.success && res.data) {
        await fetchOrders(ordersPage);
      } else {
        throw new Error(res.message || "Failed to record payment");
      }
    } catch (err) {
      alert(err.message || "Failed to record payment.");
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleInquiryStatusChange = async (inquiryId, newStatus) => {
    try {
      const res = await fetchJson(`/api/inquiries/${inquiryId}/status`, {
        method: "PUT",
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.success && res.data) {
        await fetchInquiries(inquiriesPage);
      } else {
        throw new Error(res.message || "Failed to update inquiry status");
      }
    } catch (err) {
      alert(err.message || "Failed to update inquiry status.");
    }
  };

  if (authLoading) return <p className="p-6 text-ink-soft" role="status">Loading store management…</p>;
  if (!user || user.role !== "admin") {
    return <Navigate to="/sign-in" replace />;
  }

  return (
    <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 pt-6 sm:pt-10 pb-16 sm:pb-24">
      {deactivation && <DeactivateProductDialog selection={deactivation} fallbackFocus={productListHeading}
        onConfirm={deactivateProduct} onDismiss={() => setDeactivation(null)} />}
      <div className="flex items-center justify-between mb-8 flex-wrap gap-4">
        <div>
          <p className="font-mono-label text-xs uppercase text-muted mb-1">Admin Panel</p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold">Store Management</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/admin/profile" className="rounded-full border border-line bg-card px-4 py-2 text-sm hover:border-gold">Admin Profile</Link>
          <AdminSignOutButton />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
        <Stat icon={Package} label="Active Products" value={productsPagination.total || items.length} />
        <Stat icon={ShoppingBag} label="Orders Recorded" value={ordersPagination.total || orders.length} />
        <Stat icon={MessageSquare} label="Inquiries" value={inquiriesPagination.total || inquiries.length} />
        <Stat icon={LayoutGrid} label="Categories" value={4} />
      </div>

      <div className="flex gap-1.5 sm:gap-2 mb-6 bg-card border border-line rounded-2xl sm:rounded-full p-1.5 w-full sm:w-fit overflow-x-auto">
        <TabButton active={tab === "products"} onClick={() => setTab("products")}>
          Products ({productsPagination.total || items.length})
        </TabButton>
        <TabButton active={tab === "orders"} onClick={() => setTab("orders")}>
          Orders ({ordersPagination.total || orders.length})
        </TabButton>
        <TabButton active={tab === "inquiries"} onClick={() => setTab("inquiries")}>
          Inquiries ({inquiriesPagination.total || inquiries.length})
        </TabButton>
      </div>

      {tab === "products" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          <div className="lg:col-span-7 xl:col-span-8 bg-card border border-line rounded-2xl overflow-hidden flex flex-col justify-between shadow-xs">
            <div>
              <div className="p-4 bg-paper/50 border-b border-line flex items-center justify-between">
                <h3 ref={productListHeading} tabIndex={-1} className="font-medium text-sm">
                  Catalog Garments ({productsPagination.total || items.length})
                </h3>
                <button
                  onClick={() => fetchItems(productsPage)}
                  className="text-xs text-muted hover:text-ink transition-colors flex items-center gap-1"
                >
                  <RefreshCw size={12} /> Refresh
                </button>
              </div>

              {error && (
                <div className="p-4 bg-wine-soft text-wine text-xs border-b border-line flex items-center gap-2">
                  <AlertCircle size={14} />
                  <span>{error}</span>
                </div>
              )}

              {loading ? (
                <div className="p-8 text-center text-muted text-sm">Loading products...</div>
              ) : items.length === 0 ? (
                <div className="p-8 text-center text-muted text-sm">No products found in database.</div>
              ) : (
                <div className="divide-y divide-line">
                  {items.map((p) => {
                    const prodId = p._id || p.id;
                    const [image] = getProductImages(p);
                    return (
                      <div key={prodId} className="p-4 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <div className="w-12 h-12 rounded-xl bg-paper border border-line flex items-center justify-center overflow-hidden shrink-0">
                            {image ? (
                              <img src={image} alt={p.name} className="w-full h-full object-cover" />
                            ) : (
                              <GarmentIcon type={p.type || "jacket"} color={getProductSwatch(p)} className="w-8 h-8" />
                            )}
                          </div>
                          <div>
                            <p className="font-medium text-sm text-ink">{p.name}</p>
                            <p className="text-xs text-muted">
                              {p.category} · ${p.price} · Sizes: {(p.sizes || []).join(", ") || "None"}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => startEdit(p)}
                            disabled={saving}
                            className="p-1.5 rounded-lg border border-line text-ink-soft hover:text-ink hover:border-gold transition-colors"
                            title="Edit Product"
                          >
                            <Edit2 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={(event) => setDeactivation({ id: prodId, name: p.name, trigger: event.currentTarget })}
                            disabled={saving}
                            className="p-1.5 rounded-lg border border-line text-ink-soft hover:text-wine hover:border-wine/50 transition-colors"
                            title="Deactivate Product"
                            aria-label={`Deactivate ${p.name}`}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <Pagination
              page={productsPagination.page}
              pages={productsPagination.pages}
              total={productsPagination.total}
              limit={productsPagination.limit}
              onPageChange={(p) => fetchItems(p)}
            />
          </div>

          {/* Create / Edit Form */}
          <div className="lg:col-span-5 xl:col-span-4 bg-card border border-line rounded-2xl p-5 h-fit lg:sticky lg:top-24 shadow-xs">
            <div className="flex items-center justify-between mb-4 border-b border-line pb-3">
              <h3 className="font-medium text-sm flex items-center gap-2">
                <Plus size={16} className="text-gold" />
                {editingId ? "Edit Garment" : "Add New Garment"}
              </h3>
              {editingId && (
                <button onClick={resetForm} disabled={saving} className="text-xs text-muted hover:text-ink flex items-center gap-1">
                  <X size={12} /> Cancel
                </button>
              )}
            </div>

            <form onSubmit={handleSubmit}>
              <fieldset disabled={saving} className="space-y-3.5">
              <Field
                label="Garment Name"
                value={form.name}
                onChange={(v) => setForm({ ...form, name: v })}
                placeholder="e.g. Linen Work Jacket"
                required
              />

              <Field
                label="Price (USD)"
                type="number"
                min="0"
                step="0.01"
                value={form.price}
                onChange={(v) => setForm({ ...form, price: v })}
                placeholder="128"
                required
              />

              <div className="space-y-1.5">
                <Field label="Sale price (USD)" type="number" min="0.01" step="0.01" value={form.salePrice}
                  onChange={(value) => setForm({ ...form, salePrice: value })} placeholder="Optional" />
                {form.salePrice !== "" && (
                  <button type="button" onClick={() => setForm({ ...form, salePrice: "" })}
                    className="text-xs text-wine underline">Remove sale</button>
                )}
              </div>

              <label className="block">
                <span className="text-xs font-medium mb-1 block">Category</span>
                <select
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs"
                >
                  {["Essentials", "Outerwear", "New Arrivals", "Featured"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium mb-1 block">Garment Type</span>
                <select
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value })}
                  className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs"
                >
                  {["tee", "shirt", "blouse", "jacket", "trousers", "dress", "skirt"].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>

              <GarmentColoursField key={`colours-${editingId ?? "new"}`} colours={form.colours}
                onChange={(colours) => setForm({ ...form, colours })} />

              {/* Sizes and Stock Management */}
              <div>
                <span className="text-xs font-medium mb-1.5 block">Sizes & Stock</span>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {ALL_SIZES.map((sz) => {
                    const active = form.sizes.includes(sz);
                    return (
                      <button
                        type="button"
                        key={sz}
                        onClick={() => toggleSize(sz)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono-label border transition-colors ${
                          active ? "bg-moss text-paper border-moss" : "bg-paper border-line text-muted"
                        }`}
                      >
                        {sz}
                      </button>
                    );
                  })}
                </div>

                {form.sizes.length > 0 && (
                  <div className="grid grid-cols-3 gap-2 bg-paper/60 p-2.5 rounded-xl border border-line">
                    {form.sizes.map((sz) => (
                      <div key={sz}>
                        <span className="text-[10px] font-mono-label text-muted block">{sz} Stock:</span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          placeholder="0"
                          value={form.stock[sz] !== undefined ? form.stock[sz] : 0}
                          onChange={(e) => handleStockChange(sz, e.target.value)}
                          className="w-full text-xs rounded border border-line bg-paper px-2 py-1 font-mono"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <label className="block">
                <span className="text-xs font-medium mb-1 block">Description</span>
                <textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Material, weave, and silhouette details..."
                  rows={2}
                  className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs"
                />
              </label>

              <ProductImagePicker key={editingId ?? "new"} existing={form.images.filter((image) => !removedImages.includes(image))}
                files={selectedImages} onFilesChange={setSelectedImages} onRemoveExisting={(image) => setRemovedImages([...removedImages, image])} />

              {uploadProgress !== null && (
                <div className="space-y-1 text-xs text-ink-soft">
                  <progress aria-label="Image upload progress" value={uploadProgress} max={100} className="w-full accent-moss" />
                  <p role="status">{uploadProgress === 100 ? "Processing images and saving product…" : `Uploading images… ${uploadProgress}%`}</p>
                </div>
              )}
              {saveError && <p role="alert" className="text-xs text-wine">{saveError}</p>}

              <button
                disabled={saving}
                className="w-full bg-moss text-paper rounded-full py-2.5 text-xs font-medium hover:bg-moss/90 transition-colors disabled:opacity-50"
              >
                {saving ? "Saving to Database..." : editingId ? "Update Product" : "Create Product"}
              </button>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {tab === "orders" && (
        <div className="bg-card border border-line rounded-2xl overflow-hidden flex flex-col justify-between">
          <div>
            <div className="p-4 bg-paper/50 border-b border-line flex items-center justify-between">
              <h3 className="font-medium text-sm">All Customer Orders ({ordersPagination.total || orders.length})</h3>
              <button
                onClick={() => fetchOrders(ordersPage)}
                className="text-xs text-muted hover:text-ink transition-colors flex items-center gap-1"
              >
                <RefreshCw size={12} /> Refresh Orders
              </button>
            </div>

            {ordersError && (
              <div className="p-4 bg-wine-soft text-wine text-xs border-b border-line flex items-center gap-2">
                <AlertCircle size={14} />
                <span>{ordersError}</span>
              </div>
            )}

            {ordersLoading ? (
              <div className="p-8 text-center text-muted text-sm">Loading orders...</div>
            ) : orders.length === 0 ? (
              <div className="p-8 text-center text-muted text-sm">No customer orders recorded yet.</div>
            ) : (
              <div className="divide-y divide-line">
                {orders.map((o) => (
                  <div
                    key={o.rawId}
                    className="flex items-center justify-between px-5 py-4 text-sm flex-wrap gap-3"
                  >
                    <div>
                      <span className="font-mono-label block text-xs font-semibold text-ink">{o.id}</span>
                      <span className="text-xs text-muted">{o.customer} ({o.email || "No email"})</span>
                      {o.createdAt && (
                        <span className="text-[11px] font-mono-label text-muted block">
                          {new Date(o.createdAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="font-mono-label text-moss block font-medium">${o.total}</span>
                      <span className="text-[11px] text-muted uppercase font-mono-label">
                        {o.paymentMethod} · {o.paymentStatus}
                      </span>
                    </div>

                    {/* Manual COD Payment Collection */}
                    <div className="flex items-center gap-2">
                      {o.paymentStatus === "paid" ? (
                        <span className="text-[11px] font-mono-label text-moss bg-moss/10 border border-moss/20 px-2 py-0.5 rounded-full font-medium">
                          PAID ✓
                        </span>
                      ) : o.status === "cancelled" ? (
                        <span className="text-[11px] font-mono-label text-muted bg-paper border border-line px-2 py-0.5 rounded-full">
                          CANCELLED
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={updatingOrderId === o.rawId}
                          onClick={() => handleRecordPayment(o.rawId)}
                          className="text-[11px] font-mono-label bg-gold/15 text-gold border border-gold/30 hover:bg-gold/25 px-2.5 py-1 rounded-lg transition-colors disabled:opacity-50"
                          title="Record Cash on Delivery payment"
                        >
                          Record COD Payment
                        </button>
                      )}
                    </div>

                    {/* Order Status Transition Control */}
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted">Status:</span>
                      <select
                        value={o.status}
                        disabled={updatingOrderId === o.rawId || o.status === "cancelled" || o.status === "delivered"}
                        onChange={(e) => handleStatusChange(o.rawId, e.target.value)}
                        className="text-xs rounded-lg border border-line bg-paper px-2.5 py-1 font-mono-label uppercase"
                      >
                        <option value={o.status}>{o.status}</option>
                        {o.status === "pending" && <option value="confirmed">confirmed</option>}
                        {o.status === "pending" && <option value="cancelled">cancelled</option>}
                        {o.status === "confirmed" && <option value="processing">processing</option>}
                        {o.status === "confirmed" && <option value="cancelled">cancelled</option>}
                        {o.status === "processing" && <option value="packed">packed</option>}
                        {o.status === "processing" && <option value="cancelled">cancelled</option>}
                        {o.status === "packed" && <option value="shipped">shipped</option>}
                        {o.status === "packed" && <option value="cancelled">cancelled</option>}
                        {o.status === "shipped" && <option value="delivered">delivered</option>}
                        {o.status === "shipped" && <option value="cancelled">cancelled</option>}
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <Pagination
            page={ordersPagination.page}
            pages={ordersPagination.pages}
            total={ordersPagination.total}
            limit={ordersPagination.limit}
            onPageChange={(p) => fetchOrders(p)}
          />
        </div>
      )}

      {tab === "inquiries" && (
        <div className="bg-card border border-line rounded-2xl overflow-hidden flex flex-col justify-between">
          <div>
            <div className="p-4 bg-paper/50 border-b border-line flex items-center justify-between">
              <h3 className="font-medium text-sm">
                Customer Inquiries ({inquiriesPagination.total || inquiries.length})
              </h3>
              <button
                onClick={() => fetchInquiries(inquiriesPage)}
                className="text-xs text-muted hover:text-ink transition-colors flex items-center gap-1"
              >
                <RefreshCw size={12} /> Refresh Inquiries
              </button>
            </div>

            {inquiriesError && (
              <div className="p-4 bg-wine-soft text-wine text-xs border-b border-line flex items-center gap-2">
                <AlertCircle size={14} />
                <span>{inquiriesError}</span>
              </div>
            )}

            {inquiriesLoading ? (
              <div className="p-8 text-center text-muted text-sm">Loading inquiries...</div>
            ) : inquiries.length === 0 ? (
              <div className="p-8 text-center text-muted text-sm">No customer inquiries recorded yet.</div>
            ) : (
              <div className="divide-y divide-line">
                {inquiries.map((inq) => (
                  <div key={inq._id} className="p-5 space-y-2">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div>
                        <span className="font-medium text-sm text-ink">{inq.name}</span>
                        <span className="text-xs text-muted ml-2">({inq.email})</span>
                        <span className="font-mono-label text-[11px] text-muted ml-3">
                          {new Date(inq.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted">Status:</span>
                        <select
                          value={inq.status}
                          onChange={(e) => handleInquiryStatusChange(inq._id, e.target.value)}
                          className="text-xs rounded-lg border border-line bg-paper px-2.5 py-1 font-mono-label uppercase"
                        >
                          <option value="new">new</option>
                          <option value="read">read</option>
                          <option value="resolved">resolved</option>
                          <option value="archived">archived</option>
                        </select>
                      </div>
                    </div>
                    <p className="font-mono-label text-xs text-gold font-medium">{inq.subject}</p>
                    <p className="text-xs text-ink-soft bg-paper/60 p-3 rounded-xl border border-line whitespace-pre-wrap">
                      {inq.message}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <Pagination
            page={inquiriesPagination.page}
            pages={inquiriesPagination.pages}
            total={inquiriesPagination.total}
            limit={inquiriesPagination.limit}
            onPageChange={(p) => fetchInquiries(p)}
          />
        </div>
      )}
    </div>
  );
}

function Pagination({ page, pages, total, limit, onPageChange }) {
  if (pages <= 1) return null;
  const start = (page - 1) * limit + 1;
  const end = Math.min(page * limit, total);

  return (
    <div className="flex items-center justify-between p-4 border-t border-line text-xs flex-wrap gap-2 bg-paper/30">
      <span className="text-muted font-mono-label">
        Showing {start}–{end} of {total}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="px-2.5 py-1 rounded-lg border border-line bg-paper text-ink disabled:opacity-40 hover:border-gold transition-colors"
        >
          Previous
        </button>
        <span className="font-mono-label px-2 text-muted">
          Page {page} of {pages}
        </span>
        <button
          type="button"
          disabled={page >= pages}
          onClick={() => onPageChange(page + 1)}
          className="px-2.5 py-1 rounded-lg border border-line bg-paper text-ink disabled:opacity-40 hover:border-gold transition-colors"
        >
          Next
        </button>
      </div>
    </div>
  );
}

function Stat({ icon: Icon, label, value }) {
  return (
    <div className="bg-card border border-line rounded-2xl p-5 flex items-center gap-3">
      <span className="w-10 h-10 rounded-full bg-paper border border-line flex items-center justify-center">
        <Icon size={16} strokeWidth={1.75} />
      </span>
      <div>
        <p className="font-mono-label text-xl leading-tight">{value}</p>
        <p className="text-xs text-muted">{label}</p>
      </div>
    </div>
  );
}

function TabButton({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors ${
        active ? "bg-moss text-paper" : "text-ink-soft hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function Field({ label, value, onChange, placeholder, type = "text", required = false, min, step }) {
  return (
    <label className="block">
      <span className="text-xs font-medium mb-1 block">{label}</span>
      <input
        type={type}
        min={min}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        className="w-full rounded-xl border border-line bg-paper px-3 py-2 text-xs"
      />
    </label>
  );
}
