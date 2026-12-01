import path from "path";
import fs from "fs";

process.env.NODE_ENV = "test";
const tmpDir = "D:\\tmp_evermore";
if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
process.env.TEMP = tmpDir;
process.env.TMP = tmpDir;
process.env.MONGOMS_TMPDIR = tmpDir;
process.env.MONGOMS_SYSTEM_BINARY = "D:\\Evermore\\Backend\\node_modules\\.cache\\mongodb-memory-server\\mongod-x64-win32-8.2.6.exe";

import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";

async function main() {
  const mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongod.getUri());
  console.log("In-memory MongoDB replica set started for live demo/e2e testing.");

  const Product = (await import("./models/Product.js")).default;
  const User = (await import("./models/User.js")).default;
  const app = (await import("./server.js")).default;

  // Build indexes explicitly for text searches
  await Product.init();

  // Seed full catalog products
  await Product.create([
    {
      name: "Field Jacket",
      line: "Outerwear",
      category: "Outerwear",
      type: "jacket",
      tag: "Featured",
      price: 128,
      sizes: ["XS", "S", "M", "L", "XL"],
      stock: { XS: 10, S: 15, M: 20, L: 12, XL: 8 },
      description: "A boxy cotton-canvas jacket built for layering, with a brushed interior and four utility pockets.",
      features: ["12oz cotton canvas", "Corozo buttons", "Brushed interior", "Box-pleat back"],
    },
    {
      name: "Everyday Tee",
      line: "Essentials",
      category: "Essentials",
      type: "tee",
      tag: "New Arrivals",
      price: 32,
      sizes: ["XS", "S", "M", "L", "XL", "XXL"],
      stock: { XS: 15, S: 25, M: 30, L: 25, XL: 15, XXL: 10 },
      description: "Heavyweight combed cotton, cut with a relaxed drop shoulder. The one you reach for on repeat.",
      features: ["220gsm combed cotton", "Drop shoulder fit", "Pre-shrunk", "Reinforced collar"],
    },
    {
      name: "Wide Trouser",
      line: "Essentials",
      category: "Essentials",
      type: "trousers",
      tag: "Essentials",
      price: 96,
      sizes: ["28", "30", "32", "34", "36"],
      stock: { "28": 8, "30": 15, "32": 20, "34": 12, "36": 6 },
      description: "A relaxed, high-rise trouser in a soft twill with a fluid drape through the leg.",
      features: ["Cotton-linen twill", "High rise", "Side seam pockets", "Tapered hem"],
    },
    {
      name: "Bias Slip Dress",
      line: "New Arrivals",
      category: "New Arrivals",
      type: "dress",
      tag: "Featured",
      price: 118,
      sizes: ["XS", "S", "M", "L"],
      stock: { XS: 6, S: 12, M: 15, L: 8 },
      description: "Cut on the bias for movement, in a washed satin that falls just below the knee.",
      features: ["Washed satin", "Bias cut", "Adjustable straps", "Side slit"],
    },
    {
      name: "Oxford Shirt",
      line: "Essentials",
      category: "Essentials",
      type: "shirt",
      tag: "Essentials",
      price: 78,
      sizes: ["XS", "S", "M", "L", "XL"],
      stock: { XS: 10, S: 18, M: 22, L: 14, XL: 8 },
      description: "A slightly oversized oxford in brushed cotton, made to be worn open or buttoned up.",
      features: ["Brushed oxford cotton", "Oversized fit", "Single chest pocket", "Curved hem"],
    },
    {
      name: "Pleated Midi Skirt",
      line: "New Arrivals",
      category: "New Arrivals",
      type: "skirt",
      tag: "New Arrivals",
      price: 89,
      sizes: ["XS", "S", "M", "L"],
      stock: { XS: 8, S: 14, M: 16, L: 10 },
      description: "Knife-pleated midi skirt in a fluid crepe that holds its shape and catches movement.",
      features: ["Crepe weave", "Knife pleats", "Elasticated back waist", "Fully lined"],
    },
  ]);

  // Seed Admin user and sample customer
  await User.create([
    {
      name: "Evermore Admin",
      email: "admin@evermore.com",
      password: "AdminPassword2026!",
      role: "admin",
    },
    {
      name: "Test Customer",
      email: "customer@evermore.com",
      password: "CustomerPassword2026!",
      role: "customer",
    },
  ]);

  const PORT = process.env.PORT || 5000;
  const server = app.listen(PORT, () => {
    console.log(`EVERMORE test server actively listening on port ${PORT}`);
  });

  process.on("SIGINT", async () => {
    server.close();
    await mongoose.disconnect();
    await mongod.stop();
    process.exit(0);
  });
}

main().catch(console.error);
