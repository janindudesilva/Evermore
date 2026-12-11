import { ApiResponse } from "../utils/ApiResponse.js";

export function notFound(req, res) {
  return ApiResponse.error(res, `Route not found: ${req.originalUrl}`, 404);
}

export function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  const statusCode = err.statusCode || err.status || (res.statusCode >= 400 ? res.statusCode : 500);
  console.error(`[Error] ${req.method} status=${statusCode}`);
  if (err.type === "entity.parse.failed") return ApiResponse.error(res, "Invalid JSON.", 400);
  if (err.type === "entity.too.large") return ApiResponse.error(res, "Request is too large.", 413);

  // In production, do not leak internal database errors or stack traces
  let userMessage = err.message || "An unexpected server error occurred.";
  if (statusCode >= 500 && process.env.NODE_ENV === "production") {
    userMessage = "Internal server error. Please try again later.";
  }

  return ApiResponse.error(res, userMessage, statusCode);
}
