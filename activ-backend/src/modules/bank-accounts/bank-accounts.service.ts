import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
  Optional,
  ConflictException,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import { PrismaService } from "../../prisma/prisma.service";
import { BankAccountStatus, NotificationType } from "../../common/domain-types";
import { SubmitBankAccountDto } from "./dto/submit-bank-account.dto";
import { ReviewBankAccountDto } from "./dto/review-bank-account.dto";
import { PaginationDto } from "../../common/dto/pagination.dto";
import { AdminNotificationsService } from "../admin-notifications/admin-notifications.service";
import { NotificationsService } from "../notifications/notifications.service";
import { AdminNotificationType } from "../../common/domain-types";
import { PartnerEmailService } from "../mail/partner-email.service";
import { ConfigService } from "@nestjs/config";
import { decryptBankAccountNumber, encryptBankAccountNumber } from "../../common/security/bank-data-crypto";
import {
  normalizeBankAccountType,
  validateRazorpaySettlementEligibility,
} from "./razorpay-settlement-eligibility";

@Injectable()
export class BankAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adminNotificationsService: AdminNotificationsService,
    private readonly partnerEmailService?: PartnerEmailService,
    private readonly config?: ConfigService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  private last4(record: any): string {
    return (
      record.account_number_last4 ?? record.account_number?.slice(-4) ?? ""
    );
  }

  private savedNumber(record: { account_number: string | null; account_number_ciphertext: string | null }) {
    if (!record.account_number_ciphertext) return record.account_number;
    try {
      return decryptBankAccountNumber(record.account_number_ciphertext, [
        this.config?.get<string>("BANK_DATA_ENCRYPTION_KEY"),
        this.config?.get<string>("BANK_DATA_ENCRYPTION_KEY_PREVIOUS"),
      ]);
    } catch {
      throw new ServiceUnavailableException("The saved account number could not be decrypted.");
    }
  }

  private async protectedAccountNumber(partnerId: string, input: string, excludeId?: string) {
    const value = input.trim();
    const last4 = value.slice(-4);
    const candidates = await this.prisma.partner_bank_accounts.findMany({
      where: {
        partner_id: partnerId,
        ...(excludeId ? { id: { not: excludeId } } : {}),
        OR: [{ account_number_last4: last4 }, { account_number_last4: null }],
      },
      select: { account_number: true, account_number_ciphertext: true },
    });
    if (candidates.some(record => this.savedNumber(record)?.trim() === value)) {
      throw new BadRequestException("This bank account number is already added.");
    }

    return {
      account_number: null,
      account_number_ciphertext: encryptBankAccountNumber(
        value,
        this.config?.get<string>("BANK_DATA_ENCRYPTION_KEY"),
      ),
      account_number_last4: last4,
    };
  }

  async lookupIfsc(value: string) {
    const code = value.trim().toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) {
      throw new BadRequestException("Invalid IFSC code");
    }
    try {
      const response = await fetch(`https://ifsc.razorpay.com/${code}`);
      if (response.status === 404)
        throw new BadRequestException("Invalid IFSC code");
      if (!response.ok)
        throw new Error(`Razorpay IFSC lookup failed: ${response.status}`);
      const data = (await response.json()) as Record<string, unknown>;
      if (data.NEFT === false && data.RTGS === false && data.IMPS === false) {
        throw new BadRequestException(
          "This bank branch does not support electronic settlements (NEFT/RTGS/IMPS). Please provide an IFSC for a settlement-enabled branch.",
        );
      }
      return {
        ifsc: code,
        bank: String(data.BANK ?? ""),
        branch: String(data.BRANCH ?? ""),
        address: String(data.ADDRESS ?? ""),
        city: String(data.CITY ?? ""),
        state: String(data.STATE ?? ""),
        neft: data.NEFT !== false,
        rtgs: data.RTGS !== false,
        imps: data.IMPS !== false,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException(
        "IFSC verification service is temporarily unavailable",
      );
    }
  }

  private map(
    record: any,
    reviewedByName: string | null = null,
    exposeCheque = false,
  ) {
    const owner = record.partners?.partner_users?.[0]?.users;
    const names = (owner?.name || "").trim().split(/\s+/);
    return {
      id: record.id,
      partnerId: record.partner_id,
      accountHolderName: record.account_holder_name,
      bankName: record.bank_name,
      accountNumber: `XXXX XXXX ${this.last4(record)}`,
      accountNumberLast4: this.last4(record),
      ifscCode: record.ifsc_code,
      accountType: record.account_type,
      branchName: record.branch_name,
      cancelledChequeUrl: exposeCheque ? record.cancelled_cheque_url : null,
      status: record.status.toLowerCase(),
      isPrimary: record.is_primary,
      rejectionReason: record.rejection_reason,
      reviewedBy: record.reviewed_by,
      reviewedAt: record.reviewed_at,
      reviewedByName,
      hasSeenVerifiedScreen: record.has_seen_verified_screen,
      createdAt: record.created_at,
      updatedAt: record.updated_at,
      ...(record.partners
        ? {
            partner: {
              id: record.partners.id,
              businessName:
                record.partners.partner_business_profiles?.business_name ??
                record.partners.legal_name,
              firstName: names[0] || null,
              lastName: names.slice(1).join(" ") || null,
              email:
                owner?.email ??
                record.partners.partner_business_profiles?.email,
              phone:
                owner?.phone_e164 ??
                record.partners.partner_business_profiles?.phone_e164,
            },
          }
        : {}),
    };
  }

  async assertPartnerExists(partnerId: string) {
    const partner = await this.prisma.partners.findUnique({
      where: { id: partnerId }, select: { id: true },
    });
    if (!partner) throw new NotFoundException("Partner not found");
  }

  async submit(
    partnerId: string,
    dto: SubmitBankAccountDto,
    cancelledCheque?: string | (() => Promise<string | undefined>),
    adminId?: string,
  ) {
    const ifscData = await this.lookupIfsc(dto.ifscCode);
    validateRazorpaySettlementEligibility({
      accountNumber: dto.accountNumber,
      accountType: dto.accountType,
      ifscData,
    });
    const normalizedAccountType = normalizeBankAccountType(dto.accountType);
    const existing = await this.prisma.partner_bank_accounts.findFirst({
      where: { partner_id: partnerId, status: "UNDER_REVIEW" },
    });
    if (existing)
      throw new BadRequestException(
        "You already have a bank account submission under review. Please wait for admin approval.",
      );
    const cancelledChequeUrl = typeof cancelledCheque === "function"
      ? await cancelledCheque()
      : cancelledCheque;
    if (!cancelledChequeUrl)
      throw new BadRequestException("Please upload a cancelled cheque.");
    try {
      const data = {
        id: randomUUID(),
        partner_id: partnerId,
        account_holder_name: dto.accountHolderName.trim(),
        bank_name: dto.bankName.trim(),
        ...(await this.protectedAccountNumber(partnerId, dto.accountNumber)),
        ifsc_code: dto.ifscCode,
        account_type: normalizedAccountType,
        branch_name: dto.branchName?.trim() || null,
        cancelled_cheque_url: cancelledChequeUrl,
        status: "UNDER_REVIEW" as const,
        updated_at: new Date(),
      };
      const record = adminId
        ? await this.prisma.$transaction(async (tx) => {
          const account = await tx.partner_bank_accounts.create({ data });
          await tx.audit_events.create({
            data: {
              id: randomUUID(),
              actor_id: adminId,
              action: "BANK_ACCOUNT_SUBMITTED_BY_ADMIN",
              entity_type: "PARTNER_BANK_ACCOUNT",
              entity_id: account.id,
              after_json: { partnerId, status: account.status },
            },
          });
          return account;
        })
        : await this.prisma.partner_bank_accounts.create({ data });
      await this.adminNotificationsService.notify(
        AdminNotificationType.BANK_ACCOUNT_SUBMITTED,
        "Bank account submitted",
        adminId ? "An admin submitted bank account details for a partner." : "A partner submitted bank account details for review.",
        { partnerId, bankAccountId: record.id },
      );
      await this.partnerEmailService?.send(partnerId, "bank_submitted", {
        bankName: record.bank_name,
        accountLast4: this.last4(record),
        reference: record.id,
      });
      await this.notificationsService?.notify(
        partnerId,
        NotificationType.BANK_ACCOUNT_SUBMITTED,
        "Bank account submitted",
        `Your bank account ending in ${this.last4(record)} has been submitted for verification.`,
        { bankAccountId: record.id },
      );
      return this.map(record);
    } catch (error) {
      if (error.code === "P2002")
        throw new BadRequestException(
          "A bank account submission is already under review.",
        );
      throw error;
    }
  }

  async findByPartner(partnerId: string) {
    const records = await this.prisma.partner_bank_accounts.findMany({
      where: { partner_id: partnerId },
      orderBy: { created_at: "desc" },
    });
    return records.map((record) => this.map(record));
  }

  async updateRejected(
    id: string,
    partnerId: string,
    dto: SubmitBankAccountDto,
    cancelledChequeUrl: string,
  ) {
    const ifscData = await this.lookupIfsc(dto.ifscCode);
    validateRazorpaySettlementEligibility({
      accountNumber: dto.accountNumber,
      accountType: dto.accountType,
      ifscData,
    });
    const normalizedAccountType = normalizeBankAccountType(dto.accountType);
    const existing = await this.prisma.partner_bank_accounts.findFirst({
      where: { id, partner_id: partnerId },
    });
    if (!existing) throw new NotFoundException("Bank account record not found");
    if (existing.status !== "REJECTED") {
      throw new BadRequestException(
        "Only rejected bank accounts can be updated.",
      );
    }
    const pending = await this.prisma.partner_bank_accounts.findFirst({
      where: { partner_id: partnerId, status: "UNDER_REVIEW" },
      select: { id: true },
    });
    if (pending && pending.id !== id) {
      throw new ConflictException(
        "Another bank account is already under review. Please use that account or wait for the review to finish.",
      );
    }
    const protectedAccount = await this.protectedAccountNumber(partnerId, dto.accountNumber, id);
    let updated;
    try {
      updated = await this.prisma.partner_bank_accounts.updateMany({
        where: { id, partner_id: partnerId, status: "REJECTED" },
        data: {
          account_holder_name: dto.accountHolderName.trim(),
          bank_name: dto.bankName.trim(),
          ...protectedAccount,
          ifsc_code: dto.ifscCode,
          account_type: normalizedAccountType,
          branch_name: dto.branchName?.trim() || null,
          cancelled_cheque_url: cancelledChequeUrl,
          status: "UNDER_REVIEW",
          rejection_reason: null,
          reviewed_by: null,
          reviewed_at: null,
          has_seen_verified_screen: false,
          updated_at: new Date(),
        },
      });
    } catch (error) {
      if (error?.code === "P2002") {
        throw new ConflictException(
          "Another bank account is already under review. Please use that account or wait for the review to finish.",
        );
      }
      throw error;
    }
    if (!updated.count) {
      throw new BadRequestException(
        "This rejected bank account has already been updated. Refresh and try again.",
      );
    }
    const saved = await this.findOne(id, partnerId);
    await this.partnerEmailService?.send(partnerId, "bank_submitted", {
      bankName: dto.bankName,
      accountLast4: dto.accountNumber.slice(-4),
      reference: id,
      deliveryKey: `bank-resubmitted:${id}:${saved.updatedAt.toISOString()}`,
    });
    await this.notificationsService?.notify(
      partnerId,
      NotificationType.BANK_ACCOUNT_SUBMITTED,
      "Bank account resubmitted",
      `Your corrected bank account ending in ${dto.accountNumber.slice(-4)} has been resubmitted for verification.`,
      { bankAccountId: id },
    );
    return saved;
  }

  async findAll(pagination: PaginationDto, status?: BankAccountStatus) {
    const where: any = status ? { status: status.toUpperCase() } : {};
    const [records, total] = await Promise.all([
      this.prisma.partner_bank_accounts.findMany({
        where,
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: { created_at: "desc" },
        include: {
          partners: {
            include: {
              partner_business_profiles: true,
              partner_users: { include: { users: true } },
            },
          },
        },
      }),
      this.prisma.partner_bank_accounts.count({ where }),
    ]);
    return [
      records.map((record) => this.map(record, null, true)),
      total,
    ] as const;
  }

  async findOne(id: string, partnerId?: string) {
    const record = await this.prisma.partner_bank_accounts.findFirst({
      where: { id, ...(partnerId ? { partner_id: partnerId } : {}) },
      include: {
        partners: {
          include: {
            partner_business_profiles: true,
            partner_users: { include: { users: true } },
          },
        },
      },
    });
    if (!record) throw new NotFoundException("Bank account record not found");
    const reviewer =
      !partnerId && record.reviewed_by
        ? await this.prisma.users.findUnique({
            where: { id: record.reviewed_by },
            select: { name: true },
          })
        : null;
    return this.map(record, reviewer?.name?.trim() || null, !partnerId);
  }

  async revealAccountNumber(id: string, adminId: string): Promise<string> {
    const record = await this.prisma.partner_bank_accounts.findUnique({
      where: { id },
      select: { account_number: true, account_number_ciphertext: true },
    });
    if (!record) throw new NotFoundException("Bank account record not found");

    const accountNumber = this.savedNumber(record);
    if (!accountNumber) throw new NotFoundException("No account number is saved.");
    await this.prisma.audit_events.create({
      data: {
        id: randomUUID(),
        actor_id: adminId,
        action: "BANK_ACCOUNT_NUMBER_VIEWED",
        entity_type: "PARTNER_BANK_ACCOUNT",
        entity_id: id,
      },
    });
    return accountNumber;
  }

  async markVerifiedScreenSeen(id: string, partnerId: string) {
    await this.findOne(id, partnerId);
    return this.map(
      await this.prisma.partner_bank_accounts.update({
        where: { id },
        data: { has_seen_verified_screen: true, updated_at: new Date() },
      }),
    );
  }

  async review(id: string, dto: ReviewBankAccountDto, adminId: string) {
    const approved = dto.status === BankAccountStatus.APPROVED;
    const record = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM partner_bank_accounts WHERE id = ${id}::uuid FOR UPDATE`;
        const current = await tx.partner_bank_accounts.findUnique({
          where: { id },
        });
        if (!current)
          throw new NotFoundException("Bank account record not found");
        if (current.status !== "UNDER_REVIEW") {
          throw new BadRequestException(
            `Cannot review a bank account that is already ${current.status.toLowerCase()}`,
          );
        }
        if (approved) {
          await tx.partner_bank_accounts.updateMany({
            where: { partner_id: current.partner_id, id: { not: id } },
            data: { is_primary: false, updated_at: new Date() },
          });
          await tx.$executeRaw`UPDATE settlement_batches SET status = 'HELD',
          hold_reason = 'BANK_ACCOUNT_SUPERSEDED', updated_at = now()
          WHERE partner_id = ${current.partner_id}::uuid AND bank_account_id <> ${id}::uuid
            AND status IN ('READY', 'HELD')`;
        }
        const saved = await tx.partner_bank_accounts.update({
          where: { id },
          data: {
            status: approved ? "APPROVED" : "REJECTED",
            is_primary: approved,
            reviewed_by: adminId,
            reviewed_at: new Date(),
            updated_at: new Date(),
            rejection_reason: approved ? null : dto.rejectionReason,
          },
        });
        await tx.audit_events.create({
          data: {
            id: randomUUID(),
            actor_id: adminId,
            action: approved
              ? "BANK_ACCOUNT_APPROVED"
              : "BANK_ACCOUNT_REJECTED",
            entity_type: "PARTNER_BANK_ACCOUNT",
            entity_id: id,
            before_json: {
              status: current.status,
              isPrimary: current.is_primary,
            },
            after_json: {
              status: saved.status,
              isPrimary: saved.is_primary,
              version: saved.version,
            },
          },
        });
        return saved;
      },
      { isolationLevel: "Serializable" },
    );
    await this.partnerEmailService?.send(
      record.partner_id,
      approved ? "bank_approved" : "bank_rejected",
      {
        bankName: record.bank_name,
        accountLast4: this.last4(record),
        reference: id,
        reason: dto.rejectionReason,
      },
    );
    await this.notificationsService?.notify(
      record.partner_id,
      approved
        ? NotificationType.BANK_ACCOUNT_APPROVED
        : NotificationType.BANK_ACCOUNT_REJECTED,
      approved ? "Bank account approved" : "Bank account rejected",
      approved
        ? `Your bank account ending in ${this.last4(record)} has been approved for payouts.`
        : `Your bank account ending in ${this.last4(record)} was rejected: ${dto.rejectionReason || "Please contact ACTIV support."}`,
      { bankAccountId: id, status: record.status },
    );
    return this.findOne(id);
  }

  async summary(partnerId: string) {
    const rows = await this.prisma.$queryRaw<Array<Record<string, bigint>>>`
      WITH capture AS (
        SELECT id,
          COALESCE(NULLIF(policy_snapshot #>> '{financial,platformFundedDiscountPaise}', '')::bigint, 0) platform_discount,
          COALESCE(NULLIF(policy_snapshot #>> '{financial,partnerFundedDiscountPaise}', '')::bigint, 0) partner_discount
        FROM financial_journal_entries
        WHERE partner_id = ${partnerId}::uuid AND event_type = 'PAYMENT_CAPTURED'
      ), ledger AS (
        SELECT
          COALESCE(sum(p.amount_paise) FILTER (WHERE j.event_type = 'PAYMENT_CAPTURED' AND p.account = 'CUSTOMER_COLLECTION'), 0)::bigint gross,
          -COALESCE(sum(p.amount_paise) FILTER (WHERE j.event_type = 'PAYMENT_CAPTURED' AND p.account = 'PARTNER_ENTITLEMENT'), 0)::bigint entitlement,
          -COALESCE(sum(p.amount_paise) FILTER (WHERE j.event_type = 'PAYMENT_CAPTURED' AND p.account = 'PARTNER_COMMISSION'), 0)::bigint commission,
          GREATEST(-COALESCE(sum(p.amount_paise) FILTER (WHERE p.account = 'PARTNER_ENTITLEMENT'), 0), 0)::bigint pending,
          -COALESCE(sum(p.amount_paise) FILTER (WHERE p.account = 'COMPLETED_PAYOUT'), 0)::bigint credited,
          COALESCE(sum(p.amount_paise) FILTER (WHERE p.account = 'REFUND_ADJUSTMENT'), 0)::bigint unresolved_refunds,
          -COALESCE(sum(p.amount_paise) FILTER (
            WHERE p.account = 'PARTNER_ENTITLEMENT'
              AND j.event_type IN ('ENTITLEMENT_ADJUSTED', 'ADJUSTMENT_APPROVED')
          ), 0)::bigint approved_adjustments
        FROM financial_journal_entries j
        JOIN financial_postings p ON p.journal_entry_id = j.id
        WHERE j.partner_id = ${partnerId}::uuid
      ), batches AS (
        SELECT
          COALESCE(sum(amount_paise) FILTER (WHERE status = 'READY'), 0)::bigint ready,
          COALESCE(sum(amount_paise) FILTER (WHERE status = 'HELD'), 0)::bigint held,
          COALESCE(sum(amount_paise) FILTER (WHERE status IN ('PROCESSING', 'UNKNOWN')), 0)::bigint processing,
          COALESCE(sum(amount_paise) FILTER (WHERE status = 'FAILED'), 0)::bigint failed,
          COALESCE(sum(amount_paise) FILTER (WHERE status = 'REVERSED'), 0)::bigint reversed
        FROM settlement_batches WHERE partner_id = ${partnerId}::uuid
      ), manual AS (
        SELECT COALESCE(sum(amount_paise) FILTER (WHERE status = 'SUCCESS'), 0)::bigint credited
        FROM partner_payouts WHERE partner_id = ${partnerId}::uuid
      )
      SELECT ledger.*, batches.*, manual.credited historical_manual_credited,
        COALESCE((SELECT sum(platform_discount) FROM capture), 0)::bigint platform_discount,
        COALESCE((SELECT sum(partner_discount) FROM capture), 0)::bigint partner_discount
      FROM ledger CROSS JOIN batches CROSS JOIN manual`;
    const row = rows[0] ?? {};
    const paise = (key: string) => Number(row[key] ?? 0n);
    const pending = paise("pending");
    const ready = paise("ready");
    const held = paise("held");
    const eligible = ready + held;
    const processing = paise("processing");
    const entitlement = paise("entitlement") + paise("approved_adjustments");
    return {
      grossBookingPaise: paise("gross"),
      partnerEntitlementPaise: entitlement,
      partnerCommissionPaise: paise("commission"),
      platformFundedDiscountPaise: paise("platform_discount"),
      partnerFundedDiscountPaise: paise("partner_discount"),
      approvedAdjustmentsPaise: paise("approved_adjustments"),
      unresolvedRefundsPaise: paise("unresolved_refunds"),
      pendingSettlementPaise: pending,
      eligibleSettlementPaise: eligible,
      readySettlementPaise: ready,
      heldSettlementPaise: held,
      processingPayoutPaise: processing,
      creditedPaise: paise("credited"),
      failedPayoutPaise: paise("failed"),
      reversedPayoutPaise: paise("reversed"),
      outstandingEntitlementPaise: pending + eligible + processing,
      historicalManualCreditedPaise: paise("historical_manual_credited"),
      // Compatibility fields intentionally exclude separately reported legacy manual payouts.
      totalEarnings: entitlement / 100,
      totalCredited: paise("credited") / 100,
    };
  }
}
