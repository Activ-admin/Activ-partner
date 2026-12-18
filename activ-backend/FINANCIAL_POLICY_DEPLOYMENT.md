# Financial policy deployment controls

`FINANCIAL_PARTNER_POLICY_SCOPE_APPROVED` must be deployed with the same exact
value to the Partner Backend and User Backend. Missing or `false` disables
partner-specific precedence. Only the exact string `true` enables it for future
quotes. Malformed values fail startup. Keep it `false` until business approval,
and restart both APIs together for an approved change.

`FINANCIAL_POLICY_MAX_RATE_BPS` is owned by the Partner Backend. When absent it
uses the existing 10000-basis-point database ceiling. Malformed, fractional,
negative, or above-ceiling values fail startup. A lower commercial limit must
be selected separately by the business; this implementation does not choose
one.

Neither setting changes frozen booking snapshots, existing ledger entries,
settlement allocations, or held batches.
