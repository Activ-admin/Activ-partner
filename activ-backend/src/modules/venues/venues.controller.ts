import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  Query,
  UseGuards,
  ParseUUIDPipe,
  HttpCode,
  HttpStatus,
  UploadedFiles,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  CallHandler,
  ExecutionContext,
  NestInterceptor,
} from "@nestjs/common";
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiConsumes,
  ApiBody,
} from "@nestjs/swagger";
import {
  FilesInterceptor,
  FileInterceptor,
  FileFieldsInterceptor,
} from "@nestjs/platform-express";
import { createHash } from "crypto";
import { memoryStorage } from "multer";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { isValidGstin } from "../../common/utils/gstin-validation";
import { VenuesService } from "./venues.service";
import { CreateVenueDto } from "./dto/create-venue.dto";
import { ManageActivityDto } from "./dto/manage-activity.dto";
import { AdminCreateVenueDto } from "./dto/admin-create-venue.dto";
import { AdminEditCategoriesDto } from "./dto/admin-edit-categories.dto";
import { UpdateVenueDto } from "./dto/update-venue.dto";
import { VenueApprovalDto } from "./dto/venue-approval.dto";
import { AddVenueServiceDto, UpdateVenueServiceDto } from "./dto/add-venue-service.dto";
import { SubmitVenueUpdateDto } from "./dto/submit-venue-update.dto";
import { ReviewVenueUpdateDto } from "./dto/review-venue-update.dto";
import { CreateVenueActivityDto } from "./dto/create-venue-activity.dto";
import { SetActivityAmenitiesDto } from "./dto/set-activity-amenities.dto";
import { ActivityApprovalDto } from "./dto/activity-approval.dto";
import { ActivityReviewQueryDto } from "./dto/activity-review-query.dto";
import { CreateWalkInReservationDto } from "./dto/create-walk-in-reservation.dto";
import { AdminVenuesQueryDto } from "./dto/admin-venues-query.dto";
import { VenueUpdateRequestStatus } from "../../common/domain-types";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { UserRole } from "../../common/enums/user-role.enum";
import { VenueStatus } from "../../common/enums/venue-status.enum";
import { PaginationDto } from "../../common/dto/pagination.dto";
import { CloudinaryService } from "../cloudinary/cloudinary.service";
import { RedisCacheService } from "../../common/redis/redis-cache.service";
import { from, Observable } from "rxjs";
import { concatMap } from "rxjs/operators";

/** Ensures venue list caches are stale before a mutation response is observed. */
export class VenueMutationCacheInterceptor implements NestInterceptor {
  constructor(private readonly cache: Pick<RedisCacheService, "invalidateTags">) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<{ user?: { id?: string } }>();
    const tags = ["venues", "admin:venues"];
    if (request.user?.id) tags.push(`partner:${request.user.id}:venues`);
    return next.handle().pipe(
      concatMap((value) => from(this.cache.invalidateTags(...tags)).pipe(
        concatMap(() => [value]),
      )),
    );
  }
}

