import {
  Injectable,
  NotFoundException,
  ConflictException,
  Optional,
  BadRequestException,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import { randomInt, randomUUID } from "crypto";
import * as bcrypt from "bcryptjs";
import { maxLength } from "class-validator";
import { PrismaService } from "../../prisma/prisma.service";
import { CACHE_TTL_SECONDS } from "../../common/redis/redis-cache.keys";
import { RedisCacheService } from "../../common/redis/redis-cache.service";
import { NotificationType, TeamMemberRecord as TeamMember, TeamMemberStatus } from '../../common/domain-types';
import { CreateTeamMemberDto, TEAM_MEMBER_NAME_MAX_LENGTH, TEAM_MEMBER_NAME_PATTERN } from "./dto/create-team-member.dto";
import { UpdateTeamMemberDto } from "./dto/update-team-member.dto";
import { MailService } from "../mail/mail.service";
import { PartnerRole } from "../../generated/prisma/client";
import { NotificationsService } from "../notifications/notifications.service";

@Injectable()
export class TeamService {
  private readonly logger = new Logger(TeamService.name);
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly mailService?: MailService,
    @Optional() private readonly cache?: RedisCacheService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  private readonly include = {
    partner_users: { include: { users: true } },
  } as const;

  private toMember(record: any): TeamMember {
    const link = record.partner_users;
    const user = link.users;
    const settings = (record.permissions || {}) as Record<string, any>;
    return {
      id: record.id,
      partnerId: link.partner_id,
      fullName: record.display_name || user.name || "",
      email: user.email,
      phone: record.contact_phone_e164 || user.phone_e164,
      avatarUrl: user.profile_photo || '',
      role: record.designation || "staff",
      status: settings.setupStatus || TeamMemberStatus.INVITE_SENT,
      isActive: settings.isActive !== false,
      permissions: {
        bookingManagement: settings.bookingManagement === true,
        pricingControl: settings.pricingControl === true,
        analyticsView: settings.analyticsView === true,
      },
      createdAt: record.created_at,
      updatedAt: record.updated_at,
      invitationDelivery: settings.invitationDelivery && {
        smsSent: settings.invitationDelivery.smsSent === true,
        smsUnavailableReason: settings.invitationDelivery.smsUnavailableReason,
      },
    };
  }

  async findAll(partnerId: string): Promise<TeamMember[]> {
    const fetcher = async () => {
      const rows = await this.prisma.partner_staff_profiles.findMany({
        where: { partner_users: { partner_id: partnerId } },
        include: this.include,
        orderBy: { created_at: "desc" },
      });
      return rows
        .map((row) => this.toMember(row))
        .filter((member) => member.isActive);
    };
    if (!this.cache) return fetcher();
    return this.cache.getOrSet(
      this.cache.keys.partnerTeam(partnerId),
      CACHE_TTL_SECONDS.PARTNER_TEAM,
      fetcher,
      ['team', `partner:${partnerId}:team`],
    );
  }

  private async owned(id: string, partnerId: string) {
    const row = await this.prisma.partner_staff_profiles.findFirst({
      where: { id, partner_users: { partner_id: partnerId } },
      include: this.include,
    });
    if (!row) throw new NotFoundException("Team member not found");
    return row;
  }

  async findOne(id: string, partnerId: string): Promise<TeamMember> {
    return this.toMember(await this.owned(id, partnerId));
  }

  async findByPhone(phone: string): Promise<TeamMember | null> {
    const candidates = await this.findLoginCandidates(phone, [phone]);
    if (candidates.length > 1) throw new UnauthorizedException('Ambiguous team account; contact support');
    const candidate = candidates[0];
    if (!candidate) return null;
    return { ...candidate.member, isActive: candidate.member.isActive &&
      candidate.userStatus === 'ACTIVE' && candidate.partnerStatus === 'ACTIVE' };
  }

  async findByEmail(email: string): Promise<TeamMember | null> {
    const row = await this.prisma.partner_staff_profiles.findFirst({
      where: { partner_users: { users: { email } } },
      include: this.include,
    });
    return row ? this.toMember(row) : null;
  }

  /**
   * Returns only normalized staff accounts.  A partner user is staff only when
   * it has the staff role and an associated staff profile.  The caller must
   * reject multiple matches rather than selecting one arbitrarily.
   */
  async findLoginCandidates(identifier: string, phoneValues: string[]) {
    const rows = await this.prisma.partner_staff_profiles.findMany({
      where: {
        partner_users: {
          role: PartnerRole.PARTNER_USER,
          users: {
            OR: [
              { email: { equals: identifier, mode: "insensitive" } },
              ...(phoneValues.length > 0
                ? [{ phone_e164: { in: phoneValues } }]
                : []),
            ],
          },
        },
      },
      include: {
        partner_users: {
          include: { users: true, partners: true },
        },
      },
    });

    return rows.map((row) => ({
      member: this.toMember(row),
      passwordHash: row.partner_users.users.password_hash,
      userStatus: row.partner_users.users.status,
      partnerStatus: row.partner_users.partners.status,
    }));
  }

  async create(
    partnerId: string,
    dto: CreateTeamMemberDto,
  ): Promise<TeamMember> {
    try {
      const { password, passwordHash } = await this.createInvitationPassword();
      const row = await this.prisma.$transaction(async (tx) => {
        const user = await tx.users.findUnique({
          where: { phone_e164: dto.phone },
        });
        if (user) await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
        if (
          user?.is_admin ||
          (user &&
            (await tx.partner_users.findFirst({ where: { user_id: user.id } })))
        ) {
          throw new ConflictException(
            "This phone number already belongs to a partner or team account",
          );
        }
        if (user && user.status !== 'ACTIVE') throw new ConflictException('This account is unavailable for invitation');
        const now = new Date();
        const account =
          user ??
          (await tx.users.create({
            data: {
              id: randomUUID(),
              phone_e164: dto.phone,
              name: dto.fullName,
              password_hash: passwordHash,
              updated_at: now,
            },
          }));
        if (user) {
          await tx.users.update({
            where: { id: user.id }, data: { password_hash: passwordHash, updated_at: now },
          });
        }
        const link = await tx.partner_users.create({
          data: {
            id: randomUUID(),
            partner_id: partnerId,
            user_id: account.id,
            role: "PARTNER_USER",
          },
        });
        return tx.partner_staff_profiles.create({
          data: {
            id: randomUUID(),
            partner_user_id: link.id,
            display_name: dto.fullName,
            contact_phone_e164: dto.phone,
            designation: dto.role,
            updated_at: now,
            permissions: {
              bookingManagement: dto.permissions?.bookingManagement ?? false,
              pricingControl: dto.permissions?.pricingControl ?? false,
              analyticsView: dto.permissions?.analyticsView ?? false,
              setupStatus: TeamMemberStatus.INVITE_PENDING,
              lastInvitationAt: now.toISOString(),
              isActive: true,
              accountCreatedForTeam: !user,
            },
          },
          include: this.include,
        });
      });
      const member = await this.deliverInvitation(row, password);
      await this.notificationsService?.notify(
        partnerId,
        NotificationType.TEAM_MEMBER_INVITED,
        "Team member invited",
        `${member.fullName} was invited to join your team as ${member.role}.`,
        { teamMemberId: member.id },
      );
      return member;
    } catch (error) {
      if ((error as { code?: string }).code === "P2002")
        throw new ConflictException("Phone number is already in use");
      throw error;
    }
  }

  private async createInvitationPassword() {
    const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let password: string;
    do {
      password = Array.from({ length: 8 }, () => characters.charAt(randomInt(characters.length))).join('');
    } while (!/[a-z]/i.test(password) || !/[0-9]/.test(password));
    return { password, passwordHash: await bcrypt.hash(password, 12) };
  }

  private async deliverInvitation(row: any, password: string): Promise<TeamMember> {
    await this.cache?.invalidateTags(`partner:${row.partner_users.partner_id}:team`, 'team');
    const member = this.toMember(row);
    let smsSent = false;
    try {
      smsSent = await this.mailService?.sendTeamMemberInviteSms({
        phone: member.phone, fullName: member.fullName, role: member.role, password,
      }) === true;
    } catch {
      this.logger.warn('Team account saved; SMS invitation could not be confirmed');
    }
    const invitationDelivery = { smsSent };
    let status = smsSent
      ? TeamMemberStatus.INVITE_SENT : TeamMemberStatus.INVITE_PENDING;
    try {
      await this.prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM partner_staff_profiles WHERE id = ${row.id}::uuid FOR UPDATE`;
        const current = await tx.partner_staff_profiles.findUnique({ where: { id: row.id } });
        if (!current) return;
        const settings = (current.permissions || {}) as Record<string, any>;
        if (settings.setupStatus === TeamMemberStatus.ACTIVE) status = TeamMemberStatus.ACTIVE;
        await tx.partner_staff_profiles.update({ where: { id: row.id }, data: {
          permissions: { ...settings, invitationDelivery, setupStatus: status }, updated_at: new Date(),
        } });
      });
    } catch { this.logger.warn('Team account saved; invitation delivery metadata could not be updated'); }
    return { ...member, status, invitationDelivery };
  }

  async resendInvitation(id: string, partnerId: string): Promise<TeamMember> {
    const { password, passwordHash } = await this.createInvitationPassword();
    const row = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM partner_staff_profiles WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.partner_staff_profiles.findFirst({
        where: { id, partner_users: { partner_id: partnerId } }, include: this.include,
      });
      if (!row) throw new NotFoundException('Team member not found');
      const settings = (row.permissions || {}) as Record<string, any>;
      if (settings.isActive === false || row.partner_users.role !== PartnerRole.PARTNER_USER ||
          row.partner_users.users.status !== 'ACTIVE' || row.partner_users.users.is_admin) {
        throw new BadRequestException('This account is unavailable for invitation');
      }
      if (settings.setupStatus === TeamMemberStatus.ACTIVE) throw new BadRequestException('This member has already joined');
      const name = this.toMember(row).fullName.trim();
      if (!TEAM_MEMBER_NAME_PATTERN.test(name) || !maxLength(name, TEAM_MEMBER_NAME_MAX_LENGTH)) {
        throw new BadRequestException('Update the member’s full name before resending the invitation');
      }
      if (settings.lastInvitationAt && Date.parse(settings.lastInvitationAt) > Date.now() - 60000) {
        throw new BadRequestException('Wait one minute before resending the invitation');
      }
      await tx.users.update({
        where: { id: row.partner_users.user_id },
        data: { password_hash: passwordHash, updated_at: new Date() },
      });
      await tx.partner_staff_profiles.update({ where: { id }, data: {
        permissions: { ...settings, lastInvitationAt: new Date().toISOString() }, updated_at: new Date(),
      } });
      return row;
    });
    const member = await this.deliverInvitation(row, password);
    await this.notificationsService?.notify(
      partnerId,
      NotificationType.TEAM_MEMBER_INVITED,
      "Team invitation resent",
      `The invitation for ${member.fullName} was resent.`,
      { teamMemberId: member.id },
    );
    return member;
  }

  async update(
    id: string,
    partnerId: string,
    dto: UpdateTeamMemberDto,
  ): Promise<TeamMember> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM partner_staff_profiles WHERE id = ${id}::uuid FOR UPDATE`;
        const latest = await tx.partner_staff_profiles.findFirst({
          where: { id, partner_users: { partner_id: partnerId } }, include: this.include,
        });
        if (!latest) throw new NotFoundException('Team member not found');
        if (dto.phone && dto.phone !== latest.partner_users.users.phone_e164) {
          if ((latest.permissions as Record<string, any>)?.accountCreatedForTeam !== true) {
            throw new BadRequestException('Existing account contact details must be changed by the member');
          }
          const conflict = await tx.users.findUnique({
            where: { phone_e164: dto.phone },
          });
          if (conflict)
            throw new ConflictException("Phone number is already in use");
          await tx.users.update({
            where: { id: latest.partner_users.user_id },
            data: { phone_e164: dto.phone, updated_at: new Date() },
          });
        }
        return tx.partner_staff_profiles.update({
          where: { id },
          data: {
            display_name: dto.fullName,
            contact_phone_e164: dto.phone,
            designation: dto.role,
            permissions: { ...(latest.permissions as object || {}), ...dto.permissions },
            updated_at: new Date(),
          },
          include: this.include,
        });
      });
      await this.cache?.invalidateTags(`partner:${partnerId}:team`, 'team');
      const member = this.toMember(row);
      await this.notificationsService?.notify(
        partnerId,
        NotificationType.TEAM_MEMBER_UPDATED,
        "Team member updated",
        `Team details for ${member.fullName} were updated.`,
        { teamMemberId: member.id },
      );
      return member;
    } catch (error) {
      if ((error as { code?: string }).code === "P2002")
        throw new ConflictException("Phone number is already in use");
      throw error;
    }
  }

  async remove(id: string, partnerId: string): Promise<void> {
    const current = await this.owned(id, partnerId);
    await this.prisma.partner_users.delete({
      where: { id: current.partner_user_id },
    });
    await this.cache?.invalidateTags(`partner:${partnerId}:team`, 'team');
    const member = this.toMember(current);
    await this.notificationsService?.notify(
      partnerId,
      NotificationType.TEAM_MEMBER_REMOVED,
      "Team member removed",
      `${member.fullName} was removed from your team.`,
      { teamMemberId: member.id },
    );
  }

  async markActive(id: string): Promise<void> {
    const activation = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM partner_staff_profiles WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.partner_staff_profiles.findUnique({ where: { id } });
      if (!row) throw new NotFoundException("Team member not found");
      const partnerUser = await tx.partner_users.findUnique({
        where: { id: row.partner_user_id },
        select: { partner_id: true },
      });
      const wasActive = (row.permissions as Record<string, any>)?.setupStatus === TeamMemberStatus.ACTIVE;
      await tx.partner_staff_profiles.update({
        where: { id },
        data: {
          permissions: {
            ...(row.permissions as object),
            setupStatus: TeamMemberStatus.ACTIVE,
          },
          updated_at: new Date(),
        },
      });
      return {
        partnerId: partnerUser?.partner_id,
        wasActive,
        memberName: row.display_name,
      };
    });
    await this.cache?.invalidateTags('team');
    if (activation.partnerId && !activation.wasActive) {
      await this.notificationsService?.notify(
        activation.partnerId,
        NotificationType.TEAM_MEMBER_JOINED,
        "Team member joined",
        `${activation.memberName || "A team member"} has joined your team.`,
        { teamMemberId: id },
      );
    }
  }

  async updateAvatar(id: string, avatarUrl: string | null): Promise<void> {
    const staff = await this.prisma.partner_staff_profiles.findUnique({
      where: { id },
    });
    if (!staff) throw new NotFoundException('Team member not found');
    const link = await this.prisma.partner_users.findUnique({
      where: { id: staff.partner_user_id },
    });
    if (!link) throw new NotFoundException('Team member account not found');
    await this.prisma.users.update({
      where: { id: link.user_id },
      data: { profile_photo: avatarUrl, updated_at: new Date() },
    });
    await this.cache?.invalidateTags(`partner:${link.partner_id}:team`, 'team');
  }

  async removeAvatar(id: string): Promise<void> {
    await this.updateAvatar(id, null);
  }
}
