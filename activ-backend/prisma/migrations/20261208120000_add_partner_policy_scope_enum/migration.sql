-- Forward-only: commit the enum value before a later migration uses it.
ALTER TYPE "FinancialPolicyScope" ADD VALUE IF NOT EXISTS 'PARTNER' AFTER 'CITY';
