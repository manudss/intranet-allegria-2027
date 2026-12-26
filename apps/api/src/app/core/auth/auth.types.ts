import { IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class LoginDto {
  @ApiProperty({ example: 'admin@allegria.local' })
  @IsString()
  @MaxLength(254)
  @Matches(/^[^@\s]+@[^@\s]+\.[^@\s]+$/)
  email!: string;

  @ApiProperty({ example: '*******' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}

export class TestVerificationDto {
  @IsString()
  @MaxLength(254)
  @Matches(/^[^@\s]+@[^@\s]+\.[^@\s]+$/)
  email!: string;

  @IsString()
  @Matches(/^[0-9]{6}$/)
  otp!: string;
}

export class AuthMailRequestDto {
  @IsString()
  @MaxLength(254)
  @Matches(/^[^@\s]+@[^@\s]+\.[^@\s]+$/)
  email!: string;

  @IsIn(['web', 'mobile'])
  surface!: 'web' | 'mobile';
}

export class PasswordResetDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;
}

export class CreateUserDto {
  @ApiProperty({ example: 'coordinateur.lyon@allegria.local' })
  @IsString()
  @MaxLength(254)
  @Matches(/^[^@\s]+@[^@\s]+\.[^@\s]+$/)
  email!: string;

  @ApiProperty({ example: 'Passw0rd#Secure' })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateUserDto {
  @ApiPropertyOptional({ example: 'NouveauPass#2027' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password?: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateRoleDto {
  @ApiProperty({ example: 'HEALTH' })
  code!: string;

  @ApiProperty({ example: 'Equipe medicale' })
  label!: string;
}

export class AssignRoleDto {
  @ApiProperty({ example: 2 })
  roleId!: number;
}


