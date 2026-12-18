import { BankAccountsService } from "./bank-accounts.service";
import { BankAccountStatus } from "../../common/domain-types";
import { SUPPORTED_BANK_ACCOUNT_TYPES } from "./dto/submit-bank-account.dto";
import { BankAccountsController } from "./bank-accounts.controller";
import { UserRole } from "../../common/enums/user-role.enum";
import { encryptBankAccountNumber } from "../../common/security/bank-data-crypto";

describe("bank account persistence", () => {
  const dto = {
    accountHolderName: "Test Partner",
    bankName: "HDFC Bank",
    accountNumber: "1234567890",
    ifscCode: "HDFC0001234",
    accountType: "Savings Account",
    branchName: "Test Branch",
  };
  const record = {
    id: "account",
    partner_id: "partner",
    account_holder_name: dto.accountHolderName,
    bank_name: dto.bankName,
    account_number: dto.accountNumber,
    ifsc_code: dto.ifscCode,
    account_type: dto.accountType,
    branch_name: dto.branchName,
    cancelled_cheque_url: "/uploads/cheque.pdf",
    status: "UNDER_REVIEW",
    is_primary: false,
    version: 1,
  };
  let prisma: any, service: BankAccountsService;
  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: jest
        .fn()
        .mockResolvedValue({ BANK: "HDFC Bank", BRANCH: "Test Branch" }),
    }) as any;
    prisma = {
      partners: { findUnique: jest.fn().mockResolvedValue({ id: "partner" }) },
      users: {
        findUnique: jest.fn().mockResolvedValue({ name: " Super Admin " }),
      },
      partner_bank_accounts: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue(record),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue(record),
        update: jest
          .fn()
          .mockResolvedValue({
            ...record,
            status: "APPROVED",
            is_primary: true,
          }),
      },
      settlement_batches: {},
      audit_events: { create: jest.fn().mockResolvedValue({}) },
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      bookings: { aggregate: jest.fn() },
      partner_payouts: { aggregate: jest.fn() },
    };
    prisma.$transaction = jest.fn(async (work: (tx: any) => unknown) =>
      work(prisma),
    );
    service = new BankAccountsService(
      prisma,
      { notify: jest.fn().mockResolvedValue(undefined) } as any,
      { send: jest.fn().mockResolvedValue(true) } as any,
      { get: jest.fn(() => Buffer.alloc(32, 1).toString("base64")) } as any,
    );
  });

  it("reveals the encrypted account number to admins and audits without recording the number", async () => {
    const controller = new BankAccountsController(service, {} as any);
    const encrypted = encryptBankAccountNumber(dto.accountNumber, Buffer.alloc(32, 1).toString("base64"));
    prisma.partner_bank_accounts.findUnique.mockResolvedValue({
      account_number: null, account_number_ciphertext: encrypted,
    });
    expect(Reflect.getMetadata("roles", controller.revealAccountNumber)).toEqual([UserRole.ADMIN]);
    await expect(controller.revealAccountNumber("account", { id: "admin" })).resolves.toEqual({
      data: { accountNumber: dto.accountNumber },
    });
    expect(prisma.audit_events.create).toHaveBeenCalledWith({
      data: {
        id: expect.any(String), actor_id: "admin", action: "BANK_ACCOUNT_NUMBER_VIEWED",
        entity_type: "PARTNER_BANK_ACCOUNT", entity_id: "account",
      },
    });
    prisma.audit_events.create.mockRejectedValueOnce(new Error("Audit unavailable"));
    await expect(controller.revealAccountNumber("account", { id: "admin" })).rejects.toThrow("Audit unavailable");
  });

  it("reads earnings from canonical ledger and settlement records without folding in manual payouts", async () => {
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        gross: 15000n,
        entitlement: 12000n,
        commission: 3000n,
        pending: 2000n,
        credited: 7000n,
        unresolved_refunds: 500n,
        approved_adjustments: 100n,
        ready: 1200n,
        held: 800n,
        processing: 1000n,
        failed: 400n,
        reversed: 600n,
        historical_manual_credited: 9000n,
        platform_discount: 250n,
        partner_discount: 150n,
      },
    ]);

    await expect(service.summary("partner")).resolves.toMatchObject({
      grossBookingPaise: 15000,
      partnerEntitlementPaise: 12100,
      partnerCommissionPaise: 3000,
      pendingSettlementPaise: 2000,
      eligibleSettlementPaise: 2000,
      readySettlementPaise: 1200,
      heldSettlementPaise: 800,
      processingPayoutPaise: 1000,
      creditedPaise: 7000,
      outstandingEntitlementPaise: 5000,
      historicalManualCreditedPaise: 9000,
      totalEarnings: 121,
      totalCredited: 70,
    });
    expect(prisma.bookings.aggregate).not.toHaveBeenCalled();
    expect(prisma.partner_payouts.aggregate).not.toHaveBeenCalled();
  });

  it("submits an admin-created account for review with an audit entry", async () => {
    const upload = jest.fn().mockResolvedValue("/private/cheque.pdf");
    const controller = new BankAccountsController(service, { uploadAuthenticatedFile: upload } as any);
    const file = { mimetype: "application/pdf", buffer: Buffer.from("%PDF-1.7") } as Express.Multer.File;
    expect(Reflect.getMetadata("roles", controller.submitAsAdmin)).toEqual([UserRole.ADMIN]);
    const result = await controller.submitAsAdmin("partner", { id: "admin" }, dto, file);
    expect(result.data.status).toBe("under_review");
    expect(upload).toHaveBeenCalledWith(file, "activ/bank-docs", "auto");
    expect(prisma.partner_bank_accounts.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        partner_id: "partner", status: "UNDER_REVIEW", account_number: null,
      }),
    });
    expect(prisma.audit_events.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actor_id: "admin", action: "BANK_ACCOUNT_SUBMITTED_BY_ADMIN",
        after_json: { partnerId: "partner", status: "UNDER_REVIEW" },
      }),
    });
    upload.mockClear();
    (global.fetch as jest.Mock).mockResolvedValueOnce({ status: 404 });
    await expect(controller.submitAsAdmin("partner", { id: "admin" }, dto, file))
      .rejects.toThrow("Invalid IFSC code");
    expect(upload).not.toHaveBeenCalled();
    prisma.partners.findUnique.mockResolvedValueOnce(null);
    await expect(controller.submitAsAdmin("missing", { id: "admin" }, dto, file))
      .rejects.toThrow("Partner not found");
    expect(upload).not.toHaveBeenCalled();
  });

  it("writes submitted details to the normalized database table with authenticated partner ownership", async () => {
    const saved = await service.submit("partner", dto, "/uploads/cheque.pdf");
    expect(prisma.partner_bank_accounts.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        partner_id: "partner",
        account_holder_name: dto.accountHolderName,
        bank_name: dto.bankName,
        account_number: null,
        account_number_ciphertext: expect.stringMatching(/^v1:/),
        account_number_last4: "7890",
        ifsc_code: dto.ifscCode,
        account_type: "Savings Account",
        branch_name: dto.branchName,
        cancelled_cheque_url: "/uploads/cheque.pdf",
        status: "UNDER_REVIEW",
      }),
    });
    expect(saved.status).toBe("under_review");
    expect((service as any).partnerEmailService.send).toHaveBeenCalledWith(
      "partner",
      "bank_submitted",
      {
        bankName: "HDFC Bank",
        accountLast4: "7890",
        reference: "account",
      },
    );
    expect(
      (service as any).adminNotificationsService.notify,
    ).toHaveBeenCalledWith(
      "bank_account_submitted",
      expect.any(String),
      expect.any(String),
      { partnerId: "partner", bankAccountId: "account" },
    );
    expect(saved.accountType).toBe(dto.accountType);
    prisma.partner_bank_accounts.findMany.mockResolvedValueOnce([record]);
    const loaded = await service.findByPartner("partner");
    expect(loaded[0]).toMatchObject(saved);
    expect(prisma.partner_bank_accounts.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { partner_id: "partner" } }),
    );
  });

  it("supports all 4 settlement-eligible account types and normalizes legacy Saving Account", async () => {
    for (const type of SUPPORTED_BANK_ACCOUNT_TYPES) {
      prisma.partner_bank_accounts.create.mockClear();
      await service.submit(
        "partner",
        { ...dto, accountType: type },
        "/uploads/cheque.pdf",
      );
      expect(prisma.partner_bank_accounts.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ account_type: type }),
      });
    }

    // Legacy 'Saving Account' normalized to 'Savings Account'
    prisma.partner_bank_accounts.create.mockClear();
    await service.submit(
      "partner",
      { ...dto, accountType: "Saving Account" },
      "/uploads/cheque.pdf",
    );
    expect(prisma.partner_bank_accounts.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ account_type: "Savings Account" }),
    });
  });

  it("rejects disallowed account types for Razorpay settlement eligibility", async () => {
    const disallowedTypes = [
      "Jan Dhan",
      "NRE Account",
      "NRO Account",
      "FCNR Account",
      "Fixed Deposit",
      "Recurring Deposit",
      "Cash Credit",
      "Overdraft Account",
    ];

    for (const badType of disallowedTypes) {
      await expect(
        service.submit(
          "partner",
          { ...dto, accountType: badType },
          "/uploads/cheque.pdf",
        ),
      ).rejects.toThrow(/not eligible for Razorpay settlements/i);
    }
  });

  it("rejects all-zero account numbers and branches without electronic settlement capability", async () => {
    // All-zero account number
    await expect(
      service.submit(
        "partner",
        { ...dto, accountNumber: "0000000000" },
        "/uploads/cheque.pdf",
      ),
    ).rejects.toThrow(/cannot consist of only zeros/i);

    // Branch without electronic settlement capability
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: jest.fn().mockResolvedValue({
        BANK: "Old Bank",
        BRANCH: "Inactive Branch",
        NEFT: false,
        RTGS: false,
        IMPS: false,
      }),
    }) as any;

    await expect(
      service.submit("partner", dto, "/uploads/cheque.pdf"),
    ).rejects.toThrow(/does not support electronic settlements/i);
  });

  it.each([true, false])("rejects duplicate account numbers (encrypted: %s)", async (encrypted) => {
    prisma.partner_bank_accounts.findMany.mockResolvedValueOnce([encrypted ? {
      account_number: null,
      account_number_ciphertext: encryptBankAccountNumber(dto.accountNumber, Buffer.alloc(32, 1).toString("base64")),
    } : record]);
    await expect(service.submit("partner", dto, "/cheque.pdf")).rejects.toThrow("already added");
    expect(prisma.partner_bank_accounts.create).not.toHaveBeenCalled();
  });

  it("allows a different number with matching last four digits", async () => {
    prisma.partner_bank_accounts.findMany.mockResolvedValueOnce([{ account_number: "9999997890" }]);
    await service.submit("partner", dto, "/cheque.pdf");
    expect(prisma.partner_bank_accounts.create).toHaveBeenCalled();
  });

  it("excludes the rejected account itself when checking for duplicates", async () => {
    prisma.partner_bank_accounts.findFirst.mockResolvedValueOnce({ ...record, status: "REJECTED" });
    prisma.partner_bank_accounts.findMany.mockResolvedValueOnce([record]);
    await expect(service.updateRejected("rejected", "partner", dto, "/cheque.pdf")).rejects.toThrow("already added");
    expect(prisma.partner_bank_accounts.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ partner_id: "partner", id: { not: "rejected" } }),
    }));
  });

  it("blocks duplicate pending submissions and missing cheque uploads", async () => {
    prisma.partner_bank_accounts.findFirst.mockResolvedValue(record);
    await expect(service.submit("partner", dto, "/cheque.pdf")).rejects.toThrow(
      "under review",
    );
    prisma.partner_bank_accounts.findFirst.mockResolvedValue(null);
    await expect(service.submit("partner", dto)).rejects.toThrow(
      "cancelled cheque",
    );
    expect(prisma.partner_bank_accounts.create).not.toHaveBeenCalled();
    expect(
      (service as any).adminNotificationsService.notify,
    ).not.toHaveBeenCalled();
  });

  it("scopes individual account reads to the requesting partner", async () => {
    await expect(service.findOne("account", "other-partner")).rejects.toThrow(
      "not found",
    );
    expect(prisma.partner_bank_accounts.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "account", partner_id: "other-partner" },
      }),
    );
  });

  it("shows the reviewing admin name while preserving the review ID", async () => {
    prisma.partner_bank_accounts.findFirst.mockResolvedValue({
      ...record,
      reviewed_by: "admin",
    });
    expect(await service.findOne("account")).toMatchObject({
      reviewedBy: "admin",
      reviewedByName: "Super Admin",
    });
    expect(prisma.users.findUnique).toHaveBeenCalledWith({
      where: { id: "admin" },
      select: { name: true },
    });
  });

  it("handles missing reviewers and avoids resolving names in partner-scoped responses", async () => {
    prisma.partner_bank_accounts.findFirst.mockResolvedValue({
      ...record,
      reviewed_by: "admin",
    });
    prisma.users.findUnique.mockResolvedValue(null);
    expect((await service.findOne("account")).reviewedByName).toBeNull();
    prisma.users.findUnique.mockClear();
    expect(
      (await service.findOne("account", "partner")).reviewedByName,
    ).toBeNull();
    expect(prisma.users.findUnique).not.toHaveBeenCalled();
  });

  it("persists admin review in the same table and rejects concurrent reviews", async () => {
    prisma.partner_bank_accounts.findFirst.mockResolvedValue(record);
    await service.review(
      "account",
      { status: BankAccountStatus.APPROVED },
      "admin",
    );
    expect((service as any).partnerEmailService.send).toHaveBeenCalledWith(
      "partner",
      "bank_approved",
      expect.objectContaining({ accountLast4: "7890" }),
    );
    (service as any).partnerEmailService.send.mockClear();
    expect(prisma.partner_bank_accounts.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "account" },
        data: expect.objectContaining({
          status: "APPROVED",
          reviewed_by: "admin",
        }),
      }),
    );
    prisma.partner_bank_accounts.findUnique.mockResolvedValue({
      ...record,
      status: "APPROVED",
    });
    await expect(
      service.review(
        "account",
        { status: BankAccountStatus.APPROVED },
        "admin",
      ),
    ).rejects.toThrow("already approved");
    expect((service as any).partnerEmailService.send).not.toHaveBeenCalled();
  });

});
