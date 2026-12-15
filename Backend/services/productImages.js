import mongoose from "mongoose";
import multer from "multer";
import sharp from "sharp";
import ProductImage from "../models/ProductImage.js";
import { ApiResponse } from "../utils/ApiResponse.js";

const MAX_FILES = 6;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_BATCH_BYTES = 4 * 1024 * 1024;
const MAX_FIELD_BYTES = 64 * 1024;
const IMAGE_PATH = "/api/products/images/";
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { files: MAX_FILES, fileSize: MAX_FILE_BYTES + 1, fields: 1, fieldSize: MAX_FIELD_BYTES },
}).array("images", MAX_FILES);

function mediaError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function normalizeImage({ buffer }, index) {
  const format = buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "jpeg"
    : buffer.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ? "png"
    : buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP" ? "webp"
    : null;
  try {
    if (!format) throw new Error("Unknown image format");
    const image = sharp(buffer, { limitInputPixels: 16_000_000, failOn: "warning" });
    const metadata = await image.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) > 1) throw new Error("Unsupported image format");
    const bytes = await image.rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer();
    return { _id: new mongoose.Types.ObjectId(), bytes };
  } catch {
    throw mediaError(415, `Image ${index + 1} must be a valid still JPEG, PNG, or WebP up to 16 megapixels.`);
  }
}

export function parseProductImages(req, res, next) {
  if (!req.is("multipart/form-data")) return next();
  if (Number(req.get("content-length")) > MAX_BATCH_BYTES + MAX_FIELD_BYTES + 16 * 1024) {
    return ApiResponse.error(res, "Image upload is too large. Select up to 4 MB of images per save.", 413);
  }
  upload(req, res, async (error) => {
    if (error) {
      const tooLarge = ["LIMIT_FILE_SIZE", "LIMIT_FILE_COUNT", "LIMIT_FIELD_VALUE"].includes(error.code);
      return ApiResponse.error(res, tooLarge ? "Upload up to six images, each 2 MB or smaller." : "Invalid product upload.", tooLarge ? 413 : 400);
    }
    try {
      const payload = JSON.parse(req.body.product);
      if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.hasOwn(payload, "images")) {
        return ApiResponse.error(res, "Invalid product details.", 400);
      }
      const { removedImages = [], ...product } = payload;
      if (!Array.isArray(removedImages) || removedImages.some((image) => typeof image !== "string") ||
          (req.method === "POST" && removedImages.length)) {
        return ApiResponse.error(res, "Invalid list of images to remove.", 400);
      }
      if (req.files.some(({ size }) => size > MAX_FILE_BYTES) ||
          req.files.reduce((sum, { size }) => sum + size, 0) > MAX_BATCH_BYTES) {
        return ApiResponse.error(res, "Select images of 2 MB or less, up to 4 MB per save.", 413);
      }
      const media = [];
      for (const file of req.files) media.push(await normalizeImage(file, media.length));
      req.body = product;
      req.productImageUpdate = { media, removedImages };
      return next();
    } catch (error) {
      return ApiResponse.error(res, error.status ? error.message : "Invalid product details.", error.status || 400);
    }
  });
}

export async function saveWithProductImages(update, existingImages, payload, save) {
  if (!update || (!update.media.length && !update.removedImages.length)) return save();
  const retained = existingImages.filter((image) => !update.removedImages.includes(image));
  if (update.media.length && retained.length + update.media.length > MAX_FILES) {
    throw mediaError(400, "A product can have up to six images. Remove an existing image to add another.");
  }
  payload.images = [...retained, ...update.media.map(({ _id }) => `${IMAGE_PATH}${_id}`)];
  if (!update.media.length) return save();

  return mongoose.connection.transaction(async (session) => {
    await ProductImage.insertMany(update.media, { session });
    return save(session);
  });
}

export async function getProductImage(req, res) {
  if (!/^[a-f\d]{24}$/i.test(req.params.id)) return ApiResponse.error(res, "Image not found", 404);
  const image = await ProductImage.findById(req.params.id).select("bytes");
  if (!image) return ApiResponse.error(res, "Image not found", 404);
  return res.set({
    "Content-Type": "image/webp",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "public, max-age=31536000, immutable",
  }).send(Buffer.from(image.bytes));
}
