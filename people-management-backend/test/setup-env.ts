// Runs before the e2e test files are loaded (jest `setupFiles`). It points the app at a dedicated, throw-away
// database so end-to-end tests can never touch development or production data.
import * as dotenv from 'dotenv';

dotenv.config(); // DB host/user/password come from .env (or the CI environment); everything below overrides it

export const E2E_DB_NAME = 'peopleo_e2e';

process.env.DB_HOST ||= 'localhost';
process.env.DB_PORT ||= '5432';
process.env.DB_USERNAME ||= 'postgres';
process.env.DB_PASSWORD ||= 'postgres';
process.env.DB_NAME = E2E_DB_NAME; // always overridden
process.env.DB_SSL = 'false';

// Fixed, test-only secrets (three different ones, like production).
process.env.JWT_SECRET_KEY = 'e2e-default-secret';
process.env.JWT_ACCESS_SECRET = 'e2e-access-secret';
process.env.JWT_REFRESH_SECRET = 'e2e-refresh-secret';
process.env.ACCESS_SECRET_KEY = 'e2e-access-secret-key';
