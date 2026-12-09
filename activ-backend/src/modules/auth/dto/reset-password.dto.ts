import { ApiProperty, PickType } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, Matches, MinLength } from 'class-validator';

export class ResetPasswordDto {
  @ApiProperty({ example: 'partner@example.com', description: 'Partner account email' })
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @ApiProperty({ example: '3210', description: '4-digit reset code received via email' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4}$/, { message: 'Code must be exactly 4 digits' })
  code: string;

  @ApiProperty({ example: 'NewPassword123!', description: 'New password' })
  @IsString()
  @MinLength(6)
  newPassword: string;
}

export class VerifyPasswordResetCodeDto extends PickType(ResetPasswordDto, ['email', 'code'] as const) {}
