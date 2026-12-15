import { Router } from "express";
import {
  getProducts,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
} from "../controllers/productController.js";
import { protect, adminOnly } from "../middleware/auth.js";
import { getProductImage, parseProductImages } from "../services/productImages.js";

const router = Router();

router.get("/", getProducts);
router.get("/images/:id", getProductImage);
router.get("/:id", getProductById);
router.post("/", protect, adminOnly, parseProductImages, createProduct);
router.put("/:id", protect, adminOnly, parseProductImages, updateProduct);
router.delete("/:id", protect, adminOnly, deleteProduct);

export default router;
