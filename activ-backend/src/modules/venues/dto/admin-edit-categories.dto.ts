import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsDefined, IsInt, IsNumber, IsObject,
  IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

class ActivitySlotDto {
  @Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  open: string;

  @Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  close: string;

  @IsString()
  @Matches(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/)
  day: string;

  @IsInt()
  @Min(1)
  @Max(2147483647)
  capacity: number;

  @IsNumber()
  @Min(0.01)
  price: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  discountedPrice?: number;
}

class ActivityAnswerDto {
  @IsUUID()
  questionId: string;

  @IsDefined()
  answer: unknown;
}

class ActivityFileAnswerDto {
  @IsUUID()
  questionId: string;

  @IsInt()
  @Min(0)
  fileIndex: number;
}

class CategoryActivityDto {
  @IsUUID()
  categoryId: string;

  @IsArray()
  @ArrayUnique()
  @ArrayMinSize(4)
  @ArrayMaxSize(12)
  @IsInt({ each: true })
  @Min(0, { each: true })
  photos: number[];

  @IsArray()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ActivityAnswerDto)
  answers: ActivityAnswerDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ActivityFileAnswerDto)
  fileAnswers: ActivityFileAnswerDto[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  amenities: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(144)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ActivitySlotDto)
  slots: ActivitySlotDto[];
}

export class AdminEditCategoriesDto {
  @IsArray()
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  previousCategoryIds: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  categoryIds: string[];

  @IsArray()
  @ArrayUnique((activity: CategoryActivityDto) => activity?.categoryId)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => CategoryActivityDto)
  activities: CategoryActivityDto[];
}
