import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  FinancialPolicyScope,
  FinancialPolicyType,
  Prisma,
} from "../../generated/prisma/client";
import { randomUUID } from "crypto";
import { PrismaService } from "../../prisma/prisma.service";
import {
  BankingHolidayDto,
  CreateFinancialPolicyDto,
  FinancialPolicyResetMode,
  FinancialPolicyTargetDto,
  ResetFinancialPolicyDto,
} from "./financial-policy.dto";
import {
  financialPolicyMaxRateBps,
  partnerPolicyScopeApproved,
} from "./financial-policy-config";

@Injectable()
export class FinancialPoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  list(target: Partial<FinancialPolicyTargetDto>) {
    return this.prisma.financial_policy_revisions.findMany({
      where: {
        ...(target.policyType ? { policy_type: target.policyType } : {}),
        ...(target.scope ? { scope: target.scope } : {}),
        ...(target.countryCode
          ? { country_code: this.code(target.countryCode) }
          : {}),
        ...(target.stateCode
          ? { state_code: this.code(target.stateCode) }
          : {}),
        ...(target.cityCode ? { city_code: this.city(target.cityCode) } : {}),
        ...(target.venueId ? { venue_id: target.venueId } : {}),
        ...(target.partnerId ? { partner_id: target.partnerId } : {}),
        ...(target.activityId ? { activity_id: target.activityId } : {}),
      },
      orderBy: [{ created_at: "desc" }, { version: "desc" }],
    });
  }

  async options(venueId?: string) {
    const [profiles, partners, activities] = await Promise.all([
      this.prisma.partner_venue_profiles.findMany({
        where: { venues: { deleted_at: null }, city: { not: null }, state: { not: null } },
        select: { city: true, state: true },
        orderBy: [{ state: "asc" }, { city: "asc" }],
      }),
      this.prisma.partners.findMany({
        where: { deleted_at: null },
        select: { id: true, legal_name: true },
        orderBy: { legal_name: "asc" },
      }),
      venueId ? this.prisma.venue_activities.findMany({
        where: { venue_id: venueId, status: "APPROVED" },
        select: { activity_id: true, activities: { select: { name: true, sport_code: true } } },
        orderBy: { activities: { name: "asc" } },
      }) : Promise.resolve([]),
    ]);
    const locations = new Map<
      string,
      {
        countryCode: string;
        stateCode: string;
        cityCode: string;
        label: string;
      }
    >();
    for (const profile of profiles) {
      if (!profile.city?.trim() || !profile.state?.trim()) continue;
      const location = this.location("IN", profile.state, profile.city);
      const key = `${location.country_code}|${location.state_code}|${location.city_code}`;
      locations.set(key, {
        countryCode: location.country_code,
        stateCode: location.state_code,
        cityCode: location.city_code,
        label: `${profile.city.trim()}, ${profile.state.trim()}`,
      });
    }
    return {
      maxRateBps: this.maxRateBps(),
      partnerPolicyScopeApproved: this.partnerPolicyScopeApproved(),
      locations: [...locations.values()],
      partners: partners.map((partner) => ({
        id: partner.id,
        label: partner.legal_name,
      })),
      activities: activities.map((item: any) => ({
        id: item.activity_id,
        name: item.activities.name,
        category: item.activities.sport_code,
      })),
    };
  }

  listBankingHolidays() {
    return this.prisma.bankingHoliday.findMany({
      orderBy: { holidayDate: "asc" },
    });
  }

  async saveBankingHoliday(dto: BankingHolidayDto, actorId?: string) {
    const date = new Date(`${dto.date}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()))
      throw new BadRequestException("Invalid holiday date");
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.bankingHoliday.findUnique({
        where: { holidayDate: date },
      });
      if (before)
        throw new ConflictException("This banking holiday date already exists");
      const holiday = await tx.bankingHoliday.create({
        data: {
          holidayDate: date,
          name: dto.name.trim(),
          reason: dto.reason.trim(),
          createdBy: actorId,
        },
      });
      await this.audit(
        tx,
        actorId,
        "BANKING_HOLIDAY_CREATED",
        dto.date,
        before,
        holiday,
      );
      return holiday;
    });
  }

  async removeBankingHoliday(
    dateInput: string,
    reason: string,
    actorId?: string,
  ) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateInput) || !reason.trim())
      throw new BadRequestException(
        "A valid date and audit reason are required",
      );
    const date = new Date(`${dateInput}T00:00:00.000Z`);
    return this.prisma.$transaction(async (tx) => {
      const holiday = await tx.bankingHoliday.findUnique({
        where: { holidayDate: date },
      });
      if (!holiday) throw new NotFoundException("Banking holiday not found");
      await tx.bankingHoliday.delete({ where: { holidayDate: date } });
      await this.audit(
        tx,
        actorId,
        "BANKING_HOLIDAY_REMOVED",
        dateInput,
        holiday,
        { reason: reason.trim() },
      );
      return { removed: true };
    });
  }

  async preview(venueId: string, atInput?: string, activityId?: string) {
    const at = atInput ? new Date(atInput) : new Date();
    if (Number.isNaN(at.getTime()))
      throw new BadRequestException("Invalid preview date");
    const venue = await this.prisma.venues.findUnique({
      where: { id: venueId },
      select: {
        id: true,
        partner_id: true,
        city_code: true,
        name: true,
        partner_venue_profiles: { select: { city: true, state: true } },
      },
    });
    if (!venue) throw new NotFoundException("Venue not found");
    await this.validateActivityTarget(venueId, venue.partner_id, activityId);
    const location = this.venueLocation(venue);
    const [partnerCommission, customerPlatformFee] = await Promise.all([
      this.resolve(
        FinancialPolicyType.PARTNER_COMMISSION,
        venue.id,
        venue.partner_id,
        location,
        at,
        activityId,
      ),
      this.resolve(
        FinancialPolicyType.CUSTOMER_PLATFORM_FEE,
        venue.id,
        venue.partner_id,
        location,
        at,
      ),
    ]);
    return { venue, at, partnerCommission, customerPlatformFee };
  }

  async create(dto: CreateFinancialPolicyDto, actorId?: string) {
    this.assertPartnerOwnedPolicy(dto.policyType);
    if (
      dto.scope === FinancialPolicyScope.PARTNER &&
      !this.partnerPolicyScopeApproved()
    )
      throw new ConflictException(
        "Partner policy scope is disabled until business precedence approval is configured",
      );
    if (dto.rateBps > this.maxRateBps())
      throw new BadRequestException(
        `Rate exceeds the approved limit of ${this.maxRateBps() / 100}%`,
      );
    const target = this.target(dto);
    if (dto.scope === FinancialPolicyScope.ACTIVITY) {
      const venue = await this.prisma.venues.findUnique({
        where: { id: dto.venueId },
        select: { id: true, partner_id: true },
      });
      if (!venue) throw new NotFoundException("Venue not found");
      await this.validateActivityTarget(venue.id, venue.partner_id, dto.activityId);
    }
    const effectiveFrom = dto.effectiveFrom
      ? new Date(dto.effectiveFrom)
      : new Date();
    if (Number.isNaN(effectiveFrom.getTime()))
      throw new BadRequestException("Invalid effectiveFrom");
    const lockKey = this.lockKey(dto.policyType, dto.scope, target);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const latest = await tx.financial_policy_revisions.findFirst({
        where: { policy_type: dto.policyType, scope: dto.scope, ...target },
        orderBy: [{ version: "desc" }],
      });
      if (latest && latest.effective_from >= effectiveFrom)
        throw new ConflictException(
          "effectiveFrom must be after the latest revision",
        );
      if (
        latest &&
        (latest.effective_to === null || latest.effective_to > effectiveFrom)
      ) {
        await tx.financial_policy_revisions.update({
          where: { id: latest.id },
          data: { effective_to: effectiveFrom },
        });
      }
      const revision = await tx.financial_policy_revisions.create({
        data: {
          id: randomUUID(),
          policy_type: dto.policyType,
          scope: dto.scope,
          ...target,
          rate_bps: dto.rateBps,
          version: (latest?.version ?? 0) + 1,
          effective_from: effectiveFrom,
          created_by: actorId,
          reason: dto.reason.trim(),
        },
      });
      await this.audit(
        tx,
        actorId,
        "FINANCIAL_POLICY_CREATED",
        revision.id,
        latest,
        revision,
      );
      return revision;
    });
  }

  async reset(targetDto: ResetFinancialPolicyDto, actorId?: string) {
    this.assertPartnerOwnedPolicy(targetDto.policyType);
    if (targetDto.scope === FinancialPolicyScope.GLOBAL)
      throw new BadRequestException("Global policies cannot inherit");
    const target = this.target(targetDto);
    if (targetDto.scope === FinancialPolicyScope.ACTIVITY) {
      const venue = await this.prisma.venues.findUnique({ where: { id: targetDto.venueId }, select: { id: true, partner_id: true } });
      if (!venue) throw new NotFoundException("Venue not found");
      await this.validateActivityTarget(venue.id, venue.partner_id, targetDto.activityId);
    }
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const lockKey = this.lockKey(
        targetDto.policyType,
        targetDto.scope,
        target,
      );
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const current = await tx.financial_policy_revisions.findFirst({
        where: {
          policy_type: targetDto.policyType,
          scope: targetDto.scope,
          ...target,
          cancelled_at: null,
          effective_from: { lte: now },
          OR: [{ effective_to: null }, { effective_to: { gt: now } }],
        },
        orderBy: [{ effective_from: "desc" }, { version: "desc" }],
      });
      const future =
        targetDto.mode === FinancialPolicyResetMode.ALL
          ? await tx.financial_policy_revisions.findMany({
              where: {
                policy_type: targetDto.policyType,
                scope: targetDto.scope,
                ...target,
                effective_from: { gt: now },
                cancelled_at: null,
              },
            })
          : [];
      if (!current && !future.length)
        throw new NotFoundException("No override to reset");
      const updatedCurrent = current
        ? await tx.financial_policy_revisions.update({
            where: { id: current.id },
            data: { effective_to: now },
          })
        : null;
      const cancelledFuture = [];
      for (const revision of future) {
        cancelledFuture.push(
          await tx.financial_policy_revisions.update({
            where: { id: revision.id },
            data: {
              cancelled_at: now,
              cancelled_by: actorId,
              cancel_reason: targetDto.reason.trim(),
            },
          }),
        );
      }
      await this.audit(
        tx,
        actorId,
        targetDto.mode === FinancialPolicyResetMode.ALL
          ? "FINANCIAL_POLICY_RESET_ALL"
          : "FINANCIAL_POLICY_RESET_CURRENT",
        current?.id ?? future[0].id,
        { current, future },
        {
          current: updatedCurrent,
          future: cancelledFuture,
          reason: targetDto.reason.trim(),
          at: now,
        },
      );
      return { current: updatedCurrent, cancelledFuture };
    });
  }

  async approvalCommissions(
    tx: Prisma.TransactionClient,
    venue: { id: string; partner_id: string; city_code: string;
      partner_venue_profiles: { city: string | null; state: string | null } | null },
    at: Date,
  ) {
    const activities = await tx.venue_activities.findMany({
      where: { venue_id: venue.id, status: "APPROVED" },
      select: { activity_id: true, activities: { select: { name: true } } },
      orderBy: { activities: { name: "asc" } },
    });
    const location = this.venueLocation(venue);
    return Promise.all(activities.map(async ({ activity_id, activities }) => {
      try {
        const policy = await this.resolve(
          FinancialPolicyType.PARTNER_COMMISSION, venue.id, venue.partner_id,
          location, at, activity_id, tx,
        );
        return { name: activities.name, rateBps: policy.rate_bps };
      } catch (error) {
        if (!(error instanceof ConflictException)) throw error;
        return { name: activities.name, rateBps: null };
      }
    }));
  }

  private async resolve(
    type: FinancialPolicyType,
    venueId: string,
    partnerId: string,
    location: {
      country_code: string;
      state_code: string;
      city_code: string;
    } | null,
    at: Date,
    activityId?: string,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const active = {
      policy_type: type,
      cancelled_at: null,
      effective_from: { lte: at },
      OR: [{ effective_to: null }, { effective_to: { gt: at } }],
    };
    const targets = [
      ...(type === FinancialPolicyType.PARTNER_COMMISSION && activityId
        ? [{ scope: FinancialPolicyScope.ACTIVITY, venue_id: venueId, activity_id: activityId }]
        : []),
      { scope: FinancialPolicyScope.VENUE, venue_id: venueId },
      ...(this.partnerPolicyScopeApproved()
        ? [{ scope: FinancialPolicyScope.PARTNER, partner_id: partnerId }]
        : []),
      ...(location ? [{ scope: FinancialPolicyScope.CITY, ...location }] : []),
      { scope: FinancialPolicyScope.GLOBAL },
    ];
    for (const target of targets) {
      const policy = await db.financial_policy_revisions.findFirst({
        where: { ...active, ...target },
        orderBy: [{ effective_from: "desc" }, { version: "desc" }],
      });
      if (policy) return policy;
    }
    throw new ConflictException(`No active ${type} policy`);
  }

  private target(
    dto: Pick<
      FinancialPolicyTargetDto,
      | "scope"
      | "countryCode"
      | "stateCode"
      | "cityCode"
      | "venueId"
      | "partnerId"
      | "activityId"
    >,
  ) {
    if (dto.scope === FinancialPolicyScope.GLOBAL) {
      if (
        dto.countryCode ||
        dto.stateCode ||
        dto.cityCode ||
        dto.venueId ||
        dto.partnerId ||
        dto.activityId
      )
        throw new BadRequestException("Global policy cannot have a target");
      return {
        country_code: null,
        state_code: null,
        city_code: null,
        venue_id: null,
        partner_id: null,
        activity_id: null,
      };
    }
    if (dto.scope === FinancialPolicyScope.CITY) {
      if (
        !dto.countryCode ||
        !dto.stateCode ||
        !dto.cityCode ||
        dto.venueId ||
        dto.partnerId ||
        dto.activityId
      )
        throw new BadRequestException(
          "City policy requires country, state and city",
        );
      return {
        ...this.location(dto.countryCode, dto.stateCode, dto.cityCode),
        venue_id: null,
        partner_id: null,
        activity_id: null,
      };
    }
    if (dto.scope === FinancialPolicyScope.PARTNER) {
      if (
        !dto.partnerId ||
        dto.countryCode ||
        dto.stateCode ||
        dto.cityCode ||
        dto.venueId ||
        dto.activityId
      )
        throw new BadRequestException("Partner policy requires only partnerId");
      return {
        country_code: null,
        state_code: null,
        city_code: null,
        venue_id: null,
        partner_id: dto.partnerId,
        activity_id: null,
      };
    }
    if (dto.scope === FinancialPolicyScope.ACTIVITY) {
      if (!dto.venueId || !dto.activityId || dto.partnerId || dto.countryCode || dto.stateCode || dto.cityCode)
        throw new BadRequestException("Activity policy requires only venueId and activityId");
      return {
        country_code: null,
        state_code: null,
        city_code: null,
        venue_id: dto.venueId,
        partner_id: null,
        activity_id: dto.activityId,
      };
    }
    if (
      !dto.venueId ||
      dto.partnerId ||
      dto.countryCode ||
      dto.stateCode ||
      dto.cityCode ||
      dto.activityId
    )
      throw new BadRequestException("Venue policy requires only venueId");
    return {
      country_code: null,
      state_code: null,
      city_code: null,
      venue_id: dto.venueId,
      partner_id: null,
      activity_id: null,
    };
  }

  private city(value: string) {
    return value.trim().toLowerCase().replace(/\s+/g, " ");
  }

  private code(value: string) {
    return value.trim().toLowerCase().replace(/\s+/g, " ");
  }

  private location(country: string, state: string, city: string) {
    return {
      country_code: this.code(country),
      state_code: this.code(state),
      city_code: this.city(city),
    };
  }

  private venueLocation(venue: {
    city_code: string;
    partner_venue_profiles: {
      city: string | null;
      state: string | null;
    } | null;
  }) {
    const city = venue.city_code.trim();
    const state = venue.partner_venue_profiles?.state?.trim();
    return state ? this.location("IN", state, city) : null;
  }

  private maxRateBps() {
    return financialPolicyMaxRateBps(
      this.config?.get<string>("FINANCIAL_POLICY_MAX_RATE_BPS"),
    );
  }

  private partnerPolicyScopeApproved() {
    return partnerPolicyScopeApproved(
      this.config?.get<string>("FINANCIAL_PARTNER_POLICY_SCOPE_APPROVED"),
    );
  }

  private assertPartnerOwnedPolicy(policyType: FinancialPolicyType) {
    if (policyType !== FinancialPolicyType.PARTNER_COMMISSION) {
      throw new ConflictException(
        "Partner Admin can only create or reset PARTNER_COMMISSION policies",
      );
    }
  }

  private lockKey(
    policyType: FinancialPolicyType,
    scope: FinancialPolicyScope,
    target: {
      country_code: string | null;
      state_code: string | null;
      city_code: string | null;
      partner_id: string | null;
      venue_id: string | null;
      activity_id: string | null;
    },
  ) {
    return [
      policyType,
      scope,
      target.country_code ?? "",
      target.state_code ?? "",
      target.city_code ?? "",
      target.partner_id ?? "",
      target.venue_id ?? "",
      ...(target.activity_id ? [target.activity_id] : []),
    ].join(":");
  }

  private async validateActivityTarget(venueId: string, partnerId: string, activityId?: string) {
    if (!activityId) return;
    const link = await this.prisma.venue_activities.findFirst({
      where: { venue_id: venueId, activity_id: activityId, status: "APPROVED" },
      select: { activity_id: true },
    });
    if (!link) throw new BadRequestException("Activity does not belong to the selected venue");
    const venue = await this.prisma.venues.findUnique({ where: { id: venueId }, select: { partner_id: true } });
    if (!venue || venue.partner_id !== partnerId) throw new BadRequestException("Activity venue partner mismatch");
  }

  private async audit(
    tx: Prisma.TransactionClient,
    actorId: string | undefined,
    action: string,
    entityId: string,
    before: unknown,
    after: unknown,
  ) {
    await tx.audit_events.create({
      data: {
        id: randomUUID(),
        actor_id: actorId,
        action,
        entity_type: "financial_policy_revision",
        entity_id: entityId,
        before_json: (before ?? undefined) as Prisma.InputJsonValue | undefined,
        after_json: after as Prisma.InputJsonValue,
      },
    });
  }
}
