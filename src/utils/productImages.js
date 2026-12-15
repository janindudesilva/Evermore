import { BASE_URL } from "./api";

const JACKET_PHOTO = /^(?:https?:)?\/\/images\.unsplash\.com\/photo-1591047139829-d91aecb6caea$/i;

export function resolveProductImage(image) {
  return /^\/api\/products\/images\/[a-f\d]{24}$/i.test(image) ? `${BASE_URL}${image}` : image;
}

export function getProductImages(product) {
  const images = product.images ?? [];
  // The catalogue currently assigns this jacket photo to the Pleated Midi Skirt.
  const validImages = product.type === "skirt"
    ? images.filter((image) => !JACKET_PHOTO.test(image.split(/[?#]/, 1)[0]))
    : images;
  return validImages.map(resolveProductImage);
}

export function saveProductWithUploads(endpoint, method, product, files, onProgress) {
  const body = new FormData();
  body.append("product", JSON.stringify(product));
  for (const file of files) body.append("images", file);

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(method, `${BASE_URL}${endpoint}`);
    request.responseType = "json";
    request.setRequestHeader("Accept", "application/json");
    const token = localStorage.getItem("token");
    if (token) request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.upload.onprogress = ({ loaded, total, lengthComputable }) => {
      if (lengthComputable && total) onProgress(Math.round(100 * loaded / total));
    };
    request.upload.onload = () => onProgress(100);
    request.onerror = () => reject(new Error("Could not reach the store. Check your connection and try again."));
    request.onload = () => {
      if (request.status >= 200 && request.status < 300 && request.response?.success) return resolve(request.response);
      if (request.status === 401) localStorage.removeItem("token");
      reject(new Error(request.response?.message || (request.status === 413
        ? "The image upload is too large. Select smaller images and try again."
        : "Could not save the product. Please try again.")));
    };
    request.send(body);
  });
}