@ApiTags("Venues")
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("venues")
export class VenuesController {
  constructor(
    private readonly venuesService: VenuesService,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  @Patch("admin/:id/categories")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(FilesInterceptor("files", 48, {
    storage: memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, fields: 1 },
  }))
  async editAdminCategories(
    @Param("id", ParseUUIDPipe) id: string,
    @UploadedFiles() files: Express.Multer.File[] = [],
    @Body("setup") setup: string,
  ) {
    let payload: unknown;
    try { payload = JSON.parse(setup); }
    catch { throw new BadRequestException("Invalid category setup"); }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new BadRequestException("Invalid category setup");
    }
    const dto = plainToInstance(AdminEditCategoriesDto, payload);
    if (validateSync(dto, { whitelist: true, forbidNonWhitelisted: true }).length) {
      throw new BadRequestException("Check the category details, photo count and amenities");
    }
    const usedFiles = new Set<number>();
    for (const activity of dto.activities) {
      const photoHashes = new Set<string>();
      const selected = [
        ...activity.photos.map(index => ({ index, photo: true })),
        ...activity.fileAnswers.map(({ fileIndex }) => ({ index: fileIndex, photo: false })),
      ];
      for (const { index, photo } of selected) {
        const file = files[index];
        const bytes = file?.buffer;
        if (!file || !bytes || usedFiles.has(index)) {
          throw new BadRequestException("Select a separate file for each upload");
        }
        const jpeg = file.mimetype === "image/jpeg" && bytes.subarray(0, 3).toString("hex") === "ffd8ff";
        const png = file.mimetype === "image/png" && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
        const pdf = !photo && file.mimetype === "application/pdf" && bytes.subarray(0, 5).toString() === "%PDF-";
        if (!jpeg && !png && !pdf) {
          throw new BadRequestException(photo ? "Choose JPG or PNG photos" : "Choose a PDF, JPG or PNG document");
        }
        usedFiles.add(index);
        if (photo) {
          const hash = createHash("sha256").update(bytes).digest("hex");
          if (photoHashes.has(hash)) throw new BadRequestException("Choose different photos for each activity");
          photoHashes.add(hash);
        }
      }
    }
    if (usedFiles.size !== files.length) throw new BadRequestException("Remove unused uploads");
    await this.venuesService.editAdminCategories(id, dto, (indexes, kind) =>
      this.cloudinaryService.uploadFiles(
        indexes.map(index => files[index]),
        kind === "photo" ? "activ/services" : "activ/activity-answers",
        kind === "photo" ? "image" : "auto",
      ),
    );
    return { message: "Venue categories updated" };
  }

  // ============ Partner Endpoints ============

  @Post()
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({ summary: "Step 1 — Create a new venue (Partner only)" })
  async create(
    @Body() createVenueDto: CreateVenueDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.create(createVenueDto, user.id);
    return { message: "Venue draft created successfully", data };
  }

  @Patch(":id/legal")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @ApiOperation({
    summary:
      "Step 5 — Submit legal information with document uploads (Partner or Admin)",
  })
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: "panCard", maxCount: 1 },
        { name: "aadhaarCard", maxCount: 1 },
        { name: "gstinDoc", maxCount: 1 },
      ],
      {
        storage: memoryStorage(),
      },
    ),
  )
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        aadhaarName: { type: "string", example: "Virat Kohli" },
        aadhaarNumber: { type: "string", example: "1234-5678-9101" },
        panNumber: { type: "string", example: "ABCDE1234F" },
        gstNumber: { type: "string", example: "27AAPFU0939F1ZV" },
        panCard: { type: "string", format: "binary" },
        aadhaarCard: { type: "string", format: "binary" },
        gstinDoc: { type: "string", format: "binary" },
      },
    },
  })
  async saveLegalInfo(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Body()
    body: {
      aadhaarName?: string;
      aadhaarNumber?: string;
      panNumber?: string;
      gstNumber?: string;
      gstName?: string;
      clearPanCard?: string;
      clearAadhaarCard?: string;
      clearGstinDoc?: string;
    },
    @UploadedFiles()
    files: {
      panCard?: Express.Multer.File[];
      aadhaarCard?: Express.Multer.File[];
      gstinDoc?: Express.Multer.File[];
    },
  ) {
    const legalData: any = {};
    if (body.aadhaarName !== undefined)
      legalData.aadhaarName = body.aadhaarName;
    if (body.aadhaarNumber !== undefined) {
      if (typeof body.aadhaarNumber !== "string") {
        throw new BadRequestException("Aadhaar number must be a string.");
      }
      legalData.aadhaarNumber = body.aadhaarNumber.trim() || null;
    }
    if (body.panNumber !== undefined) {
      if (typeof body.panNumber !== "string") {
        throw new BadRequestException("PAN number must be a string.");
      }
      legalData.panNumber = body.panNumber.trim() || null;
    }
    if (body.gstNumber !== undefined) {
      if (
        typeof body.gstNumber !== "string" ||
        (body.gstNumber.trim() && !isValidGstin(body.gstNumber))
      ) {
        throw new BadRequestException("Enter a valid 15-character GSTIN.");
      }
      legalData.gstNumber = body.gstNumber.trim().toUpperCase();
    }
    if (body.gstName !== undefined) legalData.gstName = body.gstName;

    if (files?.panCard?.[0])
      legalData.panCardUrl = await this.cloudinaryService.uploadFile(
        files.panCard[0],
        "activ/legal",
        "auto",
      );
    else if (body.clearPanCard === "true") {
      legalData.panCardUrl = null;
      legalData.panNumber = null;
    }
    if (files?.aadhaarCard?.[0])
      legalData.aadhaarCardUrl = await this.cloudinaryService.uploadFile(
        files.aadhaarCard[0],
        "activ/legal",
        "auto",
      );
    else if (body.clearAadhaarCard === "true") {
      legalData.aadhaarCardUrl = null;
      legalData.aadhaarNumber = null;
      legalData.aadhaarName = null;
    }
    if (files?.gstinDoc?.[0])
      legalData.gstinDocUrl = await this.cloudinaryService.uploadFile(
        files.gstinDoc[0],
        "activ/legal",
        "auto",
      );
    else if (body.clearGstinDoc === "true") {
      legalData.gstinDocUrl = null;
      legalData.gstNumber = null;
      legalData.gstName = null;
    }

    const isAdmin = user.role === UserRole.ADMIN;
    const data = await this.venuesService.saveLegalInfo(
      id,
      user.id,
      legalData,
      isAdmin,
    );
    return { message: "Legal information saved successfully", data };
  }

  @Patch("admin/:id/legal/approve")
  @Roles(UserRole.ADMIN)
  async approveLegalDocuments(
    @Param("id", ParseUUIDPipe) id: string,
    @Body("documentsUpdatedAt") documentsUpdatedAt: unknown,
  ) {
    await this.venuesService.approveLegalDocuments(id, documentsUpdatedAt);
    return { message: "Documents approved successfully" };
  }

  @Patch(":id/terms")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Step 7 — Accept terms and provide electronic signature (Partner only)",
  })
  @ApiBody({
    schema: {
      type: "object",
      required: ["electronicSignature"],
      properties: {
        electronicSignature: { type: "string", example: "Full Name" },
        termsAccepted: { type: "boolean", example: true },
      },
    },
  })
  async acceptTerms(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Body() body: { electronicSignature: string; termsAccepted?: boolean },
  ) {
    const data = await this.venuesService.acceptTerms(
      id,
      user.id,
      body.electronicSignature,
    );
    return { message: "Terms accepted successfully", data };
  }

  @Get(":id/partner-agreement/download")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @ApiOperation({
    summary:
      "Download the official Partner Agreement PDF with the Agreement Acceptance page populated for this venue (Partner/Admin)",
  })
  async downloadPartnerAgreement(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Query("signature") signature?: string,
  ) {
    const data = await this.venuesService.generatePartnerAgreementPdf(
      id,
      user,
      signature,
    );
    return { message: "Partner agreement generated successfully", data };
  }

  @Patch(":id/availability")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Set venue operating days and timings per category",
    description:
      "Save per-category day-wise availability. Each category can have different operating hours per day.",
  })
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        venue_timing: {
          type: "object",
          example: {
            "cat-uuid-1": {
              Monday: [
                {
                  open: "09:00 AM",
                  close: "07:00 PM",
                  capacity: 4,
                  price: 500,
                  discountedPrice: 400,
                },
              ],
              Tuesday: [{ open: "-", close: "-" }],
              Wednesday: [
                {
                  open: "09:00 AM",
                  close: "05:00 PM",
                  capacity: 4,
                  price: 500,
                  discountedPrice: 450,
                },
              ],
              Thursday: [
                {
                  open: "09:00 AM",
                  close: "12:00 PM",
                  capacity: 4,
                  price: 500,
                  discountedPrice: 0,
                },
              ],
              Friday: [{ open: "-", close: "-" }],
              Saturday: [
                {
                  open: "09:00 AM",
                  close: "03:00 PM",
                  capacity: 4,
                  price: 500,
                  discountedPrice: 0,
                },
              ],
              Sunday: [{ open: "-", close: "-" }],
            },
          },
        },
      },
    },
  })
  async setAvailability(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Body()
    body: {
      venue_timing: Record<
        string,
        Record<
          string,
          Array<{
            open: string;
            close: string;
            capacity?: number;
            price?: number;
            discountedPrice?: number;
          }>
        >
      >;
    },
  ) {
    const data = await this.venuesService.setAvailability(
      id,
      body.venue_timing,
      user.id,
    );
    return { message: "Venue availability saved successfully", data };
  }

  @Post(":id/answers")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Save category question answers for a venue (Partner only)",
    description:
      "Upserts answers — if an answer for the same questionId already exists it is updated, otherwise a new one is created.",
  })
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        venueServiceId: {
          type: "string",
          format: "uuid",
          description:
            "Optional — scope answers to a specific activity/service",
        },
        answers: {
          type: "array",
          items: {
            type: "object",
            properties: {
              questionId: { type: "string", format: "uuid" },
              answer: {
                description:
                  "Any value: string, number, boolean, or array for multi-select",
              },
            },
          },
          example: [
            { questionId: "uuid-1", answer: "Yes" },
            { questionId: "uuid-2", answer: ["Football", "Cricket"] },
          ],
        },
      },
    },
  })
  async saveAnswers(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Body()
    body: {
      venueServiceId?: string;
      answers: Array<{ questionId: string; answer: any }>;
    },
  ) {
    const data = await this.venuesService.saveAnswers(
      id,
      body.answers,
      user.id,
      body.venueServiceId,
    );
    return { message: "Answers saved successfully", data };
  }

  @Post(":id/submit")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Final Step — Submit venue for admin review (draft → pending)",
  })
  async submitForReview(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.submitForReview(id, user.id);
    return { message: "Venue submitted for review successfully", data };
  }

  @Post(":id/partner-agreement/email")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Retry sending the signed partnership agreement email",
  })
  async retryPartnerAgreementEmail(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.retrySignedAgreementEmail(
      id,
      user.id,
    );
    return {
      message: data.sent
        ? "Agreement email sent"
        : "Agreement email was not sent",
      data,
    };
  }

  @Get("my-venues")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({ summary: "Get partner's own venues" })
  async getMyVenues(
    @Query() pagination: PaginationDto,
    @CurrentUser() user: any,
  ) {
    const [venues, total] = await this.venuesService.findByPartner(
      user.id,
      pagination,
    );
    return {
      message: "Venues fetched successfully",
      data: {
        items: venues,
        total,
        page: pagination.page,
        limit: pagination.limit,
        totalPages: Math.ceil(total / pagination.limit),
      },
    };
  }

  @Patch(":id/mark-welcome-seen")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.TEAM_MEMBER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Mark welcome screen as seen for a venue (Partner only)",
  })
  async markWelcomeSeen(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    const partnerId = user.role === "team_member" ? user.partnerId : user.id;
    const data = await this.venuesService.markWelcomeSeen(id, partnerId);
    return { message: "Welcome screen marked as seen", data };
  }

  @Patch(":id/pause-bookings")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "Pause or resume bookings for a venue (Partner only)",
    description:
      "Set `bookingAccept: false` to pause new bookings, `true` to resume.",
  })
  @ApiBody({
    schema: {
      type: "object",
      required: ["bookingAccept"],
      properties: { bookingAccept: { type: "boolean", example: false } },
    },
  })
  async pauseBookings(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Body("bookingAccept") bookingAccept: boolean,
  ) {
    const accept = bookingAccept === true || (bookingAccept as any) === "true";
    const data = await this.venuesService.pauseBookings(id, user.id, accept);
    const message = accept
      ? "Bookings resumed successfully"
      : "Bookings paused successfully";
    return { message, data };
  }

  @Get("my-approved-venues")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.TEAM_MEMBER)
  @ApiOperation({
    summary:
      "Get partner's approved venues ordered by newest first (Partner or Team Member JWT)",
  })
  async getMyApprovedVenues(@CurrentUser() user: any) {
    if (
      user.role === UserRole.TEAM_MEMBER &&
      user.permissions?.bookingManagement !== true
    ) {
      throw new ForbiddenException("Booking management permission is required");
    }
    // Team members carry partnerId in their token; partners use their own id
    const partnerId = user.role === "team_member" ? user.partnerId : user.id;
    const data = await this.venuesService.findApprovedByPartner(partnerId);
    return { message: "Approved venues fetched successfully", data };
  }

  @Patch(":id/services")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({ summary: "Add a service to a venue (Partner only)" })
  async addService(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() serviceDto: AddVenueServiceDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.addService(id, serviceDto, user.id);
    return { message: "Service added successfully", data };
  }

  @Patch("services/:serviceId")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @ApiOperation({ summary: "Update a venue service" })
  async updateService(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @Body() serviceDto: UpdateVenueServiceDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.updateService(
      serviceId,
      serviceDto,
      user.id,
      user.role === UserRole.ADMIN,
    );
    return { message: "Service updated successfully", data };
  }

  @Post(":venueId/services/images")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @ApiOperation({
    summary: "Upload images for an activity/service (Partner only)",
    description:
      'Creates the service if it does not exist yet, then attaches uploaded images. Pass `serviceName` (e.g. "Badminton") as a form field along with image files.',
  })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["serviceName"],
      properties: {
        serviceName: { type: "string", example: "Badminton" },
        categoryId: {
          type: "string",
          format: "uuid",
          description: "Category UUID — sets category_id on the service",
        },
        amenities: {
          type: "string",
          description: 'JSON string array e.g. ["Free Parking","WiFi"]',
        },
        replaceImages: {
          type: "string",
          example: "true",
          description:
            "When true, replace existing service images instead of appending",
        },
        images: { type: "array", items: { type: "string", format: "binary" } },
      },
    },
  })
  @UseInterceptors(
    FilesInterceptor("images", 12, {
      limits: { fileSize: 5 * 1024 * 1024 },
      storage: memoryStorage(),
    }),
  )
  async uploadServiceImages(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @CurrentUser() user: any,
    @UploadedFiles() files: Express.Multer.File[],
    @Body()
    body: {
      serviceName: string;
      categoryId?: string;
      amenities?: string;
      replaceImages?: string;
    },
  ) {
    const urls = await this.cloudinaryService.uploadFiles(
      files,
      "activ/services",
      "image",
    );

    let amenities: string[] | undefined;
    if (body.amenities) {
      try {
        const parsed = JSON.parse(body.amenities);
        amenities = Array.isArray(parsed)
          ? parsed.filter((a) => typeof a === "string")
          : undefined;
      } catch {
        amenities = undefined;
      }
    }

    const data = await this.venuesService.uploadServiceImages(
      venueId,
      body.serviceName,
      urls,
      user.id,
      user.role,
      body.categoryId,
      amenities,
      body.replaceImages === "true",
    );
    return { message: "Service images uploaded successfully", data };
  }

  @Patch("services/:serviceId/cover")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Set cover photo for an activity/service (Partner only)",
  })
  async setServiceCover(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @Body() body: { imageUrl: string },
  ) {
    const data = await this.venuesService.setServiceCover(
      serviceId,
      body.imageUrl,
      user.id,
    );
    return { message: "Cover photo set successfully", data };
  }

  @Delete("services/:serviceId/images")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Delete an image from an activity/service (Partner only)",
  })
  async deleteServiceImage(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @Body() body: { imageUrl: string },
  ) {
    const data = await this.venuesService.deleteServiceImage(
      serviceId,
      body.imageUrl,
      user.id,
    );
    return { message: "Service image deleted successfully", data };
  }

  @Delete("services/:serviceId")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Remove a service from a venue (Partner only)" })
  async removeService(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
  ) {
    await this.venuesService.removeService(serviceId, user.id);
    return { message: "Service removed successfully", data: null };
  }

  @Delete("images/:imageId")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Remove a venue or activity photo" })
  async removeImage(
    @Param("imageId", ParseUUIDPipe) imageId: string,
    @CurrentUser() user: any,
  ) {
    await this.venuesService.removeImage(imageId, user.id, user.role === UserRole.ADMIN);
    return { message: "Image removed successfully", data: null };
  }

  @Patch("images/:imageId/set-primary")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @ApiOperation({ summary: "Set a primary venue photo or activity cover" })
  async setPrimaryImage(
    @Param("imageId", ParseUUIDPipe) imageId: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.setPrimaryImage(imageId, user.id, user.role === UserRole.ADMIN);
    return { message: "Primary image set successfully", data };
  }

  // ============ Venue Activities (Partner "Add New Activity" wizard) ============

  @Post(":venueId/activities")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary:
      "Step 1 — Select activity: create or resume a draft activity for a category",
    description:
      "Picking a category that already has a draft/pending/approved activity resumes it instead of duplicating. Picking one that was rejected restarts it as a fresh draft.",
  })
  async createActivity(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @Body() dto: CreateVenueActivityDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.createActivity(venueId, user.id, dto);
    return { message: "Activity created successfully", data };
  }

  @Post(":venueId/activities/full")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "Add New Activity — single combined submission (mobile wizard)",
    description:
      "Accepts everything the wizard collects in one multipart call: category, images, answers, amenities, " +
      "and day-wise timing. action=draft leaves it editable; action=submit validates minimums (4+ images, " +
      "1+ amenity, required answers) and sends it for admin review.",
  })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      required: ["categoryId", "action"],
      properties: {
        categoryId: { type: "string", format: "uuid" },
        action: { type: "string", enum: ["draft", "submit"] },
        answers: {
          type: "string",
          description: 'JSON string: [{"questionId":"uuid","answer":"..."}]',
        },
        amenities: {
          type: "string",
          description:
            'JSON string array of amenity names: ["Free Parking","WiFi"]',
        },
        timing: {
          type: "string",
          description:
            'JSON string keyed by day name: {"Monday":[{"open_time":"09:00 AM","close_time":"07:00 PM","slot_price":"500","discounted_price":"400","max_members":"10"}]}',
        },
        images: { type: "array", items: { type: "string", format: "binary" } },
      },
    },
  })
  @UseInterceptors(
    FilesInterceptor("images", 12, {
      storage: memoryStorage(),
    }),
  )
  async submitFullActivity(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @CurrentUser() user: any,
    @UploadedFiles() files: Express.Multer.File[],
    @Body()
    body: {
      categoryId: string;
      action: "draft" | "submit";
      answers?: string;
      amenities?: string;
      timing?: string;
    },
  ) {
    if (!body.categoryId)
      throw new BadRequestException("categoryId is required");
    if (body.action !== "draft" && body.action !== "submit") {
      throw new BadRequestException('action must be "draft" or "submit"');
    }

    const imageUrls = await this.cloudinaryService.uploadFiles(
      files,
      "activ/services",
      "image",
    );

    const parseJsonArray = (raw?: string): any[] => {
      if (!raw) return [];
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    };

    const parseJsonObject = (raw?: string): Record<string, any> => {
      if (!raw) return {};
      try {
        const parsed = JSON.parse(raw);
        return typeof parsed === "object" && parsed !== null ? parsed : {};
      } catch {
        return {};
      }
    };

    const answers = parseJsonArray(body.answers);
    const amenities = parseJsonArray(body.amenities).filter(
      (a) => typeof a === "string",
    );
    const timing = parseJsonObject(body.timing);

    const data = await this.venuesService.submitFullActivity(
      venueId,
      user.id,
      { categoryId: body.categoryId, action: body.action },
      imageUrls,
      answers,
      amenities,
      timing,
    );

    const message =
      body.action === "submit"
        ? "Activity submitted for review successfully"
        : "Activity saved as draft";

    return { message, data };
  }

  @Get(":venueId/activities/full")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary:
      "Full activity list — all activities with category info, imageUrls, description & stats",
  })
  async getVenueActivitiesFull(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.findVenueActivitiesFull(
      venueId,
      user.id,
    );
    return { message: "Activities fetched successfully", data };
  }

  @Get(":venueId/activities")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary:
      "Activity Management — list activities for a venue with booking count & earnings",
  })
  @ApiQuery({
    name: "status",
    required: false,
    enum: ["active", "in_review", "draft", "inactive"],
  })
  async getVenueActivities(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @CurrentUser() user: any,
    @Query("status") status?: "active" | "in_review" | "draft" | "inactive",
  ) {
    const data = await this.venuesService.findVenueActivities(
      venueId,
      user.id,
      status,
    );
    return { message: "Activities fetched successfully", data };
  }

  @Post("activities/:serviceId/images")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @ApiOperation({
    summary:
      "Upload images for an activity",
  })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        images: { type: "array", items: { type: "string", format: "binary" } },
        replaceImages: { type: "string", example: "true" },
      },
    },
  })
  @UseInterceptors(
    FilesInterceptor("images", 12, {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadActivityImages(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @UploadedFiles() files: Express.Multer.File[],
    @Body("replaceImages") replaceImages?: string,
  ) {
    if (!files?.length) {
      throw new BadRequestException("Please select at least one image");
    }
    const imageMetadata = files.map((file) => ({
      originalName: String(file.originalname || "image").trim(),
      contentHash: createHash("sha256").update(file.buffer).digest("hex"),
    }));
    const replacing = replaceImages === "true";
    await this.venuesService.assertActivityImageFilesUniqueForUpload(
      serviceId,
      user.id,
      imageMetadata,
      user.role === UserRole.ADMIN,
      replacing,
      async url => {
        try {
          const { bytes } = await this.cloudinaryService.downloadDocument(url);
          return createHash("sha256").update(bytes).digest("hex");
        } catch (error) {
          if (error instanceof BadRequestException || error instanceof NotFoundException) return undefined;
          throw error;
        }
      },
    );
    const urls = await this.cloudinaryService.uploadFiles(
      files,
      "activ/services",
      "image",
    );
    const data = await this.venuesService.uploadActivityImages(
      serviceId,
      urls,
      user.id,
      replacing,
      user.role === UserRole.ADMIN,
      imageMetadata,
    );
    return { message: "Activity images uploaded successfully", data };
  }

  @Delete("activities/:serviceId/images")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Step 3 — Delete one image from an activity" })
  async deleteActivityImage(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @Body() body: { imageUrl: string },
  ) {
    const data = await this.venuesService.deleteServiceImage(
      serviceId,
      body.imageUrl,
      user.id,
    );
    return { message: "Activity image deleted successfully", data };
  }

  @Get("activities/:serviceId/questions")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary:
      "Step 4 — Get the activity's category question set, with any answers already saved",
  })
  async getActivityQuestions(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.getActivityQuestions(
      serviceId,
      user.id,
    );
    return { message: "Activity questions fetched successfully", data };
  }

  @Post("activities/:serviceId/questions/:questionId/file")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiConsumes("multipart/form-data")
  @UseInterceptors(
    FileInterceptor("file", {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024 },
    }),
  )
  async uploadActivityAnswerFile(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @Param("questionId", ParseUUIDPipe) questionId: string,
    @CurrentUser() user: any,
    @UploadedFile() file: Express.Multer.File,
  ) {
    const questions = await this.venuesService.getActivityQuestions(
      serviceId,
      user.id,
    );
    if (
      !questions.some(
        (question) =>
          question.id === questionId &&
          question.questionType?.toLowerCase() === "file",
      )
    ) {
      throw new BadRequestException(
        "File question does not belong to this activity",
      );
    }
    if (
      !file ||
      !["application/pdf", "image/jpeg", "image/png"].includes(file.mimetype)
    ) {
      throw new BadRequestException(
        "Please select a PDF, JPG or PNG file under 5 MB",
      );
    }
    const url = await this.cloudinaryService.uploadFile(
      file,
      "activ/activity-answers",
      "auto",
    );
    return {
      message: "Activity document uploaded successfully",
      data: { url },
    };
  }

  @Post("activities/:serviceId/answers")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Step 4 — Save / upsert activity-specific question answers",
  })
  @ApiBody({
    schema: {
      type: "object",
      properties: {
        answers: {
          type: "array",
          items: {
            type: "object",
            properties: {
              questionId: { type: "string", format: "uuid" },
              answer: {
                description:
                  "Any value: string, number, boolean, or array for multi-select",
              },
            },
          },
        },
      },
    },
  })
  async saveActivityAnswers(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @Body() body: { answers: Array<{ questionId: string; answer: any }> },
  ) {
    const data = await this.venuesService.saveActivityAnswers(
      serviceId,
      body.answers,
      user.id,
    );
    return { message: "Activity answers saved successfully", data };
  }

  @Patch("activities/:serviceId/amenities")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "Step 5 — Save amenities for the activity (minimum 1 required)",
  })
  async setActivityAmenities(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @Body() dto: SetActivityAmenitiesDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.setActivityAmenities(
      serviceId,
      dto,
      user.id,
    );
    return { message: "Activity amenities saved successfully", data };
  }

  @Get("activities/:serviceId")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary:
      "Step 8 — Combined review payload: images + amenities + answers + slots",
  })
  async getActivityDetail(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.getActivityDetail(serviceId, user.id);
    return { message: "Activity details fetched successfully", data };
  }

  @Get("activities/:serviceId/management")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.TEAM_MEMBER)
  async getActivityManagement(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
  ) {
    if (
      user.role === UserRole.TEAM_MEMBER &&
      user.permissions?.bookingManagement !== true
    ) {
      throw new ForbiddenException("Booking management permission is required");
    }
    const partnerId =
      user.role === UserRole.TEAM_MEMBER ? user.partnerId : user.id;
    return {
      data: await this.venuesService.getActivityManagement(
        serviceId,
        partnerId,
      ),
    };
  }

  @Patch("activities/:serviceId/management")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  async updateActivityManagement(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @Body() dto: ManageActivityDto,
  ) {
    const updated = await this.venuesService.updateActivityManagement(
      serviceId,
      user.id,
      dto,
    );
    return {
      message: "Activity updated successfully",
      data: {
        isActive: updated.is_active,
        status: updated.status.toLowerCase(),
      },
    };
  }

  @Delete("activities/:serviceId/management")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  async archiveActivity(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
  ) {
    await this.venuesService.updateActivityManagement(
      serviceId,
      user.id,
      {},
      true,
    );
    return { message: "Activity deleted. Existing bookings are preserved." };
  }

  @Post("activities/:serviceId/save-draft")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      '"Save as Draft" button — explicit confirmation, activity stays editable',
  })
  async saveActivityDraft(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.saveActivityDraft(serviceId, user.id);
    return { message: "Activity saved as draft", data };
  }

  @Post("activities/:serviceId/submit")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      '"Submit for review" button — validates minimums, draft/rejected -> pending',
  })
  async submitActivityForReview(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.submitActivityForReview(
      serviceId,
      user.id,
    );
    return { message: "Activity submitted for review successfully", data };
  }

  @Patch("activities/:serviceId/toggle-active")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "Pause or resume an approved activity (Active <-> Inactive)",
  })
  @ApiBody({
    schema: {
      type: "object",
      required: ["isActive"],
      properties: {
        isActive: { type: "boolean", example: false },
        reason: {
          type: "string",
          example: "Maintenance / Repair",
          description: "Only used when pausing (isActive: false)",
        },
      },
    },
  })
  async toggleActivityActive(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @Body("isActive") isActive: boolean,
    @Body("reason") reason?: string,
  ) {
    const active = isActive === true || (isActive as any) === "true";
    const data = await this.venuesService.toggleActivityActive(
      serviceId,
      user.id,
      active,
      reason,
    );
    const message = active
      ? "Activity activated successfully"
      : "Activity paused successfully";
    return { message, data };
  }

  // ============ Walk-In Slot Booking ============

  @Get(":venueId/activities/:serviceId/slots")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "Get slot availability grid for a date (Partner only)",
  })
  @ApiQuery({ name: "date", required: true, description: "YYYY-MM-DD" })
  @ApiQuery({
    name: "court",
    required: false,
    description: "Court name (for activities with courts)",
  })
  async getActivitySlots(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @Query("date") date: string,
    @Query("court") court?: string,
  ) {
    if (!date)
      throw new BadRequestException(
        "date query param is required (YYYY-MM-DD)",
      );
    const data = await this.venuesService.getActivitySlots(
      venueId,
      serviceId,
      user.id,
      date,
      court,
    );
    return { message: "Slots fetched successfully", data };
  }

  @Post(":venueId/activities/:serviceId/walk-in")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "Reserve walk-in slot(s) for a participant (Partner only)",
  })
  async createWalkIn(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @Body() dto: CreateWalkInReservationDto,
  ) {
    const data = await this.venuesService.createWalkIn(
      venueId,
      serviceId,
      user.id,
      dto,
    );
    return { message: "Walk-in slot reserved successfully", data };
  }

  @Get(":venueId/activities/:serviceId/walk-in")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "List walk-in reservations for an activity (Partner only)",
  })
  @ApiQuery({
    name: "date",
    required: false,
    description: "Filter by date YYYY-MM-DD",
  })
  async getWalkIns(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @CurrentUser() user: any,
    @Query("date") date?: string,
  ) {
    const data = await this.venuesService.getWalkIns(
      venueId,
      serviceId,
      user.id,
      date,
    );
    return { message: "Walk-in reservations fetched successfully", data };
  }

  @Get(":venueId/activities/:serviceId/walk-in/:reservationId")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "Get a single walk-in reservation detail (Partner only)",
  })
  async getWalkIn(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @Param("reservationId", ParseUUIDPipe) reservationId: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.getWalkIn(
      venueId,
      serviceId,
      reservationId,
      user.id,
    );
    return { message: "Reservation fetched successfully", data };
  }

  @Delete(":venueId/activities/:serviceId/walk-in/:reservationId")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Release a walk-in reservation — slot returns to ACTIV (Partner only)",
  })
  async releaseWalkIn(
    @Param("venueId", ParseUUIDPipe) venueId: string,
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @Param("reservationId", ParseUUIDPipe) reservationId: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.releaseWalkIn(
      venueId,
      serviceId,
      reservationId,
      user.id,
    );
    return { message: "Walk-in reservation released successfully", data };
  }

  // ============ Admin Endpoints ============

  @Post("admin/:id/images")
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  @UseInterceptors(FilesInterceptor("images", 12, {
    storage: memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
  }))
  async uploadVenueImages(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    if (!files?.length) throw new BadRequestException("Please select at least one image");
    const uploadedHashes = files.map((f) =>
      createHash("sha256").update(f.buffer).digest("hex"),
    );
    if (new Set(uploadedHashes).size !== uploadedHashes.length) {
      throw new BadRequestException("Upload different image.");
    }
    const venue = await this.venuesService.findOne(id);
    const existingUrls: string[] = (venue?.images ?? [])
      .map((img: any) => img.imageUrl)
      .filter(Boolean);
    if (existingUrls.length > 0) {
      const existingHashes = new Set(
        (
          await Promise.all(
            existingUrls.map(async (url) => {
              const match = /#sha256=([a-f0-9]{64})/i.exec(url);
              if (match) return match[1];
              try {
                const res = await fetch(url);
                if (!res.ok) return null;
                const buf = Buffer.from(await res.arrayBuffer());
                return createHash("sha256").update(buf).digest("hex");
              } catch {
                return null;
              }
            }),
          )
        ).filter(Boolean),
      );
      if (uploadedHashes.some((h) => existingHashes.has(h))) {
        throw new BadRequestException("Upload different image.");
      }
    }
    const rawUrls = await this.cloudinaryService.uploadFiles(files, "activ/venues", "image");
    const urls = rawUrls.map((url, i) => `${url}#sha256=${uploadedHashes[i]}`);
    return { data: await this.venuesService.addImages(id, urls, user.id, true) };
  }

  @Patch("admin/:id/answers/:answerId")
  @Roles(UserRole.ADMIN)
  @ApiBearerAuth()
  async editVenueAnswer(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("answerId", ParseUUIDPipe) answerId: string,
    @Body("answer") answer: unknown,
  ) {
    if (answer == null) throw new BadRequestException("An answer is required");
    await this.venuesService.editAdminAnswer(id, answerId, answer);
    return { message: "Answer saved successfully" };
  }

  @Post("admin/create")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: "Create a new venue on behalf of a partner (Admin only)",
  })
  async adminCreate(@Body() dto: AdminCreateVenueDto) {
    const data = await this.venuesService.create(dto, dto.partnerId, {
      rejectDuplicates: true,
    });
    return { message: "Venue created successfully", data };
  }

  @Get("admin/all")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: "Get all venues (Admin only)" })
  async findAll(@Query() query: AdminVenuesQueryDto) {
    const [venues, total] = await this.venuesService.findAll(
      query,
      query.status,
      query.categoryId,
      query.partnerId,
      query,
    );
    return {
      message: "Venues fetched successfully",
      data: {
        items: venues,
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  @Get("admin/pending")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: "Get all pending venues (Admin only)" })
  async getPendingVenues(@Query() pagination: PaginationDto) {
    const [venues, total] = await this.venuesService.findAll(
      pagination,
      VenueStatus.PENDING,
    );
    return {
      message: "Pending venues fetched successfully",
      data: {
        items: venues,
        total,
        page: pagination.page,
        limit: pagination.limit,
        totalPages: Math.ceil(total / pagination.limit),
      },
    };
  }

  @Get("admin/stats")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: "Get venue statistics (Admin only)" })
  async getStats() {
    const data = await this.venuesService.getVenueStats();
    return { message: "Venue stats fetched successfully", data };
  }

  @Patch("admin/:id/approval")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: "Approve or reject a venue (Admin only)" })
  async processApproval(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() approvalDto: VenueApprovalDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.processApproval(
      id,
      approvalDto,
      user.id,
    );
    return {
      message: `Venue ${approvalDto.status} successfully`,
      data,
    };
  }

  @Patch("admin/:id/live")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: "Make an approved venue visible to users (Admin only)",
  })
  async makeLive(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.makeLive(id, user.id);
    return { message: "Venue is now live", data };
  }

  @Post("admin/:id/live-details-email")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: "Ask a partner to complete details before going live",
  })
  async requestLiveDetailsEmail(@Param("id", ParseUUIDPipe) id: string) {
    await this.venuesService.requestLiveDetailsEmail(id);
    return { message: "Partner was asked to complete the remaining details" };
  }

  @Get("admin/:id")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary:
      "Get complete venue details for admin review, including unapproved venues",
  })
  async findAdminVenue(@Param("id", ParseUUIDPipe) id: string) {
    const data = await this.venuesService.findAdminVenue(id);
    return { message: "Venue fetched successfully", data };
  }

  @Get("admin/activities/pending")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: "List activity submissions by review status (Admin only)",
  })
  async getPendingActivities(@Query() pagination: ActivityReviewQueryDto) {
    const [items, total] = await this.venuesService.findPendingActivities(
      pagination,
      pagination.status,
    );
    return {
      message: "Activity submissions fetched successfully",
      data: {
        items,
        total,
        page: pagination.page,
        limit: pagination.limit,
        totalPages: Math.ceil(total / pagination.limit),
      },
    };
  }

  @Patch("admin/activities/:serviceId/approval")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: "Approve or reject an activity (Admin only)" })
  async processActivityApproval(
    @Param("serviceId", ParseUUIDPipe) serviceId: string,
    @Body() dto: ActivityApprovalDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.processActivityApproval(
      serviceId,
      dto,
      user.id,
    );
    return { message: `Activity ${dto.status} successfully`, data };
  }

  // ============ Venue Update Requests ============

  @Post(":id/update-request")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: "Submit a venue info update request (Partner only)",
  })
  async submitVenueUpdateRequest(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SubmitVenueUpdateDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.submitVenueUpdateRequest(
      id,
      user.id,
      dto,
    );
    return { message: "Venue update request submitted successfully", data };
  }

  @Get("update-requests/my")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "Get partner's own venue update requests (Partner only)",
  })
  async getMyVenueUpdateRequests(@CurrentUser() user: any) {
    const data = await this.venuesService.findMyVenueUpdateRequests(user.id);
    return { message: "Venue update requests fetched successfully", data };
  }

  @Get("update-requests")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: "Get all venue update requests (Admin only)" })
  @ApiQuery({ name: "status", enum: VenueUpdateRequestStatus, required: false })
  async findAllVenueUpdateRequests(
    @Query() pagination: PaginationDto,
    @Query("status") status?: VenueUpdateRequestStatus,
  ) {
    const [items, total] = await this.venuesService.findAllVenueUpdateRequests(
      pagination,
      status,
    );
    return {
      message: "Venue update requests fetched successfully",
      data: {
        items,
        total,
        page: pagination.page,
        limit: pagination.limit,
        totalPages: Math.ceil(total / pagination.limit),
      },
    };
  }

  @Get("update-requests/:requestId")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @ApiOperation({
    summary: "Get single venue update request by ID (Admin only)",
  })
  async findOneVenueUpdateRequest(
    @Param("requestId", ParseUUIDPipe) requestId: string,
  ) {
    const data = await this.venuesService.findOneVenueUpdateRequest(requestId);
    return { message: "Venue update request fetched successfully", data };
  }

  @Patch("update-requests/:requestId/approve")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Approve venue update request and apply changes to the live venue (Admin only)",
  })
  async approveVenueUpdateRequest(
    @Param("requestId", ParseUUIDPipe) requestId: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.approveVenueUpdateRequest(
      requestId,
      user.id,
    );
    return {
      message: "Venue update request approved and applied successfully",
      data,
    };
  }

  @Patch("update-requests/:requestId/reject")
  @ApiBearerAuth()
  @Roles(UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reject venue update request (Admin only)" })
  async rejectVenueUpdateRequest(
    @Param("requestId", ParseUUIDPipe) requestId: string,
    @Body() dto: ReviewVenueUpdateDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.rejectVenueUpdateRequest(
      requestId,
      dto,
      user.id,
    );
    return { message: "Venue update request rejected successfully", data };
  }

  // ============ Public / User Endpoints ============

  @Get()
  @Public()
  @ApiOperation({ summary: "Get all approved venues (Public)" })
  @ApiQuery({ name: "categoryId", required: false })
  async findApproved(
    @Query() pagination: PaginationDto,
    @Query("categoryId") categoryId?: string,
  ) {
    const [venues, total] = await this.venuesService.findApproved(
      pagination,
      categoryId,
    );
    return {
      message: "Venues fetched successfully",
      data: {
        items: venues,
        total,
        page: pagination.page,
        limit: pagination.limit,
        totalPages: Math.ceil(total / pagination.limit),
      },
    };
  }

  @Get(":id")
  @Public()
  @ApiOperation({ summary: "Get venue details by ID (Public)" })
  async findOne(@Param("id", ParseUUIDPipe) id: string) {
    const data = await this.venuesService.findPublicVenue(id);
    return { message: "Venue fetched successfully", data };
  }

  @Get(":id/legal")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER)
  @ApiOperation({
    summary: "Get saved legal details and document URLs for own venue",
  })
  async getLegalInfo(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.getLegalInfo(id, user.id);
    return { message: "Legal information fetched successfully", data };
  }

  @Patch(":id")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @ApiOperation({
    summary: "Update venue (Partner can update own, Admin can update any)",
    description: "Partners submit changes to approved venue details through the venue update request endpoint.",
  })
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() updateVenueDto: UpdateVenueDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.venuesService.update(id, updateVenueDto, user);
    return { message: "Venue updated successfully", data };
  }

  @Delete(":id")
  @ApiBearerAuth()
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Delete venue (Partner can delete own, Admin can delete any)",
    description:
      "Admin deletion permanently removes the venue and its associated data in one request. Active bookings block permanent deletion. Partner deletion archives the venue and disables new bookings.",
  })
  async remove(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    const result = await this.venuesService.remove(id, user);
    return {
      message: result.permanentlyDeleted
        ? "Venue permanently deleted successfully"
        : "Venue archived successfully",
      data: result,
    };
  }
}
