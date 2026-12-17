import Product from "../models/Product.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { saveWithProductImages } from "../services/productImages.js";

const ALLOWED_PRODUCT_FIELDS = [
  "name",
  "line",
  "category",
  "tag",
  "type",
  "color",
  "colors",
  "price",
  "compareAt",
  "salePrice",
  "description",
  "features",
  "images",
  "sizes",
  "stock",
  "isActive",
];

function sanitizeProductPayload(body) {
  const sanitized = {};
  for (const field of ALLOWED_PRODUCT_FIELDS) {
    if (body[field] !== undefined) {
      sanitized[field] = body[field];
    }
  }
  return sanitized;
}

function validateColours(payload, creating = false) {
  if (payload.colors === undefined) {
    return (creating || payload.color !== undefined) &&
      (typeof payload.color !== "string" || !payload.color.trim()) ? "Add at least one colour." : null;
  }
  const colours = Array.isArray(payload.colors)
    ? payload.colors.map((name) => typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "") : [];
  if (!colours.length || colours.some((name) => !/^\p{L}[\p{L}\p{M}\p{N} -]{0,47}$/u.test(name))) {
    return "Add at least one colour using colour names of up to 48 characters.";
  }
  if (new Set(colours.map((name) => name.toLowerCase())).size !== colours.length) return "Colour names must be unique.";
  payload.colors = colours;
  payload.color = colours[0];
  return null;
}

function applyPricing(payload, existing = {}) {
  if (payload.price !== undefined) {
    const price = Number(payload.price);
    if (!Number.isFinite(price) || price < 0) return "Price must be a non-negative number";
    payload.price = price;
  }
  if (payload.salePrice === undefined) {
    if (payload.compareAt == null) return null;
    const effectivePrice = payload.price ?? existing.price;
    return typeof payload.compareAt === "number" && Number.isFinite(payload.compareAt) &&
      effectivePrice > 0 && payload.compareAt > effectivePrice ? null : "Regular price must be above the sale price.";
  }

  const regularPrice = payload.price ?? (existing.compareAt > existing.price && existing.price > 0 ? existing.compareAt : existing.price);
  const salePrice = payload.salePrice;
  if (salePrice !== null && (typeof salePrice !== "number" || !Number.isFinite(salePrice) || salePrice <= 0 || salePrice >= regularPrice || Math.round(salePrice * 100) / 100 !== salePrice)) {
    return "Sale price must be positive, below the regular price, and have at most two decimal places.";
  }

  // Keep price as the amount charged so catalogue, checkout and assistant consumers agree.
  payload.price = salePrice ?? regularPrice;
  payload.compareAt = salePrice === null ? null : regularPrice;
  delete payload.salePrice;
  return null;
}

