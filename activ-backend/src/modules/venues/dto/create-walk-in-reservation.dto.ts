import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsArray,
  ValidateNested,
  IsNotEmpty,
  Matches,
  IsEmail,
  IsInt,
  Min,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';

class SlotDto {
  @ApiProperty({ example: '09:00', description: 'Start time HH:mm (24h)' })
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, { message: 'startTime must be HH:mm' })
  startTime: string;

  @ApiProperty({ example: '10:00', description: 'End time HH:mm (24h)' })
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, { message: 'endTime must be HH:mm' })
  endTime: string;
}

export class CreateWalkInReservationDto {
  @ApiProperty({ example: '2026-07-10', description: 'Date YYYY-MM-DD' })
  @IsString()
  @IsNotEmpty()
  date: string;

  @ApiPropertyOptional({ example: 'Court 01', description: 'Court name (only for activities with courts)' })
  @IsOptional()
  @IsString()
  court?: string;

  @ApiProperty({ type: [SlotDto], description: 'One or more time slots to reserve' })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SlotDto)
  slots: SlotDto[];

  @ApiProperty({ example: 'Virat Kohli' })
  @IsString()
  @IsNotEmpty()
  participantName: string;

  @ApiProperty({ example: '+91 98000 00000' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^\+?[1-9]\d{9,14}$/, {
    message: 'participantPhone must be a valid phone number',
  })
  participantPhone: string;

  @ApiPropertyOptional({ example: 2, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  participantCount?: number;

  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  resourceQuantity?: number;

  @ApiPropertyOptional({ example: 'virat@example.com' })
  @IsOptional()
  @IsString()
  @ValidateIf((o) => typeof o.participantEmail === 'string' && o.participantEmail.trim().length > 0)
  @IsEmail({}, { message: 'participantEmail must be a valid email address' })
  participantEmail?: string;

  @ApiPropertyOptional({ example: 'Cash' })
  @IsOptional()
  @IsString()
  paymentMethod?: string;

  @ApiPropertyOptional({ example: 'PAID' })
  @IsOptional()
  @IsString()
  paymentStatus?: string;

  @ApiPropertyOptional({ example: 50000, description: 'Total amount in paise' })
  @IsOptional()
  amountPaise?: number;

  @ApiPropertyOptional({ example: 'Walk-in customer' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ description: 'Client-generated key used to make retries safe' })
  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}
