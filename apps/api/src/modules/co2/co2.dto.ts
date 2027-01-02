import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { CEMT_CLASSES, CO2_FUELS, CO2_SHARING_KEYS, type Co2Sharing } from '@gaf/checklist-schema';

const FUELS = CO2_FUELS.map((f) => f.key);
const amount = () => (target: object, key: string) => {
  for (const d of [IsOptional(), IsNumber({ maxDecimalPlaces: 2 }), Min(0), Max(9_999_999)]) d(target, key);
};
const when = () => (target: object, key: string) => {
  for (const d of [IsOptional(), Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, { message: 'Enter a valid date.' })]) d(target, key);
};

/** The fields of a trip. Which ones a complete trip needs is decided by `co2Errors`, so an unfinished trip can be kept. */
export class Co2TripDto {
  @IsOptional() @IsBoolean() loaded?: boolean;
  @when() departedAt?: string;
  @when() arrivedAt?: string;
  @IsOptional() @IsString() @MaxLength(120) origin?: string;
  @IsOptional() @IsString() @MaxLength(120) destination?: string;
  @amount() fuelStart?: number;
  @amount() bunkered?: number;
  @amount() fuelEnd?: number;
  @amount() litres?: number;
  @amount() km?: number;
  @IsOptional() @IsIn(FUELS) fuel?: string;
  @amount() tons?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100_000) passengers?: number;
}
export class SaveCo2TripDto extends Co2TripDto {
  @IsUUID() vesselId!: string;
  /** Keep it as unfinished, to complete later. */
  @IsOptional() @IsBoolean() draft?: boolean;
}
export class Co2ImportRowDto extends Co2TripDto {
  /** The line in the client's file, to say which one was refused. */
  @IsInt() @Min(1) line!: number;
}
export class ImportCo2TripsDto {
  @IsUUID() vesselId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => Co2ImportRowDto) rows!: Co2ImportRowDto[];
}
export class Co2ShipDto {
  @IsOptional() @IsIn(FUELS) defaultFuel?: string;
  @IsOptional() @IsIn(CEMT_CLASSES) cemtClass?: string;
  @IsOptional() @IsInt() @Min(7) @Max(90) reminderDays?: number;
  /** What ports may see. Left out: the choice stays as it is. */
  @IsOptional() @IsIn(CO2_SHARING_KEYS) sharing?: Co2Sharing;
}
export class StaffCo2ShipDto extends Co2ShipDto {
  @IsOptional() @IsDateString({ strict: true }) signedUpOn?: string;
}
export class Co2SettingsDto {
  @IsInt() @Min(30) @Max(400) compliantDays!: number;
  @IsBoolean() autoReminders!: boolean;
}
