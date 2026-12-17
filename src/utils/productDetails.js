const legacyColours = {
  "#000000": "Black", "#14140f": "Black", "#1c1b19": "Black", "#ffffff": "White",
  "#2c3b2d": "Olive Green", "#a9825e": "Tan", "#5e2129": "Burgundy",
  "#c9bfae": "Cream", "#4a4844": "Charcoal Grey",
};

export function getProductColours(product) {
  if (product.colors?.length) return product.colors;
  const colour = product.color?.trim();
  if (!colour) return [];
  if (!colour.startsWith("#")) return [colour];
  const name = legacyColours[colour.toLowerCase()];
  return name ? [name] : [];
}

export function getProductSwatch(product) {
  const colour = product.color?.trim().toLowerCase();
  if (/^#(?:[a-f\d]{3}|[a-f\d]{6})$/.test(colour)) return colour;
  const swatch = Object.entries(legacyColours).find(([, name]) => name.toLowerCase() === colour)?.[0];
  return swatch || (colour && globalThis.CSS?.supports("color", colour) ? colour : "#1c1b19");
}

export function getProductPricing({ price, compareAt }) {
  const onSale = Number.isFinite(price) && price > 0 && Number.isFinite(compareAt) && compareAt > price;
  return { price, regularPrice: onSale ? compareAt : price, salePrice: onSale ? price : null,
    savings: onSale ? Math.round((1 - price / compareAt) * 100) : null };
}
