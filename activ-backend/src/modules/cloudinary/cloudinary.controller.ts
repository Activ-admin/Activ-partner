import { Controller, Get, NotFoundException, Query, Res } from "@nestjs/common";
import { createHash, randomUUID } from "crypto";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { IsUrl } from "class-validator";
import type { Response } from "express";
import { Roles } from "../../common/decorators/roles.decorator";
import { UserRole } from "../../common/enums/user-role.enum";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { PrismaService } from "../../prisma/prisma.service";
import { CloudinaryService } from "./cloudinary.service";

class ViewPdfQueryDto {
  @IsUrl({ protocols: ["https"], require_protocol: true })
  url: string;
}

@ApiTags("Admin Documents")
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller("admin/documents")
export class CloudinaryController {
  constructor(
    private readonly cloudinaryService: CloudinaryService,
    private readonly prisma: PrismaService,
  ) {}

  @Get("file")
  @ApiOperation({
    summary:
      "Securely stream a sensitive Cloudinary document for admin viewing",
  })
  async viewDocument(
    @Query() query: ViewPdfQueryDto,
    @CurrentUser() admin: any,
    @Res() response: Response,
  ) {
    await this.assertStoredKycDocument(query.url);
    const document = await this.cloudinaryService.downloadDocument(query.url);
    await this.prisma.audit_events.create({
      data: {
        id: randomUUID(),
        actor_id: admin.id,
        action: "bank_document.viewed",
        entity_type: "bank_document",
        entity_id: createHash("sha256")
          .update(query.url)
          .digest("hex")
          .slice(0, 32),
        after_json: { outcome: "success", statusCode: 200 },
      },
    });
    response.set({
      "Content-Type": document.contentType,
      "Content-Disposition": 'inline; filename="document"',
      "Content-Length": String(document.bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.send(document.bytes);
  }

  @Get("pdf")
  @ApiOperation({
    summary: "Securely stream a Cloudinary PDF for admin viewing",
  })
  async viewPdf(
    @Query() query: ViewPdfQueryDto,
    @CurrentUser() admin: any,
    @Res() response: Response,
  ) {
    return this.viewDocument(query, admin, response);
  }

  private async assertStoredKycDocument(url: string): Promise<void> {
    const [bank, profile, legal, gst] = await Promise.all([
      this.prisma.partner_bank_accounts.findFirst({
        where: { cancelled_cheque_url: url },
        select: { id: true },
      }),
      this.prisma.partner_business_profiles.findFirst({
        where: { OR: [{ pan_document_url: url }, { gst_document_url: url }] },
        select: { id: true },
      }),
      this.prisma.partner_venue_legal_documents.findFirst({
        where: {
          OR: [
            { pan_card_url: url },
            { aadhaar_card_url: url },
            { gstin_doc_url: url },
          ],
        },
        select: { venue_id: true },
      }),
      this.prisma.partner_gst_verification_requests.findFirst({
        where: { document_url: url },
        select: { id: true },
      }),
    ]);
    if (!bank && !profile && !legal && !gst) {
      throw new NotFoundException(
        "Document is not attached to an ACTIV KYC record.",
      );
    }
  }
}
