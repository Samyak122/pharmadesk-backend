const express = require("express");
const router = express.Router();
const authController = require("../controllers/authController");
const { authenticateToken } = require("../middleware/authMiddleware");
const {
  validate,
  authRegisterSchema,
  authLoginSchema,
  changePasswordSchema,
} = require("../utils/validation");

router.post("/register", validate(authRegisterSchema), authController.register);
router.post("/login", validate(authLoginSchema), authController.login);
router.post(
  "/change-password",
  authenticateToken,
  validate(changePasswordSchema),
  authController.changePassword
);

module.exports = router;