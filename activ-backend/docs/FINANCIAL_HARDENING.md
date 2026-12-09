# Financial hardening operational notes

## Isolated PostgreSQL verification

Run `npm run test:postgres` from `activ-backend`. The script creates a new loopback-only PostgreSQL cluster in the operating-system temporary directory, generates synthetic credentials, applies the real migrations twice, runs the integration suite, and stops that cluster. It rejects external hosts and never reads an application database URL.

Set `PG_BIN` only when PostgreSQL 16 binaries are not in the script's default location, for example:

```sh
PG_BIN=/opt/homebrew/opt/postgresql@16/bin npm run test:postgres
```

Never point this suite at staging or production. Temporary stopped cluster files are retained at the path printed by the command for inspection.

## Discount funding compatibility

Existing version-2 financial snapshots intentionally retain `discountFunding: "UNCLASSIFIED"`; no historical records are reclassified and no legacy report is imported into a ledger. A future settlement implementation should introduce an explicit immutable funding source (`PLATFORM`, `PARTNER`, or a split with integer paise allocations). Until then, any future settlement-eligibility gate must reject `UNCLASSIFIED` instead of guessing who funded the discount.

This phase does not implement a ledger, settlement execution, T+2 scheduling, RazorpayX, or Razorpay Route.
