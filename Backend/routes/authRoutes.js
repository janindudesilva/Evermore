import { Router } from "express";
import { register, login, logout, getMe, updateProfile } from "../controllers/authController.js";
import { protect, optionalAuth } from "../middleware/auth.js";
import { authRateLimiter } from "../middleware/rateLimiter.js";

const router = Router();

router.post("/register", authRateLimiter, register);
router.post("/login", authRateLimiter, login);
router.post("/logout", optionalAuth, logout);
router.get("/me", protect, getMe);
router.put("/profile", protect, updateProfile);

export default router;
