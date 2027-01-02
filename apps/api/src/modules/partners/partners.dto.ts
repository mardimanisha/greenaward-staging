import { Transform, Type } from 'class-transformer';
import { ArrayMinSize, ArrayUnique, IsArray, IsDateString, IsEmail, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { PARTNER_API_KEYS, type PartnerApi, type SchemeKey } from '@gaf/checklist-schema';

const text = () => Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() || undefined : value ?? undefined));

export class PartnerDto {
  @text() @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @text() @IsOptional() @IsEmail() @MaxLength(200) email?: string;
  @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsIn(['sea', 'inland'], { each: true }) schemes!: SchemeKey[];
  @IsArray() @ArrayMinSize(1) @ArrayUnique() @IsIn(PARTNER_API_KEYS, { each: true }) apis!: PartnerApi[];
  @text() @IsOptional() @IsDateString({ strict: true }) expiresOn?: string;
}
export class UpdatePartnerDto extends PartnerDto {
  /** The version that was opened. */
  @IsInt() @Min(1) version!: number;
}

export const SHIP_STATUSES = ['valid', 'expired', 'withdrawn', 'left'] as const;
export class PartnerShipsQuery {
  @IsOptional() @IsIn(SHIP_STATUSES, { message: 'status must be one of: valid, expired, withdrawn, left.' }) status?: (typeof SHIP_STATUSES)[number];
  @IsOptional() @IsDateString({ strict: true }, { message: 'changedSince must be a date: YYYY-MM-DD.' }) @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'changedSince must be a date: YYYY-MM-DD.' }) changedSince?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100_000) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
}
export class PartnerCo2Query {
  @Matches(/^20\d{2}(-Q[1-4])?$/, { message: 'period must be a year or a quarter: 2026 or 2026-Q3.' }) period!: string;
}
