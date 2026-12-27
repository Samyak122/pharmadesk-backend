const { Sequelize } = require("sequelize");
const dotenv = require("dotenv");

dotenv.config();

const databaseUrl = process.env.DATABASE_URL;
const dbName = process.env.DB_NAME;
const dbUser = process.env.DB_USER;
const dbPassword = process.env.DB_PASSWORD;
const dbHost = process.env.DB_HOST;
const dbPort = process.env.DB_PORT;
const dbSsl = process.env.DB_SSL === "true";
const connectionTimeoutMillis = 10000;

let sequelize;

if (databaseUrl) {
  sequelize = new Sequelize(databaseUrl, {
    dialect: "postgres",
    logging: false,
    pool: {
      max: 5,
      min: 0,
      acquire: 15000,
      idle: 10000,
    },
    retry: { max: 0 },
    dialectOptions: {
      connectionTimeoutMillis,
      ssl: {
        require: true,
        rejectUnauthorized: false,
      },
    },
  });
} else if (dbName && dbUser && dbPassword && dbHost) {
  sequelize = new Sequelize(dbName, dbUser, dbPassword, {
    host: dbHost,
    port: dbPort ? Number(dbPort) : 5432,
    dialect: "postgres",
    logging: false,
    pool: {
      max: 5,
      min: 0,
      acquire: 15000,
      idle: 10000,
    },
    retry: { max: 0 },
    dialectOptions: {
      connectionTimeoutMillis,
      ...(dbSsl
        ? {
          ssl: {
            require: true,
            rejectUnauthorized: false,
          },
        }
        : {}),
    },
  });
} else {
  throw new Error(
    "Database configuration missing. Set DATABASE_URL or DB_NAME, DB_USER, DB_PASSWORD, and DB_HOST."
  );
}

module.exports = sequelize;