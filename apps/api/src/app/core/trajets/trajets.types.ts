import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { TrajetStatus } from '../entities';

export class VigilanceDto {
  @ApiProperty() @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @ApiProperty() @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @ApiProperty({ example: 'Traversée de route' }) @IsString() @MinLength(1) @MaxLength(120) label!: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

export class SaveTrajetDto {
  @ApiProperty({ example: 'Salle des fêtes vers restaurant scolaire' })
  @IsString() @MinLength(2) @MaxLength(150)
  name!: string;

  @ApiProperty() @IsInt() @Min(1) fromPlaceId!: number;
  @ApiProperty() @IsInt() @Min(1) toPlaceId!: number;

  @ApiPropertyOptional({ enum: TrajetStatus }) @IsOptional() @IsEnum(TrajetStatus) status?: TrajetStatus;

  @ApiPropertyOptional({
    description: 'Liste de points [longitude, latitude] du tracé, dans l\'ordre. null ou vide : pas de tracé.',
    example: [[4.3872, 45.4397], [4.3901, 45.4372]],
    nullable: true,
  })
  @IsOptional() @IsArray() @ArrayMaxSize(2000)
  coordinates?: [number, number][] | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(300, { each: true })
  steps?: string[];

  @ApiPropertyOptional({ type: [VigilanceDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => VigilanceDto)
  vigilances?: VigilanceDto[];

  @ApiPropertyOptional({ example: 3, description: 'Allure du groupe en km/h (défaut 3).' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(0.5) @Max(10)
  walkSpeedKmh?: number;

  @ApiPropertyOptional({ example: 10, description: 'Marge en minutes (défaut 10).' })
  @IsOptional() @IsInt() @Min(0) @Max(120)
  marginMinutes?: number;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}
