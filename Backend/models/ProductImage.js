import mongoose from "mongoose";

const schema = new mongoose.Schema({
  bytes: { type: Buffer, required: true },
}, { timestamps: true });

export default mongoose.model("ProductImage", schema);
