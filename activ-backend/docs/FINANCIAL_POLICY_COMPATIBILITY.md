# Financial policy compatibility review

Read-only review performed 2026-12-02. No live data was changed.

## Decision

Do not copy either legacy source into `financial_policy_revisions` automatically.

- The six `partner_city_commissions` rows contain test/invalid locations and extreme rates (0% and 100%). They are not approved production policy evidence.
- All 25 venues contain a copied `commission_percent`, but the column has no source revision, effective timestamp, actor, or proof that the value is still intended.
- The new migration therefore creates only the two requested, configurable 200 bps global defaults. Legacy rows remain readable for a manual approval exercise.
- A 0 bps revision is valid in the new engine. Absence of a city/venue revision means inheritance; `NULL` is never converted to zero.

## Phase 2.2 legacy route control

The legacy `/commissions` mutation routes are controlled-deprecation endpoints.
POST, PATCH, and DELETE return `410 Gone` and do not write
`partner_city_commissions`. This prevents an administrator or stale client from
receiving a successful response while leaving the canonical booking resolver
unchanged. New policy writes must use `POST /financial-policies`.

The legacy public city lookup reads only active canonical CITY and GLOBAL
`financial_policy_revisions`. It no longer reads legacy city rows, ignores zero
rates, or invents a 5% fallback. If no canonical policy exists it returns an
unavailable response, preserving the distinction between an explicit 0% policy
and missing configuration.

Legacy rows are retained for reconciliation only. They are not migrated,
deleted, or treated as booking authority in this phase.

## Existing legacy rules

| ID | City | State | Rate | Assessment |
|---|---|---|---:|---|
| `c7666ee8-9073-4871-b8b0-0e2a3c264b20` | _(default)_ | _(none)_ | 0% | Do not import; conflicts with requested 2% initial global default |
| `f66bd874-7979-4c70-a4d6-f388b17f085a` | bamboo flat | andaman and nicobar islands | 0% | Manual approval required |
| `e609f14f-416e-406a-b21b-0982959fd492` | delhi | delhi | 100% | Reject pending business review |
| `11d94107-e7ef-460c-8863-17b5a5149026` | indore | madhya pradesh | 0% | Manual approval required; copied venue values disagree |
| `1aef8e3b-da49-4d63-bc93-97bebf1922af` | mjhtgfdfgthmn | _(none)_ | 100% | Invalid/test location; reject |
| `9373fb48-92f7-4496-97ab-36891d808083` | new delhi | delhi | 100% | Reject pending business review |

## Existing venue copies

Each row is deliberately marked `REVIEW`, not converted into a policy revision.

| Venue ID | Venue | City | Copied rate | Decision |
|---|---|---|---:|---|
| `48c9eb70-45ba-4b25-aaf7-db73207ec6a8` | askja | Ajmer | 10% | REVIEW |
| `edf29e87-f844-44d8-b3cc-7a4f039480dc` | avenue one | Ajmer | 10% | REVIEW |
| `447cb880-3e99-42bc-b4bc-a8b683432f80` | Avenue one | Ajmer | 10% | REVIEW |
| `571acd47-bc49-4666-9827-458014b40d21` | Avita | Ajmer | 10% | REVIEW |
| `30722640-e2e6-439f-b662-e16da48611d7` | Higness Turff | Ajmer | 10% | REVIEW |
| `21a3826e-c772-4696-9faa-e10118e683c1` | Skyhilss | Ajmer | 10% | REVIEW |
| `ed852adc-5f74-4f87-bb23-62a1d8bd6408` | Spartan club | Ajmer | 10% | REVIEW |
| `c3cd6fa7-fc30-4473-94d0-55141685c0dd` | Kickstart club | Dumna | 10% | REVIEW |
| `d95b0c12-e764-42a6-ae9b-067d5bd633bc` | Kickstart club | Dumna | 10% | REVIEW |
| `4d8810fc-e6ab-4221-9e32-a405f4d5ddfa` | career craft | Indore | 5% | REVIEW |
| `b35f2b33-8a2d-48c2-9839-5ccf9a8e85cb` | Career Craft | Indore | 5% | REVIEW |
| `cda4dddb-702b-4a16-b13a-4cf9ebb14eb8` | cbgxxvc | Indore | 5% | REVIEW |
| `951ce343-0fc6-42d0-9545-29f0773535ec` | cbgxxvc | Indore | 5% | REVIEW |
| `17d5a083-7dc8-4084-8b6e-fecb0446e9ed` | cbgxxvc | Indore | 5% | REVIEW |
| `00da85b7-4873-428f-a194-f775f084244a` | cbgxxvc | Indore | 5% | REVIEW |
| `452c90a7-5876-48a8-8435-d96a340d0fee` | cbgxxvc | Indore | 5% | REVIEW |
| `553585d5-e9d6-4606-9a58-0d491823954c` | cbgxxvc | Indore | 5% | REVIEW |
| `ce8615fd-a783-4322-b5e2-4047cbc8e404` | elite empire | Indore | 5% | REVIEW |
| `e175f51b-919a-4c11-834b-5921c296208d` | fdfgfb | Indore | 5% | REVIEW |
| `f1a4a3a6-0763-4be8-9287-c08f2702f405` | Seemant's Gym | Indore | 10% | REVIEW |
| `6f87a947-b027-4961-9a6a-865fbd218f28` | Test venue | Indore | 5% | REVIEW |
| `fc12022d-4a61-473e-b3d9-4743b5fcc5ce` | Test venue | Indore | 5% | REVIEW |
| `2b1a4c5d-db26-42d2-b32d-16c84afa18b4` | Bsjsjsgeye | Jhansi | 10% | REVIEW |
| `df7701fd-4e1e-46e3-894b-b60e77bcef27` | Spark sports hub | Mussoorie | 10% | REVIEW |
| `f19f8c7d-b7c4-4233-9586-93e1e941d1ce` | Sky sports hubbbbbb | Wadgaon | 10% | REVIEW |

## Production sequence

1. Back up the database and run the migration in staging with `npx prisma migrate deploy --config ./prisma7.config.ts` from `activ-partner/activ-backend`.
2. Confirm exactly two global revision rows exist and resolve to 200 bps for both policy types.
3. Exercise quote, payment, webhook, cancellation, refund, admin preview, and history tests against a disposable staging database.
4. Have finance approve any city or venue override from the tables above. Enter approved values through the Financial Policies admin page so actor, reason, version, and effective time are recorded.
5. Deploy the user backend before exposing checkout. Keep partner normalized payment writes disabled until their provider-verification path is separately enabled and monitored.
6. Do not drop `partner_city_commissions` or `venues.commission_percent` in this phase. Remove them only after a later read-traffic audit confirms no legacy consumer remains.

Rollback before checkout traffic can drop the two new tables/columns and enum values only by restoring the pre-migration backup. After version-2 quotes or bookings exist, use a forward fix; do not destructively roll back immutable snapshots.
