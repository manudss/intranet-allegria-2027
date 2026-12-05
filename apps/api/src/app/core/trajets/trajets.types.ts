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

export class PostDto {
  @ApiProperty() @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @ApiProperty() @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @ApiProperty({ example: 'Poste traversée' }) @IsString() @MinLength(1) @MaxLength(120) label!: string;
  @ApiProperty({ example: 2, description: 'Nombre de bénévoles attendus à ce poste.' }) @IsInt() @Min(1) @Max(50) volunteersNeeded!: number;
  @ApiPropertyOptional({ nullable: true, description: 'Consigne : que fait le bénévole à ce poste.' }) @IsOptional() @IsString() @MaxLength(500) instruction?: string | null;
}

export class RouteDto {
  @ApiProperty({ description: 'Points de passage [longitude, latitude], 2 à 25.', example: [[4.3872, 45.4397], [4.3901, 45.4372]] })
  @IsArray() @ArrayMaxSize(25)
  waypoints!: [number, number][];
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

  @ApiPropertyOptional({
    description: 'Points de passage [longitude, latitude] d\'un tracé calé sur les rues (2 à 25), recalculés entre eux. null ou absent : tracé à la main.',
    example: [[4.3872, 45.4397], [4.3901, 45.4372]],
    nullable: true,
  })
  @IsOptional() @IsArray() @ArrayMaxSize(25)
  waypoints?: [number, number][] | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(300, { each: true })
  steps?: string[];

  @ApiPropertyOptional({ type: [VigilanceDto] })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => VigilanceDto)
  vigilances?: VigilanceDto[];

  @ApiPropertyOptional({ type: [PostDto], description: 'Postes de bénévoles posés sur le trajet.' })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => PostDto)
  posts?: PostDto[];

  @ApiPropertyOptional({ example: 3, description: 'Allure du groupe en km/h (défaut 3).' })
  @IsOptional() @IsNumber({ maxDecimalPlaces: 1 }) @Min(0.5) @Max(10)
  walkSpeedKmh?: number;

  @ApiPropertyOptional({ example: 10, description: 'Marge en minutes (défaut 10).' })
  @IsOptional() @IsInt() @Min(0) @Max(120)
  marginMinutes?: number;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}
