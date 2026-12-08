// Explicit operational backfill. It is never run by build, startup or migrations.
require('ts-node/register/transpile-only');
const { Client } = require('pg');
const { encryptBankAccountNumber } = require('../src/common/security/bank-data-crypto');

async function main() {
  const dryRun = process.env.BANK_DATA_BACKFILL_DRY_RUN !== 'false';
  if (!dryRun && process.env.ALLOW_BANK_DATA_BACKFILL !== 'true') {
    throw new Error('Set ALLOW_BANK_DATA_BACKFILL=true only for an approved maintenance run.');
  }
  const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
  const encryptionKey = process.env.BANK_DATA_ENCRYPTION_KEY;
  if (!connectionString || (!dryRun && !encryptionKey)) throw new Error('DIRECT_URL/DATABASE_URL and BANK_DATA_ENCRYPTION_KEY are required.');
  const client = new Client({ connectionString, connectionTimeoutMillis: 10000 });
  await client.connect();
  try {
    if (dryRun) {
      const count = (await client.query(`SELECT count(*)::int AS count FROM partner_bank_accounts
        WHERE account_number IS NOT NULL AND account_number_ciphertext IS NULL`)).rows[0].count;
      console.log(`Dry run: ${count} bank account record(s) require encryption.`);
      return;
    }
    const rows = (await client.query(`SELECT id, account_number FROM partner_bank_accounts
      WHERE account_number IS NOT NULL AND account_number_ciphertext IS NULL
      ORDER BY id`)).rows;
    let updated = 0;
    for (const row of rows) {
      const ciphertext = encryptBankAccountNumber(row.account_number, encryptionKey);
      const result = await client.query(`UPDATE partner_bank_accounts
        SET account_number = NULL, account_number_ciphertext = $1,
          account_number_last4 = right($2, 4), updated_at = now()
        WHERE id = $3 AND account_number = $2 AND account_number_ciphertext IS NULL`,
      [ciphertext, row.account_number, row.id]);
      updated += result.rowCount;
    }
    console.log(`Encrypted ${updated} bank account record(s).`);
  } finally {
    await client.end();
  }
}

if (require.main === module) main().catch(() => {
  console.error('Bank encryption backfill failed; no bank data or connection details were printed.');
  process.exitCode = 1;
});
