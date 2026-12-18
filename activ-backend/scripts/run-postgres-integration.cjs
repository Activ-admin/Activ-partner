// Creates its own loopback-only cluster. Never consumes DATABASE_URL/DB_* or .env.
const { execFile, spawn } = require("child_process");
const { promisify } = require("util");
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const { randomUUID } = require("crypto");
const { Client } = require("pg");
const exec = promisify(execFile);
const root = path.resolve(__dirname, "..");
const directory = fs.mkdtempSync(
  path.join(os.tmpdir(), "activ-pg-integration-"),
);
const data = path.join(directory, "data");
const binary = (name) =>
  path.join(
    process.env.PG_BIN ||
      (process.platform === "win32"
        ? "C:\\Program Files\\PostgreSQL\\16\\bin"
        : "/usr/lib/postgresql/16/bin"),
    name + (process.platform === "win32" ? ".exe" : ""),
  );
const marker = randomUUID();
let started = false;
let client;
async function run(file, args, env, cwd = root) {
  try {
    return await exec(file, args, {
      cwd,
      env,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
  } catch (error) {
    // Only synthetic credentials are passed to subprocesses; do not dump inherited env.
    throw new Error(
      `${path.basename(file)} failed (${error.code}): ${error.stdout || ""}\n${error.stderr || ""}`,
    );
  }
}
async function control(args) {
  // A Windows PostgreSQL child may retain pipes after pg_ctl exits. Do not wait
  // on inherited output handles; diagnostics are written to postgres.log.
  await new Promise((resolve, reject) => {
    const child = spawn(binary("pg_ctl"), args, {
      windowsHide: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`pg_ctl failed (${code}); inspect postgres.log`)),
    );
  });
}
async function main() {
  if (!fs.existsSync(binary("initdb")))
    throw new Error(
      "PostgreSQL binaries unavailable: set PG_BIN to a directory containing initdb and pg_ctl",
    );
  const port = await new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
  await run(binary("initdb"), [
    "-D",
    data,
    "-U",
    "activ_integration",
    "--auth-local=trust",
    "--auth-host=trust",
    "--encoding=UTF8",
    "--locale=C",
  ]);
  await control([
    "-D",
    data,
    "-l",
    path.join(directory, "postgres.log"),
    "-o",
    `-h 127.0.0.1 -p ${port}`,
    "-w",
    "start",
  ]);
  started = true;
  const connectionString = `postgresql://activ_integration@127.0.0.1:${port}/activ_integration_test`;
  client = new Client({
    host: "127.0.0.1",
    port,
    user: "activ_integration",
    database: "postgres",
  });
  await client.connect();
  await client.query("CREATE DATABASE activ_integration_test");
  await client.end();
  client = new Client({ connectionString });
  await client.connect();
  const env = {
    ...process.env,
    APP_ENV: "production",
    NODE_ENV: "test",
    DATABASE_URL: connectionString,
    DIRECT_URL: connectionString,
    DB_HOST: "127.0.0.1",
    DB_PORT: String(port),
    DB_SSL: "false",
    ACTIV_PG_TEST_URL: connectionString,
    ACTIV_PG_TEST_MARKER: marker,
  };
  const prisma = (args) =>
    run(
      process.execPath,
      [
        "node_modules/prisma/build/index.js",
        ...args,
        "--config",
        "./prisma7.config.ts",
      ],
      env,
    );
  // The repository starts with ALTER TABLE migrations, not an initial baseline.
  // Build a synthetic prior schema, then apply the actual additive email migration.
  let schema = fs
    .readFileSync(path.join(root, "prisma/schema.prisma"), "utf8")
    .replace(
      /model (email_deliveries|google_oauth_credentials|financial_policy_revisions|payment_webhook_events) \{[\s\S]*?\n\}/g,
      "",
    )
    .replace(
      /enum (FinancialPolicyType|FinancialPolicyScope) \{[\s\S]*?\n\}/g,
      "",
    )
    .replace(
      /(model bookings \{[\s\S]*?)^\s*financial_snapshot\s+Json\s+@default\("\{\}"\)\s*$/m,
      "$1",
    )
    .replace(/(model refunds \{[\s\S]*?)^\s*updated_at\s+DateTime\s*$/m, "$1")
    .replace(
      /(model refunds \{[\s\S]*?)^\s*@@index\(\[status, updated_at\]\)\s*$/m,
      "$1",
    )
    .replace(/(enum PaymentStatus \{[\s\S]*?)^\s*PARTIALLY_REFUNDED\s*$/m, "$1")
    .replace(/(enum RefundStatus \{[\s\S]*?)^\s*PROCESSING\s*$/m, "$1")
    .replace(/^\s*payout_limit_paise\s+BigInt\?\s*$/m, "")
    .replace(/^\s*(aadhaar|pan|gst)_pending_review\s+Boolean[^\n]*$/gm, "")
    .replace(/^\s*(captured_at|gateway_settled_at)\s+DateTime\?\s*$/gm, "")
    .replace(/^\s*gateway_settlement_(id|utr|evidence)\s+[^\n]+$/gm, "")
    .replace(/^\s*(discount_funding|partner_funding_bps)\s+[^\n]+$/gm, "")
    .replace(/^\s*account_number_(ciphertext|last4)\s+[^\n]+$/gm, "")
    .replace(
      /^\s*account_number\s+String\?\s*$/m,
      "  account_number              String",
    )
    .replace(/^\s*financial_cutoff_minutes\s+Int[^\n]*$/m, "")
    .replace(
      /(model partner_bank_accounts \{[\s\S]*?)^\s*version\s+Int\s+@default\(1\)\s*$/m,
      "$1",
    )
    .replace(
      /(model partner_bank_accounts \{[\s\S]*?)^\s*beneficiary_approved_at\s+DateTime\?\s*$/m,
      "$1",
    );
  for (const model of ["booking_attempt_allocations", "booking_allocations"]) {
    schema = schema.replace(
      new RegExp(`model ${model} \\{[\\s\\S]*?\\n\\}`, "g"),
      "",
    );
  }
  for (const enumName of ["ChargeModel", "BookingMode", "PricingBasis", "InventoryType"]) {
    schema = schema.replace(
      new RegExp(`enum ${enumName} \\{[\\s\\S]*?\\n\\}`, "g"),
      "",
    );
  }
  const dynamicFields = [
    "resource_quantity", "occurrence_quantity",
    "booking_config_version", "charge_model_snapshot", "pricing_basis_snapshot",
    "booking_attempt_allocations", "booking_allocations",
    "booking_config_defaults", "booking_config_restrictions",
    "booking_config_enabled", "charge_model", "booking_mode", "pricing_basis",
    "inventory_type", "resource_type", "resource_label_singular",
    "resource_label_plural", "resource_count", "min_participants",
    "max_participants", "max_participants_per_resource", "min_resource_quantity",
    "max_resource_quantity", "base_slot_minutes", "duration_increment_minutes",
    "billing_interval_minutes",
  ];
  schema = schema.replace(
    new RegExp(`^\\s*(?:${dynamicFields.join("|")})\\s+[^\\n]+$`, "gm"),
    "",
  );
  for (const model of ["bookings", "booking_attempts"]) {
    for (const field of ["participant_count", "duration_minutes"]) {
      schema = schema.replace(
        new RegExp(`(model ${model} \\{[\\s\\S]*?)^\\s*${field}\\s+[^\\n]+$`, "m"),
        "$1",
      );
    }
  }
  schema = schema
    .replace(
      /^\s*razorpayx_(mode|contact_id|fund_account_id|validation_id|validation_status|validation_result|validated_at)\s+[^\n]+$/gm,
      "",
    )
    .replace(
      /^\s*@@unique\(\[razorpayx_mode, razorpayx_fund_account_id\][^\n]*$/m,
      "",
    );
  for (const model of [
    "FinancialEvent",
    "FinancialJournalEntry",
    "FinancialPosting",
    "VenueFinancialClosing",
    "VenueFinancialClosingEntry",
    "BankingHoliday",
    "SettlementBatch",
    "SettlementAllocation",
    "PayoutAttempt",
    "FinancialWorkerJob",
    "FinancialWorkerHeartbeat",
    "FinancialException",
    "RazorpayXBeneficiary",
  ]) {
    schema = schema.replace(
      new RegExp(`model ${model} \\{[\\s\\S]*?\\n\\}`, "g"),
      "",
    );
  }
  const baseline = path.join(directory, "prior.prisma");
  fs.writeFileSync(baseline, schema);
  const referenceSql = [
    "20261020_booking_reference",
    "20261023_public_references",
    "20261121000000_walk_in_booking_reference",
  ]
    .map((name) =>
      fs.readFileSync(
        path.join(root, "prisma/migrations", name, "migration.sql"),
        "utf8",
      ),
    )
    .join("\n");
  const sequences = referenceSql.match(/CREATE SEQUENCE[^;]+;/g) || [];
  const functions =
    referenceSql.match(/CREATE OR REPLACE FUNCTION[\s\S]*?\$\$;/g) || [];
  await client.query([...sequences, ...functions].join("\n"));
  const diff = await prisma([
    "migrate",
    "diff",
    "--from-empty",
    "--to-schema",
    baseline,
    "--script",
  ]);
  await client.query(diff.stdout);
  console.log(
    "Synthetic prior schema created in the isolated cluster; marking historical migration receipts.",
  );
  const history = fs
    .readdirSync(path.join(root, "prisma/migrations"))
    .filter((name) =>
      fs.existsSync(
        path.join(root, "prisma/migrations", name, "migration.sql"),
      ),
    )
    .sort();
  const additions = [
    "20261029000000_email_deliveries",
    "20261029010000_google_oauth_credentials",
    "20261202090000_financial_policy_engine",
    "20261205120000_financial_worker_ledger_settlements",
    "20261207120000_razorpayx_payouts",
    "20261207180000_financial_remediation",
    "20261208120000_add_partner_policy_scope_enum",
    "20261208121000_add_partner_policy_scope",
    "20261210120000_venue_document_review",
    "20261216120000_dynamic_booking_configuration",
  ];
  for (const name of history.filter((name) => !additions.includes(name))) {
    await prisma(["migrate", "resolve", "--applied", name]);
  }
  await prisma(["migrate", "deploy"]);
  await prisma(["migrate", "status"]);
  await prisma(["migrate", "deploy"]); // Second deploy must be a no-op.
  await client.query(
    "CREATE TABLE activ_integration_guard (marker TEXT NOT NULL)",
  );
  await client.query("INSERT INTO activ_integration_guard VALUES ($1)", [
    marker,
  ]);
  await client.end();
  client = null;
  console.log(
    "Isolated PostgreSQL ready; additive migration applied and repeat deploy verified.",
  );
  if (process.env.ACTIV_USER_POSTGRES_TEST_ROOT) {
    const userRoot = path.resolve(process.env.ACTIV_USER_POSTGRES_TEST_ROOT);
    const userResult = await run(
      process.execPath,
      [
        "node_modules/jest/bin/jest.js",
        "--config",
        "test/postgres/jest.config.cjs",
        "--runInBand",
        "--no-cache",
      ],
      env,
      userRoot,
    );
    process.stdout.write(userResult.stdout);
    process.stderr.write(userResult.stderr);
  }
  const result = await run(
    process.execPath,
    [
      "node_modules/jest/bin/jest.js",
      "--config",
      "test/postgres/jest.config.cjs",
      "--runInBand",
      "--no-cache",
    ],
    env,
  );
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
}
main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (client) await client.end().catch(() => {});
    if (started) {
      try {
        await control(["-D", data, "-m", "fast", "-w", "stop"]);
      } catch {
        console.error(
          "Temporary PostgreSQL shutdown failed; inspect the isolated cluster.",
        );
        process.exitCode = 1;
      }
    }
    // Keep logs/data for inspection. Never delete or stop an existing service.
    console.log(`Temporary cluster files (stopped after tests): ${directory}`);
  });
