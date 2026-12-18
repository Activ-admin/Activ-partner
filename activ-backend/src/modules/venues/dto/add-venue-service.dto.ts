import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';

export class AddVenueServiceDto {
  @ApiPropertyOptional({ description: 'Category of this activity' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty()
  @IsNotEmpty()
  @IsString()
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty()
  @IsNumber()
  pricePerHour: number;

  @ApiPropertyOptional({ default: 60 })
  @IsOptional()
  @IsNumber()
  minDuration?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  maxDuration?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  capacity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  imageUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateVenueServiceDto extends PartialType(AddVenueServiceDto) {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  amenities?: string[];

  @IsOptional() @IsBoolean() bookingConfigEnabled?: boolean;
  @IsOptional() @IsIn(['FLAT', 'PER_PERSON', 'PER_UNIT']) chargeModel?: 'FLAT' | 'PER_PERSON' | 'PER_UNIT';
  @IsOptional() @IsIn(['EXCLUSIVE_RESOURCE', 'SHARED_CAPACITY']) bookingMode?: 'EXCLUSIVE_RESOURCE' | 'SHARED_CAPACITY';
  @IsOptional() @IsIn(['SLOT', 'HOUR', 'ENTRY', 'SESSION', 'ROUND', 'RIDE', 'GAME', 'PACKAGE']) pricingBasis?: 'SLOT' | 'HOUR' | 'ENTRY' | 'SESSION' | 'ROUND' | 'RIDE' | 'GAME' | 'PACKAGE';
  @IsOptional() @IsIn(['RESOURCE', 'PARTICIPANT']) inventoryType?: 'RESOURCE' | 'PARTICIPANT';
  @IsOptional() @IsString() resourceType?: string;
  @IsOptional() @IsString() resourceLabelSingular?: string;
  @IsOptional() @IsString() resourceLabelPlural?: string;
  @IsOptional() @IsInt() @Min(1) @Max(1000000) resourceCount?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000000) minParticipants?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000000) maxParticipants?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000000) maxParticipantsPerResource?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000000) minResourceQuantity?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000000) maxResourceQuantity?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1440) baseSlotMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1440) durationIncrementMinutes?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1440) billingIntervalMinutes?: number;
}
