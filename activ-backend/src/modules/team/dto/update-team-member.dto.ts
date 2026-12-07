import { ApiPropertyOptional, PartialType, PickType } from '@nestjs/swagger';
import { IsBoolean, IsOptional, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CreateTeamMemberDto } from './create-team-member.dto';

class UpdatePermissionsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  bookingManagement?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  pricingControl?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  analyticsView?: boolean;
}

export class UpdateTeamMemberDto extends PartialType(
  PickType(CreateTeamMemberDto, ['fullName', 'phone', 'role'] as const),
  { skipNullProperties: false },
) {
  @ApiPropertyOptional({ type: UpdatePermissionsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdatePermissionsDto)
  permissions?: UpdatePermissionsDto;
}
