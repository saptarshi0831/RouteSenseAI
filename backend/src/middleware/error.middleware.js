const errorHandler = (err, req, res, next) => {
  console.error(err);

  // Prisma cannot connect to the database
  if (
    err.code === "P1001" ||
    err.name === "PrismaClientInitializationError"
  ) {
    return res.status(503).json({
      success: false,
      message: "Server is waking up. Please wait a few seconds and try again.",
    });
  }

  return res.status(err.statusCode || 500).json({
    success: false,
    message: err.message || "Internal Server Error",
  });
};

module.exports = errorHandler;