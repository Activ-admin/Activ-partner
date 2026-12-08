import { CloudinaryController } from "./cloudinary.controller";

describe("CloudinaryController sensitive document access", () => {
  it("is admin-only, streams without caching, and records access without the URL", async () => {
    const cloudinary = {
      downloadDocument: jest
        .fn()
        .mockResolvedValue({
          bytes: Buffer.from("image"),
          contentType: "image/png",
        }),
    };
    const prisma = {
      audit_events: { create: jest.fn().mockResolvedValue({}) },
      partner_bank_accounts: {
        findFirst: jest.fn().mockResolvedValue({ id: "bank" }),
      },
      partner_business_profiles: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      partner_venue_legal_documents: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      partner_gst_verification_requests: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const response = { set: jest.fn(), send: jest.fn() };
    const controller = new CloudinaryController(
      cloudinary as any,
      prisma as any,
    );
    const url =
      "https://res.cloudinary.com/test/image/authenticated/v1/cheque.png";

    await controller.viewDocument(
      { url },
      { id: "00000000-0000-4000-8000-000000000001" },
      response as any,
    );

    expect(Reflect.getMetadata("roles", CloudinaryController)).toEqual([
      "admin",
    ]);
    expect(response.set).toHaveBeenCalledWith(
      expect.objectContaining({ "Cache-Control": "private, no-store" }),
    );
    expect(prisma.audit_events.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "bank_document.viewed",
        entity_type: "bank_document",
      }),
    });
    expect(JSON.stringify(prisma.audit_events.create.mock.calls)).not.toContain(
      url,
    );
  });

  it("rejects a Cloudinary asset that is not attached to a KYC record", async () => {
    const cloudinary = { downloadDocument: jest.fn() };
    const missing = { findFirst: jest.fn().mockResolvedValue(null) };
    const prisma = {
      audit_events: { create: jest.fn() },
      partner_bank_accounts: missing,
      partner_business_profiles: missing,
      partner_venue_legal_documents: missing,
      partner_gst_verification_requests: missing,
    };
    const controller = new CloudinaryController(
      cloudinary as any,
      prisma as any,
    );
    await expect(
      controller.viewDocument(
        {
          url: "https://res.cloudinary.com/test/image/authenticated/v1/unowned.png",
        },
        { id: "admin" },
        {} as any,
      ),
    ).rejects.toThrow("Document is not attached");
    expect(cloudinary.downloadDocument).not.toHaveBeenCalled();
  });
});
