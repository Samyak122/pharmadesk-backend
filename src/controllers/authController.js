const authService = require("../services/authService");

exports.register = async (req, res) => {
  try {
    const result = await authService.registerUser(req.body);
    res.status(201).json({ message: "User registered successfully", data: result });
  } catch (error) {
    console.error(error);
    res.status(400).json({ message: error.message || "Server Error" });
  }
};

exports.login = async (req, res) => {
  try {
    const result = await authService.loginUser(req.body);
    res.json(result);
  } catch (error) {
    console.error(error);
    res.status(400).json({ message: error.message || "Server Error" });
  }
};

exports.changePassword = async (req, res) => {
  try {
    const result = await authService.changePassword(
      req.user.user_id,
      req.body.current_password,
      req.body.new_password,
      req.body.confirm_new_password
    );
    res.json(result);
  } catch (error) {
    res.status(400).json({ message: error.message || "Unable to change password." });
  }
};
