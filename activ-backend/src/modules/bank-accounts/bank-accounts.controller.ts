import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  ParseUUIDPipe,
  HttpCode,
  HttpStatus,
  Header,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { extname } from 'path';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiConsumes,
  ApiBody,
  ApiQuery,
} from '@nestjs/swagger';
import { BankAccountsService } from './bank-accounts.service';
import { SubmitBankAccountDto } from './dto/submit-bank-account.dto';
import { ReviewBankAccountDto } from './dto/review-bank-account.dto';
import { BankAccountStatus } from '../../common/domain-types';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../../common/enums/user-role.enum';
import { PaginationDto } from '../../common/dto/pagination.dto';
import { CloudinaryService } from '../cloudinary/cloudinary.service';

function validateBankDocument(file: Express.Multer.File | undefined) {
  if (!file?.buffer) throw new BadRequestException('Please upload a cancelled cheque.');
  const mime = file.mimetype.toLowerCase();
  const bytes = file.buffer;
  const valid = (mime === 'application/pdf' && bytes.subarray(0, 5).toString() === '%PDF-') ||
    (mime === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
    ((mime === 'image/jpeg' || mime === 'image/jpg') && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9);
  if (!valid) throw new BadRequestException('Cancelled cheque content does not match an allowed PDF, PNG or JPEG file.');
}

const CancelledChequeUpload = FileInterceptor('cancelledCheque', {
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.pdf'];
    cb(allowed.includes(extname(file.originalname).toLowerCase())
      ? null : new BadRequestException('Only JPG, JPEG, PNG and PDF files are allowed'),
      allowed.includes(extname(file.originalname).toLowerCase()));
  },
  storage: memoryStorage(),
});

@ApiTags('Bank Accounts')
@ApiBearerAuth()
@Controller('bank-accounts')
export class BankAccountsController {
  constructor(
    private readonly bankAccountsService: BankAccountsService,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  // ─── Partner ────────────────────────────────────────────────────────────────

  @Get('ifsc/:code')
  @Roles(UserRole.PARTNER, UserRole.ADMIN)
  @ApiOperation({ summary: 'Look up an IFSC code using Razorpay' })
  async lookupIfsc(@Param('code') code: string) {
    return { message: 'IFSC details fetched successfully', data: await this.bankAccountsService.lookupIfsc(code) };
  }

  @Post()
  @Roles(UserRole.PARTNER)
  @ApiOperation({ summary: 'Submit bank account details for verification (Partner only)' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['accountHolderName', 'bankName', 'accountNumber', 'ifscCode', 'accountType'],
      properties: {
        accountHolderName: { type: 'string', example: 'Rahul Sharma' },
        bankName:          { type: 'string', example: 'HDFC Bank' },
        accountNumber:     { type: 'string', example: '1234567890' },
        ifscCode:          { type: 'string', example: 'HDFC0001234' },
        accountType:       {
          type: 'string',
          enum: [
            'Savings Account',
            'Current Account',
            'Salary Account',
            'Zero Balance Account / BSBDA',
          ],
          example: 'Savings Account',
        },
        branchName:        { type: 'string', example: 'Kormangala, Bengaluru' },
        cancelledCheque:   { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(CancelledChequeUpload)
  async submit(
    @CurrentUser() user: any,
    @Body() dto: SubmitBankAccountDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.submitForPartner(user.id, dto, file);
  }

  @Post('admin/partners/:partnerId')
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'Submit a bank account for a partner for verification' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(CancelledChequeUpload)
  async submitAsAdmin(
    @Param('partnerId', ParseUUIDPipe) partnerId: string,
    @CurrentUser() admin: any,
    @Body() dto: SubmitBankAccountDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    await this.bankAccountsService.assertPartnerExists(partnerId);
    return this.submitForPartner(partnerId, dto, file, admin.id);
  }

  private async submitForPartner(
    partnerId: string,
    dto: SubmitBankAccountDto,
    file: Express.Multer.File,
    adminId?: string,
  ) {
    validateBankDocument(file);
    const data = await this.bankAccountsService.submit(
      partnerId, dto,
      () => this.cloudinaryService.uploadAuthenticatedFile(file, 'activ/bank-docs', 'auto'),
      adminId,
    );
    return { message: 'Bank account submitted for verification', data };
  }

  @Get('my')
  @Roles(UserRole.PARTNER)
  @ApiOperation({ summary: "Get partner's own bank account submissions" })
  async getMyBankAccounts(@CurrentUser() user: any) {
    const data = await this.bankAccountsService.findByPartner(user.id);
    return { message: 'Bank accounts fetched successfully', data };
  }

  @Patch(':id')
  @Roles(UserRole.PARTNER)
  @ApiOperation({ summary: 'Update a rejected bank account and resubmit it for verification' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(CancelledChequeUpload)
  async updateRejected(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Body() dto: SubmitBankAccountDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    validateBankDocument(file);
    const cancelledChequeUrl = await this.cloudinaryService.uploadAuthenticatedFile(file, 'activ/bank-docs', 'auto');
    const data = await this.bankAccountsService.updateRejected(
      id, user.id, dto, cancelledChequeUrl,
    );
    return { message: 'Bank account updated and resubmitted for verification', data };
  }

  @Get('summary')
  @Roles(UserRole.PARTNER)
  async summary(@CurrentUser() user: any) {
    return { message: 'Bank account summary fetched', data: await this.bankAccountsService.summary(user.id) };
  }

  @Patch(':id/mark-verified-seen')
  @Roles(UserRole.PARTNER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark verified screen as seen (Partner only)',
    description: 'Call once after showing the Bank Account Verified screen. Sets hasSeenVerifiedScreen = true so the screen is never shown again.',
  })
  async markVerifiedScreenSeen(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.bankAccountsService.markVerifiedScreenSeen(id, user.id);
    return { message: 'Verified screen marked as seen', data };
  }

  // ─── Admin ───────────────────────────────────────────────────────────────────

  @Get()
  @Roles(UserRole.ADMIN)
  @ApiOperation({ summary: 'List all bank account submissions (Admin only)' })
  @ApiQuery({ name: 'status', enum: BankAccountStatus, required: false })
  async findAll(
    @Query() pagination: PaginationDto,
    @Query('status') status?: BankAccountStatus,
  ) {
    const [items, total] = await this.bankAccountsService.findAll(pagination, status);
    return {
      message: 'Bank accounts fetched successfully',
      data: {
        items,
        total,
        page: pagination.page,
        limit: pagination.limit,
        totalPages: Math.ceil(total / pagination.limit),
      },
    };
  }

  @Get(':id')
  @Roles(UserRole.ADMIN, UserRole.PARTNER)
  @ApiOperation({ summary: 'Get bank account submission by ID' })
  async findOne(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: any) {
    const data = await this.bankAccountsService.findOne(id, user.role === UserRole.ADMIN ? undefined : user.id);
    return { message: 'Bank account fetched successfully', data };
  }

  @Get(':id/account-number')
  @Roles(UserRole.ADMIN)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Reveal a bank account number (Admin only)' })
  async revealAccountNumber(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() admin: any,
  ) {
    const accountNumber = await this.bankAccountsService.revealAccountNumber(id, admin.id);
    return { data: { accountNumber } };
  }

  @Patch(':id/review')
  @Roles(UserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a bank account submission (Admin only)' })
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewBankAccountDto,
    @CurrentUser() admin: any,
  ) {
    const data = await this.bankAccountsService.review(id, dto, admin.id);
    return { message: `Bank account ${dto.status} successfully`, data };
  }
}
