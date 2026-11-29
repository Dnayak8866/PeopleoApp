# SETUP.md — Setup, features and guidance

How to run **Peopleo** locally (backend + frontend), what it does, and how to work on it.
Related: [AGENT.md](AGENT.md) (rules for agents/contributors) · [RESPONSIVE.md](RESPONSIVE.md) (layout standards).

> **What was verified.** Everything marked ✅ was run on macOS (Node 24.12, npm 11.6, Xcode 27.0, iPhone 17 Pro simulator, Postgres 15 via Homebrew) in November 2026. **Android and web builds were not run**; their steps below follow Expo's standard flow and are marked ⚠️ *untested*. The Docker route is also ⚠️ *untested*.

---

## 1. Repository layout

```
PeopleoApp/
├── Frontend/                    # Expo app (iOS, Android, Web)
├── people-management-backend/   # NestJS REST API + PostgreSQL
├── AGENT.md  RESPONSIVE.md  SETUP.md
```

| | Frontend | Backend |
|---|---|---|
| Framework | Expo SDK **58.1** · React Native **0.88.1** · React **19.3** · expo-router **58** | NestJS **11** · TypeORM **0.3** |
| Language | TypeScript **6.0** | TypeScript |
| Styling | `StyleSheet` (+ NativeWind 5 RC installed) | — |
| Data | axios → REST API | PostgreSQL **15** |
| Port | Metro **8081** (next free port if busy) | API **3000** (`/api`), Swagger `/api/swagger` |

---

