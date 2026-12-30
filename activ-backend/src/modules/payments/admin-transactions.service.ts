import { Injectable, Optional } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client";
import { IsEnum, IsOptional } from "class-validator";
import { PaginationDto } from "../../common/dto/pagination.dto";
import { CACHE_TTL_SECONDS } from "../../common/redis/redis-cache.keys";
import { RedisCacheService } from "../../common/redis/redis-cache.service";
import { PrismaService } from "../../prisma/prisma.service";
import { computeBookingCommission } from "../commission/booking-commission";

export enum TransactionView {
  Payments = "payments",
  Refunds = "refunds",
  Commissions = "commissions",
  Payouts = "payouts",
}

export class AdminTransactionsQuery extends PaginationDto {
  @IsOptional()
  @IsEnum(TransactionView)
  view: TransactionView = TransactionView.Payments;
}

const bookingSelect = {
  booking_reference: true,
  total_paise: true,
  financial_snapshot: true,
  users: { select: { id: true, name: true } },
  slots: {
    select: {
      facilities: {
        select: {
          venues: {
            select: {
              id: true,
              name: true,
              commission_percent: true,
              partners: { select: { legal_name: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.bookingsSelect;

type Booking = Prisma.bookingsGetPayload<{ select: typeof bookingSelect }>;

function bookingDetails(booking: Booking) {
  const venue = (booking as any).slots.facilities.venues;
  return {
    bookingReference: booking.booking_reference,
    customer: booking.users.name || booking.users.id,
    venueId: venue.id,
    venueName: venue.name,
    partner: venue.partners.legal_name,
  };
}

@Injectable()
export class AdminTransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  async list(query: AdminTransactionsQuery) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 10, 100);
    const fetcher = async () => {
      const pagination = { skip: (page - 1) * limit, take: limit };
      const result = await this.findRecords(query.view, pagination);
      return {
        ...result,
        page,
        limit,
        totalPages: Math.ceil(result.total / limit),
      };
    };
    if (!this.cache) return fetcher();
    return this.cache.getOrSet(
      this.cache.keys.adminTransactions({ view: query.view, page, limit }),
      CACHE_TTL_SECONDS.ADMIN_LISTS,
      fetcher,
      ["admin:transactions"],
    );
  }

  private async findRecords(
    view: TransactionView,
    pagination: { skip: number; take: number },
  ) {
    if (view === TransactionView.Payouts) {
      const [payouts, totals] = await Promise.all([
        this.prisma.$queryRaw<Array<any>>`
          WITH records AS (
            SELECT batch.id, COALESCE(attempt.provider_reference, batch.idempotency_key) reference,
              batch.amount_paise, batch.gross_entitlement_paise, batch.tds_rate_bps,
              batch.tds_paise, batch.net_payout_paise, batch.status, batch.eligibility_at date,
              partner.legal_name partner, 'automated' source, attempt.bank_utr utr,
              attempt.error failure_reason, bank.bank_name,
              COALESCE(bank.account_number_last4, right(bank.account_number, 4)) account_last4,
              batch.eligibility_at expected_date,
              (SELECT MIN(entry.occurred_at) FROM financial_journal_entries entry
                WHERE entry.source_event_key IN (
                  'payout_completed:' || attempt.id::text,
                  'payout-completed:' || attempt.id::text
                )
                OR entry.source_event_key LIKE 'payout_completed:' || attempt.id::text || ':%'
                OR entry.source_event_key LIKE 'payout-completed:' || attempt.id::text || ':%') completion_date,
              (SELECT MIN(entry.occurred_at) FROM financial_journal_entries entry
                WHERE entry.source_event_key IN (
                  'payout_reversed:' || attempt.id::text,
                  'payout-reversed:' || attempt.id::text
                )
                OR entry.source_event_key LIKE 'payout_reversed:' || attempt.id::text || ':%'
                OR entry.source_event_key LIKE 'payout-reversed:' || attempt.id::text || ':%') reversal_date,
              COALESCE((SELECT sum(allocation.amount_paise)
                FROM settlement_allocations allocation
                JOIN financial_journal_entries entry ON entry.id = allocation.journal_entry_id
                WHERE allocation.batch_id = batch.id
                  AND entry.event_type IN ('ENTITLEMENT_ADJUSTED', 'ADJUSTMENT_APPROVED')), 0)::bigint adjustments_paise
            FROM settlement_batches batch JOIN partners partner ON partner.id = batch.partner_id
            JOIN partner_bank_accounts bank ON bank.id = batch.bank_account_id
            LEFT JOIN LATERAL (SELECT * FROM payout_attempts WHERE batch_id = batch.id
              ORDER BY attempt_number DESC LIMIT 1) attempt ON true
            UNION ALL
            SELECT payout.id, payout.reference, payout.amount_paise, NULL::bigint, NULL::int,
              NULL::bigint, NULL::bigint, payout.status::text,
              payout.payout_date, partner.legal_name, 'manual', NULL, payout.failure_reason,
              bank.bank_name, COALESCE(bank.account_number_last4, right(bank.account_number, 4)),
              payout.payout_date, CASE WHEN payout.status = 'SUCCESS' THEN payout.payout_date END,
              NULL::timestamptz, 0::bigint
            FROM partner_payouts payout JOIN partners partner ON partner.id = payout.partner_id
            LEFT JOIN partner_bank_accounts bank ON bank.id = payout.bank_account_id
          ) SELECT * FROM records ORDER BY date DESC, id DESC
          LIMIT ${pagination.take} OFFSET ${pagination.skip}`,
        this.prisma.$queryRaw<Array<{ total: bigint }>>`
          SELECT ((SELECT count(*) FROM settlement_batches) +
            (SELECT count(*) FROM partner_payouts))::bigint total`,
      ]);
      return {
        total: Number(totals[0]?.total ?? 0),
        items: payouts.map((payout) => ({
          id: payout.id,
          reference: payout.reference,
          amount: Number(payout.amount_paise) / 100,
          grossEntitlement: payout.gross_entitlement_paise == null ? null : Number(payout.gross_entitlement_paise) / 100,
          tdsRateBps: payout.tds_rate_bps == null ? null : Number(payout.tds_rate_bps),
          tdsAmount: payout.tds_paise == null ? null : Number(payout.tds_paise) / 100,
          netPayout: payout.net_payout_paise == null ? null : Number(payout.net_payout_paise) / 100,
          currency: "INR",
          status: payout.status,
          date: payout.date,
          partner: payout.partner,
          source: payout.source,
          utr: payout.utr,
          failureReason: payout.failure_reason,
          bankName: payout.bank_name,
          accountLast4: payout.account_last4,
          expectedSettlementDate: payout.expected_date,
          payoutCompletionDate: payout.completion_date,
          reversalDate: payout.reversal_date,
          adjustments: Number(payout.adjustments_paise) / 100,
        })),
      };
    }

    if (view === TransactionView.Refunds) {
      const [refunds, total] = await Promise.all([
        this.prisma.refunds.findMany({
          ...pagination,
          orderBy: [{ created_at: "desc" }, { id: "desc" }],
          select: {
            id: true,
            provider_ref: true,
            amount_paise: true,
            status: true,
            created_at: true,
            payments: { select: { currency: true, provider: true } },
            bookings: { select: bookingSelect },
          },
        }),
        this.prisma.refunds.count(),
      ]);
      return {
        total,
        items: refunds.map((refund) => ({
          ...bookingDetails(refund.bookings),
          id: refund.id,
          reference: refund.provider_ref ?? refund.id,
          amount: Number(refund.amount_paise) / 100,
          currency: refund.payments.currency ?? "INR",
          provider: refund.payments.provider,
          status: refund.status,
          date: refund.created_at,
        })),
      };
    }

    const showCommission = view === TransactionView.Commissions;
    const where: Prisma.paymentsWhereInput = showCommission
      ? {
          status: {
            in: [
              "CAPTURED",
              "REFUND_PENDING",
              "PARTIALLY_REFUNDED",
              "REFUNDED",
            ],
          },
        }
      : {};
    const [payments, total] = await Promise.all([
      this.prisma.payments.findMany({
        ...pagination,
        where,
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
        select: {
          id: true,
          provider: true,
          provider_order_id: true,
          provider_payment_id: true,
          amount_paise: true,
          currency: true,
          status: true,
          created_at: true,
          bookings: { select: bookingSelect },
        },
      }),
      this.prisma.payments.count({ where }),
    ]);
    return {
      total,
      items: payments.map((payment) => ({
        ...bookingDetails(payment.bookings),
        id: payment.id,
        reference:
          payment.provider_payment_id ??
          payment.provider_order_id ??
          payment.id,
        amount: Number(payment.amount_paise) / 100,
        currency: payment.currency ?? "INR",
        status: payment.status,
        provider: payment.provider,
        date: payment.created_at,
        ...(showCommission
          ? {
              commission: computeBookingCommission(
                Number(payment.bookings.total_paise) / 100,
                Number(
                  (payment.bookings as any).slots.facilities.venues.commission_percent,
                ),
                payment.bookings.financial_snapshot,
              ),
            }
          : {}),
      })),
    };
  }
}
