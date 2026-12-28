const settingsService = require("../services/settingsService");

exports.getSettings = async (req, res) => {
  try {
    const settings = await settingsService.getSettings(req.user?.pharmacy_id);
    res.json(settings);
  } catch (error) {
    console.error(error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      message: statusCode < 500 ? error.message : "Server Error",
    });
  }
};

exports.updateSettings = async (req, res) => {
  try {
    const settings = await settingsService.updateSettings(req.body, req.user?.pharmacy_id);
    res.json({ message: "Settings updated successfully", data: settings });
  } catch (error) {
    console.error(error);
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      message: statusCode < 500 ? error.message : "Server Error",
    });
  }
};
