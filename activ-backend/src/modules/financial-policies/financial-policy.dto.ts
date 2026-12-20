import { FinancialPolicyScope, FinancialPolicyType } from '../../generated/prisma/client';
import { IsDateString, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class CreateFinancialPolicyDto {
  @IsEnum(FinancialPolicyType)
  policyType!: FinancialPolicyType;

  @IsEnum(FinancialPolicyScope)
  scope!: FinancialPolicyScope;

  @IsOptional()
  @IsString()
  cityCode?: string;

  @IsOptional()
  @IsString()
  stateCode?: string;

  @IsOptional()
  @IsString()
  countryCode?: string;

  @IsOptional()
  @IsUUID()
  venueId?: string;

  @IsOptional()
  @IsUUID()
  partnerId?: string;

  @IsOptional()
  @IsUUID()
  activityId?: string;

  @IsInt()
  @Min(0)
  @Max(10_000)
  rateBps!: number;

  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class FinancialPolicyTargetDto {
  @IsEnum(FinancialPolicyType)
  policyType!: FinancialPolicyType;

  @IsEnum(FinancialPolicyScope)
  scope!: FinancialPolicyScope;

  @IsOptional()
  @IsString()
  cityCode?: string;

  @IsOptional()
  @IsString()
  stateCode?: string;

  @IsOptional()
  @IsString()
  countryCode?: string;

  @IsOptional()
  @IsUUID()
  venueId?: string;

  @IsOptional()
  @IsUUID()
  partnerId?: string;

  @IsOptional()
  @IsUUID()
  activityId?: string;
}

export enum FinancialPolicyResetMode {
  CURRENT = 'current',
  ALL = 'all',
}

export class ResetFinancialPolicyDto extends FinancialPolicyTargetDto {
  @IsEnum(FinancialPolicyResetMode)
  mode!: FinancialPolicyResetMode;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class BankingHolidayDto {
  @IsDateString({ strict: true })
  date!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class RemoveBankingHolidayDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
