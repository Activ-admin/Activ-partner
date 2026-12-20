import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import {
  FinancialPolicyScope,
  FinancialPolicyType,
} from "../../generated/prisma/client";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Roles } from "../../common/decorators/roles.decorator";
import { UserRole } from "../../common/enums/user-role.enum";
import {
  BankingHolidayDto,
  CreateFinancialPolicyDto,
  FinancialPolicyTargetDto,
  RemoveBankingHolidayDto,
  ResetFinancialPolicyDto,
} from "./financial-policy.dto";
import { FinancialPoliciesService } from "./financial-policies.service";

@ApiTags("Financial policies")
@ApiBearerAuth()
@Roles(UserRole.ADMIN)
@Controller("financial-policies")
export class FinancialPoliciesController {
  constructor(private readonly policies: FinancialPoliciesService) {}

  @Get()
  list(
    @Query("policyType") policyType?: FinancialPolicyType,
    @Query("scope") scope?: FinancialPolicyScope,
    @Query("cityCode") cityCode?: string,
    @Query("stateCode") stateCode?: string,
    @Query("countryCode") countryCode?: string,
    @Query("venueId") venueId?: string,
    @Query("partnerId") partnerId?: string,
    @Query("activityId") activityId?: string,
  ) {
    return this.policies.list({
      policyType,
      scope,
      cityCode,
      stateCode,
      countryCode,
      venueId,
      partnerId,
      activityId,
    });
  }

  @Get("options")
  options(@Query("venueId") venueId?: string) {
    return this.policies.options(venueId);
  }

  @Get("preview")
  preview(@Query("venueId") venueId: string, @Query("at") at?: string, @Query("activityId") activityId?: string) {
    return this.policies.preview(venueId, at, activityId);
  }

  @Post()
  create(
    @Body() dto: CreateFinancialPolicyDto,
    @CurrentUser() actor: { id?: string },
  ) {
    return this.policies.create(dto, actor?.id);
  }

  @Delete("current")
  reset(
    @Body() target: ResetFinancialPolicyDto,
    @CurrentUser() actor: { id?: string },
  ) {
    return this.policies.reset(target, actor?.id);
  }

  @Get("banking-holidays")
  holidays() {
    return this.policies.listBankingHolidays();
  }

  @Post("banking-holidays")
  saveHoliday(
    @Body() dto: BankingHolidayDto,
    @CurrentUser() actor: { id?: string },
  ) {
    return this.policies.saveBankingHoliday(dto, actor?.id);
  }

  @Delete("banking-holidays/:date")
  removeHoliday(
    @Param("date") date: string,
    @Body() dto: RemoveBankingHolidayDto,
    @CurrentUser() actor: { id?: string },
  ) {
    return this.policies.removeBankingHoliday(date, dto.reason, actor?.id);
  }
}