// GET /api/products?category=Essentials&q=jacket&page=1&limit=24
export async function getProducts(req, res) {
  try {
    const { category, q } = req.query;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const skip = (page - 1) * limit;

    const filter = { isActive: true };
    if (category && category !== "All") filter.category = category;
    if (q && q.trim()) filter.$text = { $search: q.trim() };

    const total = await Product.countDocuments(filter);
    const products = await Product.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit);

    // Provide data array with pagination metadata attached to ensure backward compatibility
    return res.status(200).json({
      success: true,
      message: "Products fetched",
      data: products,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (err) {
    console.error("Fetch products error:", err);
    return ApiResponse.error(res, "Could not retrieve products", 500);
  }
}

// GET /api/products/:id
export async function getProductById(req, res) {
  try {
    const product = await Product.findById(req.params.id);
    if (!product || !product.isActive) {
      return ApiResponse.error(res, "Product not found", 404);
    }
    return ApiResponse.success(res, "Product fetched", product);
  } catch (err) {
    return ApiResponse.error(res, "Product not found", 404);
  }
}

// POST /api/products (admin only)
export async function createProduct(req, res) {
  try {
    const payload = sanitizeProductPayload(req.body);

    if (!payload.name || payload.price === undefined || !payload.category || !payload.type) {
      return ApiResponse.error(
        res,
        "Name, price, category, and type are required to create a product",
        400
      );
    }

    const detailsError = validateColours(payload, true) || applyPricing(payload);
    if (detailsError) return ApiResponse.error(res, detailsError, 400);

    // Require explicit clothing sizes
    if (!Array.isArray(payload.sizes) || payload.sizes.length === 0) {
      return ApiResponse.error(res, "Product must have at least one clothing size specified", 400);
    }

    // Require explicit valid stock quantities per selected size; remove automatic assumptions of 10 units
    if (!payload.stock || typeof payload.stock !== "object" || Array.isArray(payload.stock)) {
      return ApiResponse.error(
        res,
        "Explicit stock quantities are required for all selected sizes before making product available",
        400
      );
    }

    const sanitizedStock = {};
    for (const size of payload.sizes) {
      const rawVal = payload.stock[size];
      if (rawVal === undefined || rawVal === null || rawVal === "") {
        return ApiResponse.error(res, `Explicit stock quantity is required for size '${size}'`, 400);
      }
      const num = Number(rawVal);
      if (!Number.isInteger(num) || num < 0) {
        return ApiResponse.error(res, `Stock quantity for size '${size}' must be a non-negative integer`, 400);
      }
      sanitizedStock[size] = num;
    }
    payload.stock = sanitizedStock;

    const product = await saveWithProductImages(req.productImageUpdate, [], payload, async (session) => {
      if (!session) return Product.create(payload);
      const [created] = await Product.create([payload], { session });
      return created;
    });
    return ApiResponse.success(res, "Product created successfully", product, 201);
  } catch (err) {
    console.error("Create product error:", err.message || "Failed to create product");
    return ApiResponse.error(res, err.message || "Failed to create product", err.status || 400);
  }
}

// PUT /api/products/:id (admin only)
export async function updateProduct(req, res) {
  try {
    const payload = sanitizeProductPayload(req.body);

    const existing = await Product.findById(req.params.id);
    if (!existing) return ApiResponse.error(res, "Product not found", 404);

    const detailsError = validateColours(payload) || applyPricing(payload, existing);
    if (detailsError) return ApiResponse.error(res, detailsError, 400);

    if (payload.sizes !== undefined) {
      if (!Array.isArray(payload.sizes) || payload.sizes.length === 0) {
        return ApiResponse.error(res, "Product must have at least one clothing size specified", 400);
      }
    }

    const existingStock = existing.stock instanceof Map
      ? Object.fromEntries(existing.stock)
      : (existing.stock || {});

    // Do not automatically overwrite existing product inventory during editing
    if (payload.stock === undefined) {
      if (payload.sizes !== undefined) {
        // Sizes updated without stock payload: preserve existing stock for remaining sizes
        const preservedStock = {};
        for (const s of payload.sizes) {
          if (existingStock[s] !== undefined) {
            preservedStock[s] = existingStock[s];
          } else {
            return ApiResponse.error(
              res,
              `Explicit stock quantity is required for newly added size '${s}'`,
              400
            );
          }
        }
        payload.stock = preservedStock;
      }
    } else {
      // Stock explicitly provided in update: validate all quantities strictly
      if (typeof payload.stock !== "object" || payload.stock === null || Array.isArray(payload.stock)) {
        return ApiResponse.error(res, "Stock must be an object mapping sizes to quantities", 400);
      }

      const targetSizes = payload.sizes || existing.sizes || Object.keys(payload.stock);
      const sanitizedStock = {};

      for (const size of targetSizes) {
        const rawVal = payload.stock[size] !== undefined ? payload.stock[size] : existingStock[size];
        if (rawVal === undefined || rawVal === null || rawVal === "") {
          return ApiResponse.error(res, `Explicit stock quantity is required for size '${size}'`, 400);
        }
        const num = Number(rawVal);
        if (!Number.isInteger(num) || num < 0) {
          return ApiResponse.error(res, `Stock quantity for size '${size}' must be a non-negative integer`, 400);
        }
        sanitizedStock[size] = num;
      }
      payload.stock = sanitizedStock;
    }

    const existingImages = existing.images ?? [];
    const product = await saveWithProductImages(req.productImageUpdate, existingImages, payload, async (session) => {
      const options = { returnDocument: "after", runValidators: true, ...(session && { session }) };
      if (!req.productImageUpdate || !Object.hasOwn(payload, "images")) {
        return Product.findByIdAndUpdate(req.params.id, payload, options);
      }
      const currentImages = existingImages.length ? existingImages : { $in: [[], null] };
      const updated = await Product.findOneAndUpdate({ _id: req.params.id, images: currentImages }, payload, options);
      if (!updated) throw Object.assign(new Error("The product images changed. Reopen the product and try again."), { status: 409 });
      return updated;
    });

    return ApiResponse.success(res, "Product updated successfully", product);
  } catch (err) {
    console.error("Update product error:", err.message || "Failed to update product");
    return ApiResponse.error(res, err.message || "Failed to update product", err.status || 400);
  }
}

// DELETE /api/products/:id (admin only - soft delete preferred or hard delete if no active orders)
export async function deleteProduct(req, res) {
  try {
    // Soft delete product by setting isActive: false to preserve referential integrity for orders
    const product = await Product.findByIdAndUpdate(
      req.params.id,
      { isActive: false },
      { returnDocument: "after" }
    );
    if (!product) return ApiResponse.error(res, "Product not found", 404);

    return ApiResponse.success(res, "Product deactivated successfully", { id: req.params.id });
  } catch (err) {
    console.error("Delete product error:", err.message || "Failed to delete product");
    return ApiResponse.error(res, "Failed to delete product", 500);
  }
}
