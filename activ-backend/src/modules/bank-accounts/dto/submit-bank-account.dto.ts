import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

export const SUPPORTED_BANK_ACCOUNT_TYPES = [
  'Savings Account',
  'Current Account',
  'Salary Account',
  'Zero Balance Account / BSBDA',
] as const;

export type SupportedBankAccountType = (typeof SUPPORTED_BANK_ACCOUNT_TYPES)[number];

export const ALLOWED_BANK_ACCOUNT_TYPES_INPUT = [
  ...SUPPORTED_BANK_ACCOUNT_TYPES,
  'Saving Account', // legacy backward compatibility
] as const;

export class SubmitBankAccountDto {
  @ApiProperty({ example: 'Rahul Sharma' })
  @IsNotEmpty()
  @IsString()
  accountHolderName: string;

  @ApiProperty({ example: 'HDFC Bank' })
  @IsNotEmpty()
  @IsString()
  bankName: string;

  @ApiProperty({ example: '1234567890' })
  @Matches(/^[0-9]{6,20}$/, { message: 'Account number must contain 6 to 20 digits' })
  @IsNotEmpty()
  @IsString()
  accountNumber: string;

  @ApiProperty({ example: 'HDFC0001234' })
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'Invalid IFSC code' })
  @IsNotEmpty()
  @IsString()
  ifscCode: string;

  @ApiProperty({
    example: 'Savings Account',
    enum: SUPPORTED_BANK_ACCOUNT_TYPES,
    description: 'Account type eligible for Razorpay settlements: Savings Account, Current Account, Salary Account, Zero Balance Account / BSBDA',
  })
  @IsIn(ALLOWED_BANK_ACCOUNT_TYPES_INPUT, {
    message:
      'accountType must be one of the following eligible settlement account types: Savings Account, Current Account, Salary Account, Zero Balance Account / BSBDA',
  })
  @IsNotEmpty()
  @IsString()
  accountType: string;

  @ApiPropertyOptional({ example: 'Kormangala, Bengaluru' })
  @IsOptional()
  @IsString()
  branchName?: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  isPrimary?: boolean;
}
