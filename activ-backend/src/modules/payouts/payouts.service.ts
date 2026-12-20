import { payoutCsv, ReportDetail } from "./payout-report";
import { renderStatement } from "./transaction-statement";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import PDFDocument = require("pdfkit");
import { PrismaService } from "../../prisma/prisma.service";
import { PayoutQueryDto } from "./dto/payout-query.dto";
import { RecordPayoutDto } from "./dto/record-payout.dto";
import { indiaDateBounds } from "../../common/time/india-time";
import { Prisma } from "../../generated/prisma/client";
import { NotificationType } from "../../common/domain-types";
import { NotificationsService } from "../notifications/notifications.service";

export interface FileExport {
  base64: string;
  filename: string;
  mimeType: string;
}

@Injectable()
export class PayoutsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  private where(partnerId: string, query: PayoutQueryDto) {
    const start = query.startDate
      ? indiaDateBounds(query.startDate).start
      : null;
    const end = query.endDate ? indiaDateBounds(query.endDate).end : null;
    if (start && end && start >= end) {
      throw new BadRequestException("Select a valid date range.");
    }
    return {
      partner_id: partnerId,
      ...(query.status && query.status !== "all"
        ? {
            status: query.status.toUpperCase() as
              | "SUCCESS"
              | "PENDING"
              | "FAILED",
          }
        : {}),
      ...(start || end
        ? {
            payout_date: {
              ...(start ? { gte: start } : {}),
              ...(end ? { lt: end } : {}),
            },
          }
        : {}),
    };
  }

  private map(record: any) {
    const number = record.bank_account?.account_number ?? "";
    return {
      id: record.id,
      reference: record.reference,
      amount: Number(record.amount_paise) / 100,
      status: record.status.toLowerCase(),
      payoutDate: record.payout_date,
      failureReason: record.failure_reason,
      bankName: record.bank_account?.bank_name ?? null,
      accountLast4:
        record.bank_account?.account_number_last4 ??
        (number ? number.slice(-4) : null),
    };
  }

  async statement(partnerId: string, id: string) {
    const query = new PayoutQueryDto();
    query.limit = 1;
    const { items: [row] } = await this.history(partnerId, query, id);
    if (!row) throw new NotFoundException("Payout not found.");

    const gross = row.amount + row.commission;
    return renderStatement({
      status: row.status,
      payoutDate: row.payoutDate,
      isGstRegistered: row.isGstRegistered,
      grossBookingAmount: gross,
      commissionPercent: gross && row.commission ? Number((100 * row.commission / gross).toFixed(2)) : null,
      activCommission: row.commission,
      gstOnCommission: row.commissionGst,
      netReceived: row.creditedAmount,
      amountReceived: row.creditedAmount,
      transactionId: row.reference || row.id,
      payoutId: row.id,
      settlement: [
        ["Payout ID", row.id],
        ["Bookings", String(row.allocatedBookingCount)],
        ["Adjustments", `Rs. ${row.adjustments.toFixed(2)}`],
        ["Status", row.rawStatus],
        ["UTR", row.utr || "-"],
        ["Transaction ID", row.reference || row.id],
      ],
      bank: row.bankName ? {
        accountHolderName: row.accountHolderName,
        ifscCode: row.ifscCode,
        verified: row.bankVerified,
        bankName: row.bankName,
        accountNumber: row.accountLast4 ? `XXXX XXXX ${row.accountLast4}` : "-",
      } : null,
    });
  }

  async history(partnerId: string, query: PayoutQueryDto, payoutId?: string) {
    const page = query.page ?? 1,
      limit = query.limit ?? 20;
    const start = query.startDate
      ? indiaDateBounds(query.startDate).start
      : null;
    const end = query.endDate ? indiaDateBounds(query.endDate).end : null;
    if (start && end && start >= end)
      throw new BadRequestException("Select a valid date range.");
    const rows = await this.prisma.$queryRaw<Array<any>>(Prisma.sql`
      WITH payout_records AS (
        SELECT batch.id, batch.partner_id, 'automated' source,
          COALESCE(attempt.provider_reference, batch.idempotency_key) reference,
          batch.amount_paise, CASE
            WHEN batch.status = 'COMPLETED' THEN 'success'
            WHEN batch.status IN ('FAILED','REVERSED') THEN 'failed'
            ELSE 'pending' END status,
          batch.status raw_status, batch.eligibility_at expected_at,
          batch.hold_reason,
          (SELECT count(DISTINCT allocation.booking_id)::int
            FROM settlement_allocations allocation
            WHERE allocation.batch_id = batch.id AND allocation.recovered_at IS NULL) allocated_booking_count,
          (SELECT CASE WHEN count(DISTINCT allocation.venue_id) = 1 THEN bool_and(
              NULLIF(trim(legal.gst_number), '') IS NOT NULL AND
              NULLIF(trim(legal.gstin_doc_url), '') IS NOT NULL AND
              COALESCE(legal.gst_pending_review, false) = false
            ) ELSE NULL END
            FROM settlement_allocations allocation
            LEFT JOIN partner_venue_legal_documents legal ON legal.venue_id = allocation.venue_id
            WHERE allocation.batch_id = batch.id AND allocation.recovered_at IS NULL) venue_gst_registered,
          (SELECT entry.occurred_at FROM financial_journal_entries entry
            WHERE entry.source_event_key = 'payout-completed:' || attempt.id::text) payout_at,
          (SELECT entry.occurred_at FROM financial_journal_entries entry
            WHERE entry.source_event_key = 'payout-reversed:' || attempt.id::text) reversal_at,
          attempt.provider_reference, attempt.bank_utr, attempt.error failure_reason,
          bank.bank_name, COALESCE(bank.account_number_last4, right(bank.account_number, 4)) account_last4,
          bank.account_holder_name, bank.ifsc_code, bank.status::text bank_status, bank.is_primary bank_is_primary,
          COALESCE((SELECT sum((entry.policy_snapshot #>> '{financial,partnerCommission,amountPaise}')::bigint)
            FROM settlement_allocations allocation
            JOIN financial_journal_entries entry ON entry.id = allocation.journal_entry_id
            WHERE allocation.batch_id = batch.id), 0)::bigint commission_paise,
          COALESCE((SELECT sum((entry.policy_snapshot #>> '{gst,partnerCommission,totalPaise}')::bigint)
            FROM settlement_allocations allocation
            JOIN financial_journal_entries entry ON entry.id = allocation.journal_entry_id
            WHERE allocation.batch_id = batch.id), 0)::bigint commission_gst_paise,
          COALESCE((SELECT sum(allocation.amount_paise)
            FROM settlement_allocations allocation
            JOIN financial_journal_entries entry ON entry.id = allocation.journal_entry_id
            WHERE allocation.batch_id = batch.id
              AND entry.event_type IN ('ENTITLEMENT_ADJUSTED', 'ADJUSTMENT_APPROVED')), 0)::bigint adjustments_paise,
          CASE WHEN batch.status = 'COMPLETED' AND EXISTS (
            SELECT 1 FROM financial_journal_entries entry
            WHERE entry.source_event_key = 'payout-completed:' || attempt.id::text
          ) THEN batch.amount_paise ELSE 0 END::bigint credited_paise
        FROM settlement_batches batch
        JOIN partner_bank_accounts bank ON bank.id = batch.bank_account_id
        LEFT JOIN LATERAL (SELECT * FROM payout_attempts
          WHERE batch_id = batch.id ORDER BY attempt_number DESC LIMIT 1) attempt ON true
        UNION ALL
        SELECT payout.id, payout.partner_id, 'manual', payout.reference,
          payout.amount_paise, CASE payout.status
            WHEN 'SUCCESS' THEN 'success' WHEN 'FAILED' THEN 'failed' ELSE 'pending' END,
          payout.status::text, payout.payout_date, NULL::text, 0, NULL::boolean,
          payout.payout_date, NULL::timestamptz, NULL::text, NULL::text,
          payout.failure_reason, bank.bank_name,
          COALESCE(bank.account_number_last4, right(bank.account_number, 4)),
          bank.account_holder_name, bank.ifsc_code, bank.status::text, bank.is_primary,
          0::bigint, 0::bigint, 0::bigint,
          CASE WHEN payout.status = 'SUCCESS' THEN payout.amount_paise ELSE 0 END::bigint
        FROM partner_payouts payout
        LEFT JOIN partner_bank_accounts bank ON bank.id = payout.bank_account_id
        UNION ALL
        SELECT b.id, v.partner_id, 'booking', b.booking_reference,
          b.total_paise, 'pending', 'PENDING', b.created_at, NULL::text, 0,
          NULL::boolean,
          NULL::timestamptz, NULL::timestamptz, NULL::text, NULL::text, NULL::text,
          bank.bank_name, COALESCE(bank.account_number_last4, right(bank.account_number, 4)),
          bank.account_holder_name, bank.ifsc_code, bank.status::text, bank.is_primary,
          0::bigint, 0::bigint, 0::bigint, 0::bigint
        FROM bookings b
        JOIN slots s ON s.id = b.slot_id
        JOIN facilities f ON f.id = s.facility_id
        JOIN venues v ON v.id = f.venue_id
        LEFT JOIN LATERAL (
          SELECT * FROM partner_bank_accounts pba
          WHERE pba.partner_id = v.partner_id AND pba.status = 'APPROVED'
          ORDER BY pba.is_primary DESC, pba.updated_at DESC
          LIMIT 1
        ) bank ON true
        WHERE v.partner_id = ${partnerId}::uuid
          AND b.status IN ('CONFIRMED', 'COMPLETED')
          AND NOT EXISTS (SELECT 1 FROM partner_payouts pp WHERE pp.reference = b.booking_reference)
          AND NOT EXISTS (SELECT 1 FROM settlement_allocations allocation
            WHERE allocation.booking_id = b.id AND allocation.recovered_at IS NULL)
      )
      SELECT *, count(*) OVER() total_count FROM payout_records
      WHERE partner_id = ${partnerId}::uuid
        ${payoutId ? Prisma.sql`AND id = ${payoutId}::uuid AND source IN ('automated', 'manual')` : Prisma.empty}
        ${start ? Prisma.sql`AND COALESCE(payout_at, expected_at) >= ${start}` : Prisma.empty}
        ${end ? Prisma.sql`AND COALESCE(payout_at, expected_at) < ${end}` : Prisma.empty}
        ${query.status && query.status !== "all" ? Prisma.sql`AND status = ${query.status}` : Prisma.empty}
      ORDER BY COALESCE(payout_at, expected_at) DESC, id DESC
      LIMIT ${limit} OFFSET ${(page - 1) * limit}`);
    const total = Number(rows[0]?.total_count ?? 0);
    return {
      items: rows.map((row) => ({
        id: row.id,
        source: row.source,
        reference: row.reference,
        amount: Number(row.amount_paise) / 100,
        commission: Number(row.commission_paise) / 100,
        commissionGst: Number(row.commission_gst_paise ?? 0) / 100,
        adjustments: Number(row.adjustments_paise) / 100,
        status: row.status,
        rawStatus: row.raw_status,
        holdReason: row.hold_reason,
        allocatedBookingCount: Number(row.allocated_booking_count ?? 0),
        isGstRegistered:
          row.venue_gst_registered == null
            ? null
            : Boolean(row.venue_gst_registered),
        settlementAmount: Number(row.amount_paise) / 100,
        creditedAmount: Number(row.credited_paise ?? 0) / 100,
        expectedSettlementDate: row.expected_at,
        payoutDate: row.payout_at,
        payoutCompletionDate: row.payout_at,
        reversalDate: row.reversal_at,
        providerReference: row.provider_reference,
        utr: row.bank_utr,
        failureReason: row.failure_reason,
        bankName: row.bank_name,
        accountLast4: row.account_last4,
        accountHolderName: row.account_holder_name ?? null,
        ifscCode: row.ifsc_code ?? null,
        bankVerified: row.bank_status === "APPROVED",
        isPrimary: Boolean(row.bank_is_primary),
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async record(dto: RecordPayoutDto) {
    if (
      !(await this.prisma.partners.findUnique({
        where: { id: dto.partnerId },
        select: { id: true },
      }))
    ) {
      throw new NotFoundException("Partner not found");
    }
    if (
      dto.bankAccountId &&
      !(await this.prisma.partner_bank_accounts.findFirst({
        where: {
          id: dto.bankAccountId,
          partner_id: dto.partnerId,
          status: "APPROVED",
        },
      }))
    )
      throw new BadRequestException(
        "Select an approved bank account belonging to this partner.",
      );
    const reference = dto.reference.trim();
    if (!reference)
      throw new BadRequestException("A payout reference is required.");
    const paise = Math.round(dto.amount * 100);
    if (!Number.isSafeInteger(paise) || paise <= 0)
      throw new BadRequestException("Invalid payout amount.");
    try {
      const record = await this.prisma.partner_payouts.create({
        data: {
          id: randomUUID(),
          partner_id: dto.partnerId,
          bank_account_id: dto.bankAccountId,
          reference,
          amount_paise: BigInt(paise),
          status: dto.status.toUpperCase() as "SUCCESS" | "PENDING" | "FAILED",
          payout_date: new Date(dto.payoutDate),
          updated_at: new Date(),
          failure_reason: dto.status === "failed" ? dto.failureReason : null,
        },
        include: { bank_account: true },
      });
      const notificationType = record.status === "SUCCESS"
        ? NotificationType.PAYOUT_PROCESSED
        : record.status === "FAILED"
          ? NotificationType.PAYOUT_FAILED
          : NotificationType.PAYOUT_INITIATED;
      const title = record.status === "SUCCESS"
        ? "Payout completed"
        : record.status === "FAILED"
          ? "Payout failed"
          : "Payout initiated";
      const statusMessage = record.status === "SUCCESS"
        ? "has been credited"
        : record.status === "FAILED"
          ? "could not be processed"
          : "is being processed";
      await this.notificationsService?.notify(
        dto.partnerId,
        notificationType,
        title,
        `Your payout of ₹${dto.amount.toFixed(2)} ${statusMessage}.${record.failure_reason ? ` Reason: ${record.failure_reason}` : ""}`,
        { payoutId: record.id, status: record.status },
      );
      return this.map(record);
    } catch (error) {
      if (error.code === "P2002")
        throw new BadRequestException(
          "This payout reference has already been recorded.",
        );
      throw error;
    }
  }

  async generateExport(
    partnerId: string,
    query: PayoutQueryDto,
  ): Promise<FileExport> {
    const result = await this.history(partnerId, {
      ...query,
      page: 1,
      limit: 10000,
    });
    if (result.total > 10000)
      throw new BadRequestException(
        "Select a smaller date range to export up to 10,000 payouts.",
      );
    const rows = result.items;
    const format = query.format ?? "pdf";
    let buffer: Buffer;
    if (format === "csv") {
      const selected = rows.map(({ id, source, reference }) => ({ id, source, reference }));
      const details = await this.prisma.$queryRaw<ReportDetail[]>(Prisma.sql`
        WITH selected AS (
          SELECT * FROM jsonb_to_recordset(${JSON.stringify(selected)}::jsonb)
            AS p(id uuid, source text, reference text)
        ), links AS (
          SELECT p.id, a.booking_id, a.venue_id, sum(a.amount_paise)::bigint allocated
          FROM selected p JOIN settlement_allocations a ON a.batch_id = p.id
          WHERE p.source = 'automated' AND a.recovered_at IS NULL
          GROUP BY p.id, a.booking_id, a.venue_id
          UNION ALL
          SELECT id, id, NULL::uuid, NULL::bigint FROM selected WHERE source = 'booking'
          UNION ALL
          SELECT p.id, b.id, NULL::uuid, NULL::bigint FROM selected p
          JOIN bookings b ON b.booking_reference = p.reference WHERE p.source = 'manual'
        )
        SELECT l.id, l.allocated, v.public_reference venue, v.name venue_name,
          legal.gst_number, v.commission_percent, b.booking_reference, b.created_at,
          b.total_paise, b.financial_snapshot, u.name customer, act.name activity,
          COALESCE((SELECT sum(r.amount_paise)::bigint FROM refunds r
            WHERE r.booking_id = b.id AND r.status = 'PROCESSED'),
            CASE WHEN payment.status = 'REFUNDED' THEN b.total_paise END) refunded,
          COALESCE(payment.provider_payment_id, payment.provider_order_id) transaction_id
        FROM links l
        LEFT JOIN bookings b ON b.id = l.booking_id
        LEFT JOIN LATERAL (
          SELECT pay.status, pay.provider_payment_id, pay.provider_order_id FROM payments pay
          WHERE pay.booking_id = b.id
          ORDER BY (pay.status IN ('CAPTURED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'REFUND_PENDING')) DESC,
            pay.updated_at DESC LIMIT 1
        ) payment ON true
        LEFT JOIN slots s ON s.id = b.slot_id
        LEFT JOIN facilities f ON f.id = s.facility_id
        JOIN venues v ON v.id = COALESCE(f.venue_id, l.venue_id) AND v.partner_id = ${partnerId}::uuid
        LEFT JOIN partner_venue_legal_documents legal ON legal.venue_id = v.id
        LEFT JOIN users u ON u.id = b.user_id
        LEFT JOIN activities act ON act.id = f.activity_id
        ORDER BY b.created_at, b.id LIMIT 10001`);
      if (details.length > 10000)
        throw new BadRequestException("Select a smaller date range to export up to 10,000 bookings.");
      const [profile, admin] = await Promise.all([
        this.prisma.partner_business_profiles.findUnique({
          where: { partner_id: partnerId },
          select: { owner_name: true, phone_e164: true, email: true },
        }),
        this.prisma.partner_users.findFirst({
          where: { partner_id: partnerId, role: "PARTNER_ADMIN" },
          select: { users: { select: { name: true, phone_e164: true, email: true } } },
        }),
      ]);
      buffer = payoutCsv(query, rows, details, {
        owner: profile?.owner_name || admin?.users.name,
        phone: profile?.phone_e164 || admin?.users.phone_e164,
        email: profile?.email || admin?.users.email,
      });
    } else {
      const values = rows.map((row) => [
        new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata" }).format(
          row.payoutDate ?? row.expectedSettlementDate,
        ),
        row.reference,
        row.bankName ?? "",
        row.accountLast4 ?? "",
        row.amount.toFixed(2),
        row.status,
        row.failureReason ?? "",
      ]);
      buffer = await this.pdf(query, rows, values);
    }
    return {
      base64: buffer.toString("base64"),
      filename: `activ-payouts-${query.startDate ?? "all"}-${query.endDate ?? "all"}.${format}`,
      mimeType: format === "csv" ? "text/csv" : "application/pdf",
    };
  }

  private pdf(
    query: PayoutQueryDto,
    rows: ReturnType<PayoutsService["map"]>[],
    values: string[][],
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: "A4", margin: 40 });
      const chunks: Buffer[] = [];
      doc.on("data", (chunk: Buffer) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);
      doc.font("Helvetica-Bold").fontSize(22).text("ACTIV Payout History");
      doc
        .moveDown()
        .font("Helvetica")
        .fontSize(11)
        .text(
          `Period: ${query.startDate ?? "All dates"} - ${query.endDate ?? "All dates"}`,
        );
      doc.text(`Status: ${query.status ?? "all"} | Records: ${rows.length}`);
      const successful = rows
        .filter((row) => row.status === "success")
        .reduce((sum, row) => sum + row.amount, 0);
      doc.text(`Successful payouts: INR ${successful.toFixed(2)}`).moveDown();
      if (!rows.length) doc.text("No payout records found");
      for (const [i, row] of rows.entries()) {
        const lines = [
          values[i][0],
          row.reference,
          `INR ${row.amount.toFixed(2)} | ${row.status}`,
          row.bankName ?? "",
          row.accountLast4 ? `Account ending ${row.accountLast4}` : "",
          row.failureReason ?? "",
        ]
          .filter(Boolean)
          .join("\n");
        const height = doc.heightOfString(lines, { width: 515 }) + 20;
        if (doc.y + height > doc.page.height - 40) doc.addPage();
        doc
          .font("Helvetica")
          .fontSize(11)
          .text(lines, { width: 515 })
          .moveDown();
      }
      doc.end();
    });
  }
}