## 2. Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| Node.js | **20.19.4+**, 22.13+, 24.3+ or 25 (tested on **24.12**) | both |
| npm | 10+ (tested on **11.6**) | both |
| PostgreSQL | **15** | backend |
| Git | any recent | both |
| **macOS + Xcode** | **26.4+** (Expo SDK 56+); EAS builds use **27.1** | iOS builds |
| CocoaPods | 1.16+ (`brew install cocoapods`) | iOS builds |
| Android Studio (SDK, emulator) + a JDK (17+; check Expo's Android requirements) | current | Android builds ⚠️ |
| Docker Desktop | optional | alternative DB/API route ⚠️ |

iOS builds require macOS. Android and web work on macOS, Windows and Linux.

---

## 3. Get the code

```bash
git clone https://github.com/Dnayak8866/PeopleoApp.git
cd PeopleoApp
```

---

## 4. Backend setup (`people-management-backend/`)

### 4.1 Install

```bash
cd people-management-backend
npm ci
```

### 4.2 Environment file

Create `people-management-backend/.env` (git-ignored — never commit it). Generate real secrets; do not reuse them elsewhere.

```bash
cat > .env <<EOF
# --- Database ---
DB_HOST=localhost
DB_PORT=5432
DB_USERNAME=postgres
DB_PASSWORD=postgres
DB_NAME=PeopleO
DB_SSL=false

# --- JWT secrets (unique random values) ---
JWT_SECRET_KEY=$(openssl rand -hex 32)
JWT_ACCESS_SECRET=$(openssl rand -hex 32)
JWT_REFRESH_SECRET=$(openssl rand -hex 32)
ACCESS_SECRET_KEY=$(openssl rand -hex 32)

# --- pgAdmin (only used by docker-compose) ---
PG_USERNAME=admin@admin.com
PG_PASSWORD=admin
EOF
chmod 600 .env
```

| Variable | Purpose |
|---|---|
| `DB_HOST` `DB_PORT` `DB_USERNAME` `DB_PASSWORD` `DB_NAME` | PostgreSQL connection |
| `DB_SSL` | Set to `false` for local Postgres. **Any other value (or unset) enables SSL** with `rejectUnauthorized: false`. |
| `JWT_SECRET_KEY` | Default secret registered on `JwtModule` (used when a token is signed/verified without an explicit secret) |
| `JWT_ACCESS_SECRET` | Signs access tokens and is used by `JwtAuthGuard` to verify them. **Required**: the backend refuses to start without it |
| `JWT_REFRESH_SECRET` | Signs and verifies refresh tokens (both token types expire after 1 day) |
| `ACCESS_SECRET_KEY` | Read once in the auth code; keep it set |
| `DB_POOL_MAX` | *(optional)* Maximum PostgreSQL connections held by this API process; default `20`. Keep `instances × DB_POOL_MAX` below the database's `max_connections` |
| `PG_USERNAME` `PG_PASSWORD` | pgAdmin login in `docker-compose.yml` |

The local `postgres`/`postgres` credentials above are for **development only**.

### 4.3 Database — Option A: Homebrew PostgreSQL ✅ (recommended on macOS)

```bash
brew install postgresql@15
brew services start postgresql@15
echo 'export PATH="/opt/homebrew/opt/postgresql@15/bin:$PATH"' >> ~/.zshrc && source ~/.zshrc
pg_isready -h localhost -p 5432          # → accepting connections

# Homebrew's default superuser is your macOS user, so create the role the .env expects:
psql -d postgres -c "CREATE ROLE postgres WITH SUPERUSER LOGIN PASSWORD 'postgres';"
psql -d postgres -c 'CREATE DATABASE "PeopleO" OWNER postgres;'
```

On Windows/Linux, install PostgreSQL 15 with your package manager and create the same role and database.

### 4.4 Database — Option B: Docker ⚠️ *untested here*

```bash
cd people-management-backend
docker-compose up --build        # postgres :5432, pgAdmin :5050, API :3000
```

Check these before trusting it:
- `docker-compose.yml` passes **`DATABASE_HOST/PORT/USER/PASSWORD/NAME`** to the API container, but the code reads **`DB_*`**. Make sure the container sees `DB_*` values and that **`DB_HOST=postgres`** (the service name), not `localhost`.
- pgAdmin: http://localhost:5050, log in with `PG_USERNAME` / `PG_PASSWORD`, register a server with host `postgres`, user `postgres`, password from `DB_PASSWORD`.

### 4.5 Load schema and sample data ✅

> ⚠️ `schema.sql` **drops and recreates** tables. Only run it on a database you can lose. It is also **out of date** (it lacks columns the entities define, such as `shift_id`, `dob`, `gender`), so the order below matters.

```bash
cd people-management-backend
export PGPASSWORD=postgres

# 1) Create base tables
psql -h localhost -U postgres -d PeopleO -v ON_ERROR_STOP=1 -q -f schema.sql

# 2) Start the API once so TypeORM (synchronize: true) adds the missing columns
npm run start:dev          # wait for "Nest application successfully started", then leave it running

# 3) In a second terminal: load the sample data
psql -h localhost -U postgres -d PeopleO -v ON_ERROR_STOP=1 -q -f dummy_data.sql

# 4) Make seed phone numbers loginable (see note below)
psql -h localhost -U postgres -d PeopleO -c "UPDATE employees SET phone_number = regexp_replace(phone_number, '^\+91-', '') WHERE phone_number ~ '^\+91-';"
```

**Why step 4:** the seed stores phones as `+91-9876543210`, the API matches the phone **exactly**, and the app's phone field is a numeric keypad limited to 10 digits. Without this step every seed user gets `401 Phone number not found`. (This is a data problem in `dummy_data.sql`, not an app bug.)

`dummy_data.sql` is safe to re-run (it truncates first), but re-running it restores the `+91-` format, so repeat step 4.

**About passwords in the seed.** The seed inserts passwords as plaintext. Login now verifies passwords: a correct plaintext password is accepted **once** and immediately replaced by a bcrypt hash, so each seeded user is migrated on first login. To hash every seeded password up front instead (optional, needs the `pgcrypto` extension and a superuser; verified to be compatible with the API's `bcrypt` check):

```bash
psql -h localhost -U postgres -d PeopleO -c "CREATE EXTENSION IF NOT EXISTS pgcrypto;" \
  -c "UPDATE employees SET password = crypt(password, gen_salt('bf', 10)) WHERE password IS NOT NULL AND password !~ '^\\\$2[aby]\\\$';"
```

Run the same statement against any older database that still holds plaintext passwords. It is idempotent (already-hashed rows are skipped).

### 4.6 Run and verify ✅

```bash
npm run start:dev        # watch mode on http://localhost:3000
```

- Swagger UI: http://localhost:3000/api/swagger (HTTP 200)
- An unauthenticated call returns `401`: `curl -i http://localhost:3000/api/user`
- Login smoke test:

```bash
curl -s -X POST http://localhost:3000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"phone":"9876543210","password":"<seed password from dummy_data.sql>"}'
# → {"refreshToken":"…","accessToken":"…"}   (HTTP 201)
```

### 4.7 Seed data

| id | Name | Phone | Role |
|---|---|---|---|
| 1 | John Doe | `9876543210` | **Admin** → owner screens |
| 2 | Jane Smith | `9876543211` | Employee |
| 3 | Alex Rivera | `9876543212` | Employee |
| 4 | Sarah Connor | `9876543213` | Employee |
| 5 | Michael Scott | `9876543214` | Employee |
| 6 | Emily Davis | `9876543215` | Employee |
| 7 | David Miller | `9876543216` | Employee |

One company (**TechNova Solutions**), 5 departments, 7 designations, 4 leave types, 3 shifts, 8 holidays, 4 leave applications, 23 attendance rows. The seed password is in `dummy_data.sql`. Login **verifies** the password (a wrong password, or a user with no password, gets `401 Invalid phone number or password`).

### 4.8 Backend scripts

| Command | What it does |
|---|---|
| `npm run start:dev` | Watch mode (use this for development) |
| `npm run start` / `start:prod` | Run once / run compiled `dist/main` |
| `npm run build` | Compile to `dist/` |
| `npm test` · `test:watch` · `test:cov` | Jest unit tests (auth service and guards; no database needed). `app.controller.spec.ts` is an empty placeholder and reports as failed |
| `npm run test:e2e` | **Two-company tenancy and role tests** (241 tests, about 10 s). Needs PostgreSQL running with the credentials from `.env`; it creates and wipes its own **`peopleo_e2e`** database and never touches `PeopleO` |
| `npm run lint` · `npm run format` | ESLint (with `--fix`) · Prettier |

---

## 5. Frontend setup (`Frontend/`)

### 5.1 Install ✅

```bash
cd Frontend
npm ci            # plain install from the lockfile; no --legacy-peer-deps needed
```

### 5.2 Point the app at the API

The app reads **`EXPO_PUBLIC_API_URI`** (default `http://localhost:3000/api/`). Create `Frontend/.env` only if the default does not apply (`.env` is git-ignored):

| Where the app runs | `EXPO_PUBLIC_API_URI` |
|---|---|
| iOS Simulator ✅ / Web ⚠️ on the same machine | *(unset — default works)* |
| Android Emulator ⚠️ | `http://10.0.2.2:3000/api/` |
| Physical phone/tablet on the same Wi-Fi | `http://<your-computer-LAN-IP>:3000/api/` |

```bash
echo 'EXPO_PUBLIC_API_URI=http://192.168.1.20:3000/api/' > .env   # example
```

Restart Metro after changing it (values are inlined at bundle time).

### 5.3 iOS (Simulator) ✅

This app uses `expo-dev-client`, so **Expo Go does not work**; you run a development build.

```bash
cd Frontend
LANG=en_US.UTF-8 npx expo run:ios                       # prebuild + pods + build + install + launch
# or choose a device:
LANG=en_US.UTF-8 npx expo run:ios --device "iPhone 17 Pro"
```

- First run generates `Frontend/ios/` (git-ignored) from `app.json`, installs CocoaPods and compiles every native module (roughly 5–10 minutes on the test machine). Later runs are incremental.
- Bundle ID is `com.coderchandan.peopleo` (`app.json` → `ios.bundleIdentifier`). iOS rejects underscores, so it differs from the Android package.
- `LANG=en_US.UTF-8` silences CocoaPods' UTF-8 warning.
- After changing `app.json`, plugins or native deps: `npx expo prebuild --platform ios --clean`.
- Daily JS work only needs Metro: `npx expo start --dev-client`, then open the installed app.

**Xcode 27.0 workaround.** `expo-dev-launcher` calls `axisBehavior`, an API that only exists in the iOS **27.1** SDK; on Xcode 27.0 the build fails with `cannot find 'axisBehavior' in scope`. Either install **Xcode 27.1+**, or apply this temporary, local-only patch (it lives in `node_modules`, so `npm ci` removes it):

```bash
sed -i '' 's/^#if os(iOS) && compiler(>=6.4)$/#if os(iOS) \&\& compiler(>=6.4) \&\& false/' \
  node_modules/expo-dev-launcher/ios/SwiftUI/Navigation/DevLauncherToolbar.swift
```

### 5.4 Android ⚠️ *untested here*

```bash
# Android Studio → SDK Manager (platform + build tools), create an AVD; set ANDROID_HOME
cd Frontend
npx expo run:android          # npm run android does the same
```

Use `EXPO_PUBLIC_API_URI=http://10.0.2.2:3000/api/` on the emulator. The Android bundle compiles (verified with `npx expo export --platform android`); the native build itself was not run.

### 5.5 Web ⚠️ *untested here*

```bash
cd Frontend
npm run web                   # expo start --web
```

Web uses `localStorage` instead of SecureStore (via `services/secureStorage.ts`), and `app.json` has `web.output: "static"`. Follow RESPONSIVE.md §7 for web-specific rules.

### 5.6 Day-to-day commands

| Command | What it does |
|---|---|
| `npx expo start --dev-client` | Start Metro (if 8081 is busy it asks/uses the next port; add `--port 8082` to be explicit) |
| `npx expo start --dev-client --clear` | Same, with a cleared Metro cache (use after changing `metro.config.js` or CSS plugins) |
| `npm run ios` / `npm run android` | `expo run:ios` / `expo run:android` |
| `npm run web` | Web dev server |
| `npm run lint` | ESLint (`eslint-config-expo`) |
| `npm test` | Date-helper tests (`utils/date.test.ts`) with Node's built-in runner; checks 8 time zones, needs no extra install |
| `npx tsc --noEmit` | Type-check (test files are excluded in `tsconfig.json`) |
| `npx expo-doctor@latest` | Project health check (expects all checks pass) |
| `npx expo install <pkg>` | Add an Expo-compatible package version |
| `npx expo prebuild --platform ios --clean` | Regenerate the native iOS project |

If the dev client shows its launcher instead of the app: tap **Enter URL manually** and use `http://localhost:8081` (or the port Metro printed), or open `exp+peopleo://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081`.

### 5.7 First-run smoke test ✅

1. Backend running (`:3000`) and seeded.
2. Launch the app → splash → **Login** (phone number + password).
3. Sign in as `9876543210` (Admin) → **Owner home** shows "Welcome back, John", TechNova Solutions, today's snapshot, leave approvals.
4. Walk the tabs: Home · Employees (7 employees) · Attendance · Reports; open the bell (Notifications) and the avatar (profile sidebar → Settings).
5. Settings → **Dark Mode** toggle switches the theme.
6. In the Metro terminal: expect only the known warnings (a require cycle between `auth.ts` and `apiService.ts`, and "shadow" performance advice). Any `ERROR` line is a problem.

---

## 6. Features

### 6.1 Frontend — Admin / owner (`app/(owner)/…`)

| Area | What it does |
|---|---|
| **Home** | Welcome card, **Today's snapshot** donut (present / late / on leave / absent, average hours), **Leave approvals** with pending-count badge, quick links (attendance, etc.), notifications bell, profile avatar |
| **Employees** | Directory with search and select-all, per-employee **Call / SMS / Email** (deep links), **Edit**, **Delete**, **Add employee** (floating button; includes the employee's initial **password**), employee details |
| **Attendance** | Daily logs by date (date strip + picker), punctuality insight (average punch-in), search and filter, per-employee entry/exit/duration, **full attendance history** |
| **Reports** | Month picker, KPIs (attendance ratio, total active, absent rate, late check-ins, working hours, late days), company-wide monthly attendance chart |
| **Leave approvals** | Review pending requests; approve or reject (`app/leave-approval.tsx`) |

### 6.2 Frontend — Employee (`app/(employee)/…`)

| Area | What it does |
|---|---|
| **Home** | **Punch in / Punch out** with device location (`expo-location`), running session time, attendance percentage, **salary countdown** |
| **Attendance** | Personal attendance history |
| **Leave** | Leave balances, **apply for leave** (calendar picker, `react-native-calendars`), history and status |
| **Reports** | Personal attendance statistics and charts |

### 6.3 Shared

| Area | What it does |
|---|---|
| **Auth** | Phone + password login; access + refresh tokens stored via `storage` (Keychain/Keystore on native, `localStorage` on web); automatic token refresh on `401`; redirect to login when refresh fails; **Reset password** |
| **Profile sidebar** | Avatar, name, Edit profile, Settings, Reset password, Logout, app version |
| **Notifications** | List, mark one / all as read |
| **Settings** | Push-notification and biometric toggles, **Dark mode** (persisted), language (English), help / privacy links |
| **Loader / Splash** | Animated splash; loader step that fetches company, role and master data, then routes by role |
| **Theming** | Light and dark palettes in `constants/Colors.ts` via `useTheme()` |
| **Master data** | `MasterDataContext` caches departments, designations, shifts, leave types |

> The biometric and push toggles exist in the UI; their end-to-end behavior was not verified.

### 6.4 Backend — API (60 routes, global prefix `/api`)

All routes require `Authorization: Bearer <accessToken>` **except `POST /api/auth/login` and `POST /api/auth/accessToken`**. Access is decided per route: **Admin** = admin role only; **Self** = only your own record; **Self/Admin** = your own, or any employee of your company if you are an admin; **Any** = any signed-in user, limited to your own company. The `companyId` parameters that still appear are optional and must equal your own company (otherwise `403`); the tenant is taken from your login.

| Prefix | Routes |
|---|---|
| `/auth` | `POST login` (public) · `POST accessToken` (public; refresh) · `POST home-page-details` 🔒 · `POST reset-password` 🔒 — the two 🔒 routes need a token **and** the `userId` in the body must be the token's own user (`403` otherwise) |
| `/user` | `POST /` (Admin) · `GET /` (Admin, your company; optional `?limit=1-500&offset=` for paging, everything when omitted) · `GET /:id` (Self/Admin) · `PATCH /:id` (Self/Admin; non-admins cannot change role, phone, department, designation, shift, joining date) · `DELETE /:id` (Admin; not yourself, not the last admin) |
| `/attendance` | `POST punch-in` (Self) · `POST punch-out` (Self) · `GET session-status/:employeeId` (Self/Admin) · `GET daily-summary` (Admin) · `GET by-date` (Admin) · `GET percentage` (Self/Admin) · `GET employee-stats` (Self/Admin) · `GET employee-history` (Self/Admin) · `GET company-stats` (Admin) · `GET location-check?latitude&longitude&mock` (Any: would a punch from here count as in the office? decided by the server) |
| `/leaves` | `POST apply` (Self; status and approver are set by the server) · `GET employee/:id` (Self/Admin) · `GET balances/:employeeId/:companyId` (Self/Admin) · `GET pending/:companyId` (Admin) · `PATCH :id/approve` (Admin, your company) · `PATCH :id/reject` (Admin, your company) · `GET count/:employeeId` (Self/Admin) · `GET pending-count/:companyId` (Admin) |
| `/leave-types` · `/shift-timings` · `/departments` · `/designations` | `POST /` (Admin) · `GET /` (Any) · `GET /:id` (Any) · `PUT /:id` (Admin) · `DELETE /:id` (Admin); always your own company |
| `/holidays` | CRUD as above plus `GET year/:year` (Any) |
| `/notifications` | `GET /:employeeId` (optional `?limit`, default 100, max 500) · `PATCH /:employeeId/read-all` · `PATCH /:id/read` (Self; private even from admins) |
| `/salary-countdown` | `GET /` (Any; the company's own salary day and time zone; returns `{ salaryDay, nextSalaryDate: "YYYY-MM-DD", daysRemaining }`) · `GET /:day` (deprecated alias; the day is ignored) |
| `/company` | `GET /settings` · `PUT /settings` (Admin): time zone, weekly off days, work start + late grace, office location + radius + check mode (`off` / `flag` / `block`), salary day. Send only the fields to change; invalid values are `400` |

Responses larger than 1 KB are gzip-compressed (clients send `Accept-Encoding: gzip`; axios and browsers do it automatically). Indexes for the hot paths (employee/company, attendance date, leave status, unread notifications) are declared on the entities and created by TypeORM on start.

Authoritative list: Swagger at `/api/swagger`, or the "Mapped {…} route" lines in the startup log. (`GET /attendance/:id` and `/attendance/monthly` are commented out in source and do not exist.)

### 6.5 Data model (PostgreSQL tables)

`companies` · `roles` (1 = Admin, 2 = Employee) · `employees` · `employee_details` · `departments` · `designations` · `shift_timings` · `holidays` · `leave_types` · `leave_balances` · `leave_applications` · `attendance` · `notifications`

### 6.6 How login and roles work

1. App → `POST /api/auth/login { phone, password }` → `{ accessToken, refreshToken }`. The password is checked against the stored bcrypt hash; every failure (unknown phone, wrong or missing password, inactive/deleted account) returns the same `401 Invalid phone number or password`.
2. Every request sends `Authorization: Bearer <accessToken>` (axios interceptor). A `401` triggers `POST /api/auth/accessToken` with the refresh token, then retries once.
3. `Loader` calls `home-page-details`, learns the user's role, and routes **Admin → `/(owner)/home`**, anyone else → `/(employee)/home`.
4. The backend enforces access on every request: `JwtAuthGuard` (global) verifies the token and reloads the user from the database, so the **role and company always come from the database, not the token**. Admin-only routes need the Admin role; an employee can only reach their own records; **a company can only ever see and change its own data**. Deactivating or demoting someone takes effect on their next request.

---

## 7. Working on the project (guidance)

**Branches and commits.** Branch from `main` (existing names: `feature/<topic>`). Keep commits small and descriptive; the history uses short lowercase messages ("implemented the dark theme"). Open a PR into `main`.

**Before you push** (details in AGENT.md §7):

```bash
cd Frontend && npx tsc --noEmit && npx expo-doctor@latest && npm test && npm run lint
cd ../people-management-backend && npm run build && npm test && npm run test:e2e
```

**Adding a screen.** Create `Frontend/app/<route>.tsx` (thin), put the UI in `Frontend/screens/` or `components/`, styles in `Frontend/styles/`, colors from `useTheme()`, layout per RESPONSIVE.md, API calls in `services/api/`, types in `services/types/`.

**Adding an API resource.** Entity → DTOs → service (take `companyId`, scope every query) → controller (`@CurrentUser()`, `@Roles(...)` / `tenant.*`) → register in `app.module.ts` → **add it to `ROUTE_POLICY` in `test/tenancy.e2e-spec.ts`** (the suite fails if a route is missing) → `npm run test:e2e`. Authentication is global, so a new route is protected by default. Full checklist in AGENT.md §5.

**Dependencies.** Expo packages with `npx expo install`; everything else with `npm install`. Never `--legacy-peer-deps` / `--force`. Commit `package-lock.json` changes with the `package.json` that caused them.

**Native identifiers.** `ios.bundleIdentifier` is `com.coderchandan.peopleo` and `android.package` is `com.coder_chandan.peopleo`. Changing either affects store/EAS identity — agree it with the repo owner first.

**Building for release (EAS).** `eas.json` defines `development` (dev client, internal), `preview` (internal) and `production` (auto-increment) profiles, with remote app-version source:

```bash
npm i -g eas-cli
eas login
eas build --profile development --platform ios     # or android
```

EAS needs an Expo account and the `extra.eas.projectId` in `app.json` (present). Store signing and submission are not configured here.

---

## 8. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `npm install` fails with `ERESOLVE` mentioning `react-native-windows` | Happens only mid-upgrade when versions are mixed; the optional peer is irrelevant for mobile | Align versions (`npx expo install --fix`), then plain `npm install`. Do **not** use `--legacy-peer-deps`. |
| `npm ci` says lockfile and `package.json` are out of sync | Lockfile edited in a mode that drops optional WASM deps | `npm install --package-lock-only`, then `npm ci --dry-run` |
| iOS build: `cannot find 'axisBehavior' in scope` (`DevLauncherToolbar.swift`) | Xcode 27.0 lacks the iOS 27.1 SDK | Install Xcode 27.1+ or apply the workaround in §5.3 |
| `[runtime not ready]: TypeError: Cannot read property 'get' of undefined` at startup | `react-native-css` 3.0.x wrapper hides `NativeComponentRegistry` | Use `nativewind@^5.0.0-rc.1` + `react-native-css@^3.1.0-rc.1` (already in `package.json`); restart Metro with `--clear` |
| Icons blank; `Cannot read property 'getAssetByID' of undefined` | RC wrapper doesn't export `AssetRegistry` | Keep the `expo-asset` exception in `Frontend/metro.config.js`; restart Metro with `--clear` |
| App built, but no URL schemes/permissions, bundle ID `org.name.Peopleo` | Stale or half-generated `ios/` from an interrupted prebuild | `npx expo prebuild --platform ios --clean` then rebuild |
| `Cannot find module '@/global.css'` type error | TypeScript 6 checks side-effect imports | `Frontend/css.d.ts` (`declare module '*.css';`) must exist |
| Login: "Login failed" / `401 Invalid phone number or password` | Wrong password, or the seed phones are still in `+91-…` format, or the account is inactive/deleted | Run the `UPDATE employees …` from §4.5 step 4; use the seed password; check `is_active` / `is_deleted` |
| An employee can't log in right after being added | The account has no password (created through the API without one, or before the form had a password field) | Re-create it with a password, or set one in the database/API (`POST /api/user` with a `password`). Use the exact 10-digit phone number as the login |
| A date is one day off (DOB, joining date, "today") | A date-only value was converted through UTC (`toISOString()` / `new Date('YYYY-MM-DD')`) | Use `Frontend/utils/date.ts` (`toDateKey` / `parseDateKey` / `todayKey`). Already applied to the Add/Edit employee forms, Apply Leave, owner Home and Attendance; other screens are listed in AGENT.md §8 |
| Login works in `curl` but the Sign-In button seems dead | The error banner moved the button down; a tap landed on the banner | Dismiss the toast, tap the button again |
| `ECONNREFUSED` / network error from the app | Backend down or wrong URL for the platform | Check `:3000`; use `10.0.2.2` (Android emulator) or the LAN IP (device) |
| Metro says port 8081 is in use | Another dev server is running | Use the port Metro offers or `--port 8082`; open the app with the matching URL |
| Phone number field won't take more digits / no Return key | Numeric keypad, capped at 10 digits | Tap a blank area to dismiss the keyboard |
| Backend: `password authentication failed` / role "postgres" does not exist | Homebrew's superuser is your macOS user | Create the role as in §4.3 |
| Backend can't connect with SSL errors | `DB_SSL` not `false` for a non-SSL DB | `DB_SSL=false` for local Postgres |
| After editing `schema.sql`/seed, columns missing | `schema.sql` is outdated | Follow the order in §4.5 (backend start creates the columns) |
| CocoaPods "requires UTF-8" warning | Terminal locale | `export LANG=en_US.UTF-8` |

---

## 9. Known issues and security notes

Read these before putting real data anywhere.

1. **Fixed — password verification.** Login used to skip the password check entirely, passwords were stored in plaintext, and `GET /api/user` returned them to any logged-in user. Now: login verifies passwords (bcrypt; legacy plaintext is accepted once and re-hashed), the `password` column is never returned by the API, `reset-password` and `home-page-details` require a token for the same user, and user creation hashes a supplied password. Covered by `src/services/auth.service.spec.ts`. Databases that predate the fix may still hold plaintext until each user logs in (or you run the SQL in §4.5).
2. **Fixed — new employees get a password.** The Add Employee form now has a required **Password** field (minimum 6 characters, show/hide toggle); the backend stores it as a bcrypt hash and the employee signs in with their mobile number and that password (verified end to end on the iOS simulator). What is still missing: an admin cannot change *another* user's password yet — each user changes their own through Reset Password — and the **Edit Employee** form has no password field. An account created through the API without a `password` still cannot log in.
3. **Fixed — tenant isolation and server-side roles.** Previously a token from one company could read, edit and delete another company's employees and data, and any employee token could call admin routes. Now every request is authenticated by a global guard that reloads the user from the database, access is decided per route (Admin / Self / Self-or-Admin / Any), every query is scoped to the caller's company, and a company cannot remove its last admin. Proven by `npm run test:e2e` (two companies, 241 tests) and by replaying the original attacks against the running backend. Remaining gaps are in PRODUCTION_READINESS.md (login identity P0-4, token revocation P0-3, finer roles).
4. **DTO validation is not enforced.** There is no global `ValidationPipe`, so `class-validator` rules (10-digit phone, password length, …) are ignored. Enabling it globally would currently break employee creation (the DTO requires a `password` the app does not send).
5. **`synchronize: true`** rewrites the database schema from the entities on every backend start. Use migrations before any shared or production database.
6. **CORS is open** (`app.enableCors()`), **Swagger is public**, and the **API logs request URLs** from the app. Fine locally; restrict for production.
7. **`schema.sql` is outdated** and **drops tables**; `dummy_data.sql` uses a phone format the app can't type (§4.5).
8. **Seed credentials and the `postgres/postgres` login are for local development only.**
9. **Frontend lint** reports ~154 errors from new React-hooks compiler rules (`react-hooks/refs`, `static-components`, …) on SDK 58, in addition to the 2 pre-existing errors. Don't add more.
10. **Responsiveness** does not yet meet RESPONSIVE.md (tablet landscape is blocked by `"orientation": "portrait"`; screens read the screen size once at load).
11. `npm audit` reports vulnerabilities in both packages (mostly transitive). Review before release; avoid `npm audit fix --force`.


## 10. Multi-company rules (what every company can configure)

Each company has its own rules, stored as columns on the `companies` table. **There is no screen for them in the app: set them with SQL** (examples below). The admin-only API `PUT /api/company/settings` exists and validates the values, but nothing in the app calls it:

| Setting | Default | Used by |
|---|---|---|
| Time zone | `Asia/Kolkata` | the attendance day, "late", every report day, salary countdown |
| Weekly off days | Sat + Sun | working days: reports, absence, leave day counting |
| Work start + "late after" minutes | 09:00 + 30 | late rule for employees without a shift (a shift's own start time wins) |
| Office location, allowed distance, mode | none, 200 m, `flag` | punch-in location check: `off` = ignore, `flag` = record it, `block` = refuse punch-in outside |
| Salary day | 1 | salary countdown |

Holidays (`/holidays`) are per company too; *optional* holidays count as working days. The numbers are computed on the server on the company's calendar: attendance % = present days / working days since the person joined, up to today; leave days are working days; a leave type with no allowance has no cap.

**Upgrading an existing database:** the schema changes are applied by `synchronize` on the next start: new company columns (with defaults), `punch_in` / `punch_out` become `timestamptz` (existing values are read in the database's own time zone, so set the database `timezone` to the zone the data was recorded in before the first start), `company_id` foreign keys, and the per-company unique keys (this fails if you already have duplicate holidays or leave balances: remove them first). Take a backup first.

### 10.1 Setting a company's rules with SQL

The columns are on `companies` (all have defaults, so nothing is required). Replace `1` with the company id.

```sql
-- Time zone, working week (0 = Sunday ... 6 = Saturday), late rule, salary day
UPDATE companies SET
  timezone           = 'Asia/Kolkata',   -- any IANA zone name, e.g. 'America/New_York'
  weekly_off         = '{0,6}',          -- Sunday and Saturday off; use '{5,6}' for Fri+Sat
  work_start_time    = '09:00',
  late_grace_minutes = 30,
  salary_day         = 1                 -- 1-31 (31 = last day of shorter months)
WHERE company_id = 1;

-- Office location used by the punch-in location check
UPDATE companies SET
  office_latitude      = 12.9716,
  office_longitude     = 77.5946,
  office_radius_meters = 200,            -- 10-10000
  geofence_mode        = 'flag'          -- 'off' = ignore, 'flag' = record only, 'block' = refuse punch-in outside
WHERE company_id = 1;

-- Turn the location check off again
UPDATE companies SET geofence_mode = 'off' WHERE company_id = 1;
```

Rules the database enforces (a bad value is rejected): `geofence_mode` is one of `off`/`flag`/`block`, `salary_day` 1-31, `office_radius_meters` 10-10000, `late_grace_minutes` 0-480. The time zone is **not** checked by the database: a misspelled zone makes attendance requests fail, so test it with `SELECT now() AT TIME ZONE 'Asia/Kolkata';` first. Use `'block'` only after the latitude and longitude are set. Changes apply to the next request (no restart).

## 11. App icon and splash screen

| What | File | Notes |
|---|---|---|
| iOS app icon | `Frontend/assets/images/icon.png` | 1024x1024, opaque, full-bleed (iOS rounds the corners itself) |
| Android adaptive icon | `adaptive-icon.png` (foreground, transparent), `android-icon-background.png`, `android-icon-monochrome.png` (Android 13 themed icon) | artwork stays inside the central 66 % so no launcher mask crops it |
| Native splash (shown first, before JS loads) | `splash-icon.png` on background `#0B0F19` (set in `app.json` → `expo-splash-screen`) | the same dark colour as the first colour of the animated splash, so the hand-off to `screens/SplashScreen.tsx` has no flash |
| Animated splash (your custom one) | `Frontend/screens/SplashScreen.tsx` | shown by `app/_layout.tsx` as soon as the app's JS starts |
| Web favicon | `favicon.png` | |

The images are generated from one drawing by `Frontend/scripts/make-brand-assets.swift` (usage in the file). **Icons and the native splash are native resources:** after changing them run `npx expo prebuild --clean` / `npx expo run:ios` (a Metro reload does not update them). On iOS the simulator caches icons: if the old icon still shows, delete the app and reinstall.
