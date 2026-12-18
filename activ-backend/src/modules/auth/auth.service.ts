import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { randomInt, randomUUID } from 'crypto';
import { UsersService } from '../users/users.service';
import { TeamService } from '../team/team.service';
import { OtpService } from '../otp/otp.service';
import { PHONE_OTP_COOLDOWN_MS, PHONE_OTP_EXPIRY_MS, PHONE_OTP_MAX_ATTEMPTS } from '../../config/msg91';
import { MailService } from '../mail/mail.service';
import { TeamMemberRecord as TeamMember, TeamMemberStatus } from '../../common/domain-types';
import type { PartnerRecord as Partner } from '../../common/domain-types';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { RegisterPartnerDto } from './dto/register-partner.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { RequestOtpDto } from './dto/request-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { CompletePartnerProfileDto } from './dto/complete-partner-profile.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto, VerifyPasswordResetCodeDto } from './dto/reset-password.dto';
import { UserRole } from '../../common/enums/user-role.enum';
import { VenueStatus } from '../../common/enums/venue-status.enum';
import { PrismaService } from '../../prisma/prisma.service';
import { PartnerRole, PartnerStatus, UserStatus } from '../../generated/prisma/client';
import { AdminNotificationsService } from '../admin-notifications/admin-notifications.service';
import { AdminNotificationType } from '../../common/domain-types';
import { NotificationType } from '../../common/domain-types';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private configService: ConfigService,
    private teamService: TeamService,
    private otpService: OtpService,
    private mailService: MailService,
    private prisma: PrismaService,
    private readonly adminNotificationsService: AdminNotificationsService,
    @Optional() private readonly notificationsService?: NotificationsService,
  ) {}

  // ─── User Auth ─────────────────────────────────────────────────────────────

  async login(loginDto: LoginDto) {
    const user = await this.prisma.users.findFirst({
      where: {
        email: { equals: loginDto.email.trim(), mode: 'insensitive' },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Your account has been deactivated');
    }

    if (!user.password_hash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user.password_hash,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const role = user.is_admin ? UserRole.ADMIN : UserRole.USER;
    const tokens = await this.generateUserTokens({
      id: user.id,
      email: user.email,
      role,
    });

    return {
      user: {
        id: user.id,
        firstName: user.name?.split(/\s+/)[0] || null,
        lastName: user.name?.split(/\s+/).slice(1).join(' ') || null,
        name: user.name,
        email: user.email,
        phone: user.phone_e164,
        role,
        isActive: true,
        profileImage: user.profile_photo,
      },
      ...tokens,
    };
  }

  async registerUser(registerDto: RegisterDto) {
    const user = await this.usersService.create({
      ...registerDto,
      role: UserRole.USER,
    });

    const tokens = await this.generateUserTokens(user);
    const { password, ...userWithoutPassword } = user as any;

    return {
      user: userWithoutPassword,
      ...tokens,
    };
  }

  // ─── Partner Auth ──────────────────────────────────────────────────────────

  async partnerLogin(loginDto: LoginDto) {
    const identifier = loginDto.email.trim();
    const phoneValues = this.getPhoneLookupValues(identifier);

    const user = await this.prisma.users.findFirst({
      where: {
        OR: [
          { email: { equals: identifier, mode: 'insensitive' } },
          ...(phoneValues.length > 0
            ? [{ phone_e164: { in: phoneValues } }]
            : []),
        ],
      },
      include: {
        partner_users: {
          where: { partners: { deleted_at: null } },
          include: {
            partners: { include: { partner_business_profiles: true } },
          },
        },
      },
    });

    // PARTNER_ADMIN is the partner account. PARTNER_USER accounts are staff
    // only when they also have a normalized staff profile.
    const partnerUser = user?.partner_users.find(
      (link) => link.role === PartnerRole.PARTNER_ADMIN,
    );
    const partner = partnerUser?.partners;
    if (partner?.partner_business_profiles?.kyc_status === 'REJECTED') {
      throw new UnauthorizedException(
        'Partner was rejected by ACTIV Admin. Please contact ACTIV Admin.',
      );
    }

    // Team members still use the legacy login path until that module is migrated.
    if (!user || !partnerUser || !partner) {
      const candidate = await this.findTeamMemberByIdentifier(identifier, phoneValues);

      if (!candidate) throw new UnauthorizedException('Invalid email or password');
      const { member } = candidate;
      if (!member.isActive) throw new UnauthorizedException('Your account has been deactivated. Please contact support');

      if (candidate.userStatus !== UserStatus.ACTIVE || candidate.partnerStatus !== PartnerStatus.ACTIVE) {
        throw new UnauthorizedException('Your account has been deactivated. Please contact support');
      }

      if (!candidate.passwordHash) throw new UnauthorizedException('Invalid email or password');

      const isPasswordValid = await bcrypt.compare(loginDto.password, candidate.passwordHash);
      if (!isPasswordValid) throw new UnauthorizedException('Invalid email or password');

      await this.teamService.markActive(member.id);
      member.status = TeamMemberStatus.ACTIVE;

      const accessToken = this.jwtService.sign(
        { sub: member.id, role: 'team_member', type: 'team_member', partnerId: member.partnerId, permissions: member.permissions },
        { secret: this.configService.get<string>('JWT_SECRET'), expiresIn: this.configService.get<string>('JWT_EXPIRY') || '7d' },
      );

      const { password, ...memberWithoutPassword } = member as any;
      return { member: memberWithoutPassword, accessToken };
    }

    if (!user.password_hash) {
      throw new UnauthorizedException(
        'No password is set for this account. Please use OTP login.',
      );
    }

    if (partner.status === 'SUSPENDED') {
      throw new UnauthorizedException('Account was suspended by admin.');
    }
    if (partner.status === 'PENDING') {
      throw new UnauthorizedException('Awaiting approval from ACTIV Admin.');
    }
    if (user.status !== 'ACTIVE' || partner.status !== 'ACTIVE') {
      throw new UnauthorizedException('Your account has been deactivated. Please contact support');
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user.password_hash,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const staffMember = await this.teamService.findByPhone(user.phone_e164);
    if (staffMember) return this.completeTeamMemberLogin(staffMember);
    const tokens = await this.generatePartnerTokens(partner);
    const profile = partner.partner_business_profiles;
    const names = (user.name || '').trim().split(/\s+/);

    return {
      partner: {
        id: partner.id,
        firstName: names[0] || null,
        lastName: names.slice(1).join(' ') || null,
        email: user.email,
        phone: user.phone_e164,
        avatarUrl: user.profile_photo ?? null,
        businessName: profile?.business_name || partner.legal_name,
        isActive: true,
        role: partnerUser.role,
      },
      userType: 'partner',
      ...tokens,
    };
  }

  private getPhoneLookupValues(identifier: string): string[] {
    const digits = identifier.replace(/\D/g, '');
    if (!digits) return [];

    const values = new Set<string>([identifier, digits]);
    if (digits.length === 10) {
      values.add(`+91${digits}`);
      values.add(`91${digits}`);
      values.add(`IND (+91)${digits}`);
    }
    if (digits.length === 12 && digits.startsWith('91')) {
      values.add(digits.slice(2));
      values.add(`+${digits}`);
      values.add(`IND (+91)${digits.slice(2)}`);
    }
    return [...values];
  }

  private async findTeamMemberByIdentifier(identifier: string, phoneValues: string[]) {
    const candidates = await this.teamService.findLoginCandidates(identifier, phoneValues);
    if (candidates.length > 1) {
      // Never choose an arbitrary account when an identifier is shared across
      // partner memberships. Keep the response generic to avoid enumeration.
      throw new UnauthorizedException('Invalid email or password');
    }
    return candidates[0] ?? null;
  }

  async registerPartner(registerPartnerDto: RegisterPartnerDto) {
    const email = registerPartnerDto.email.trim().toLowerCase();
    const phone = this.normalizePhone(registerPartnerDto.phone);
    const fullName = `${registerPartnerDto.firstName.trim()} ${registerPartnerDto.lastName.trim()}`.trim();
    const businessName = registerPartnerDto.businessName.trim();
    const now = new Date();
    const passwordHash = await bcrypt.hash(registerPartnerDto.password, 10);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const [existingEmail, existingPhone] = await Promise.all([
          tx.users.findFirst({
            where: { email: { equals: email, mode: 'insensitive' } },
            select: { id: true },
          }),
          tx.users.findUnique({ where: { phone_e164: phone }, select: { id: true } }),
        ]);
        if (existingEmail) throw new ConflictException('Email is already registered');
        if (existingPhone) throw new ConflictException('Phone number is already registered');

        const user = await tx.users.create({
          data: {
            id: randomUUID(), phone_e164: phone, email, name: fullName,
            password_hash: passwordHash, status: UserStatus.ACTIVE, updated_at: now,
          },
        });
        const partner = await tx.partners.create({
          data: { id: randomUUID(), legal_name: businessName, status: PartnerStatus.PENDING, updated_at: now },
        });
        await tx.partner_users.create({
          data: { id: randomUUID(), partner_id: partner.id, user_id: user.id, role: PartnerRole.PARTNER_ADMIN },
        });
        await tx.partner_business_profiles.create({
          data: {
            id: randomUUID(), partner_id: partner.id, business_name: businessName,
            owner_name: fullName, email, phone_e164: phone,
            address_line_1: registerPartnerDto.businessAddress.trim(),
            city: registerPartnerDto.city.trim(), state: registerPartnerDto.state.trim(),
            postal_code: registerPartnerDto.zipCode?.trim() || null, updated_at: now,
          },
        });
        return {
          partner,
          response: {
            id: partner.id, firstName: registerPartnerDto.firstName.trim(),
            lastName: registerPartnerDto.lastName.trim(), email, phone, businessName,
            status: partner.status.toLowerCase(), isActive: false,
            createdAt: partner.created_at, updatedAt: partner.updated_at,
          },
        };
      });

      await this.adminNotificationsService.notify(
        AdminNotificationType.PARTNER_REGISTERED,
        'New partner registered',
        `${businessName || fullName || 'A partner'} registered with ACTIV.`,
        { partnerId: created.partner.id },
      );
      await this.notificationsService?.notify(
        created.partner.id,
        NotificationType.PARTNER_WELCOME,
        'Welcome to ACTIV Partner',
        `Welcome, ${fullName || businessName || 'Partner'}! Your partner account is ready to get started.`,
        { partnerId: created.partner.id },
      );
      return { partner: created.response, ...(await this.generatePartnerTokens(created.partner)) };
    } catch (error: any) {
      if (error instanceof ConflictException) throw error;
      if (error?.code === 'P2002') {
        throw new ConflictException('A partner with this phone number or email already exists');
      }
      throw error;
    }
  }

  // ─── Phone OTP Flow ────────────────────────────────────────────────────────

  async requestOtp(dto: RequestOtpDto, intent: 'login' | 'register' = 'register') {
    const phone = this.normalizePhone(dto.phone);

    const existingUser = await this.prisma.users.findUnique({
      where: { phone_e164: phone },
      include: {
        partner_users: {
          where: { partners: { deleted_at: null } },
          include: {
            partners: {
              include: { venues: { where: { deleted_at: null }, select: { submitted_at: true } } },
            },
          },
        },
      },
    });
    const existingPartner = existingUser?.partner_users?.[0]?.partners;

    if (intent === 'register' && existingPartner) {
      if (existingPartner.status === 'ACTIVE') {
        throw new ConflictException(
          'This number is already registered. Please use Login instead.',
        );
      }
      const onboardingSubmitted = existingPartner.venues?.some(
        (venue) => venue.submitted_at != null,
      );
      if (onboardingSubmitted) {
        throw new ForbiddenException(
          'Your account is awaiting admin approval. Please try again after it is approved.',
        );
      }
    }

    if (intent === 'login') {
      const user = existingUser ?? await this.prisma.users.findUnique({
        where: { phone_e164: phone },
        include: {
          partner_users: { where: { partners: { deleted_at: null } }, include: { partners: true } },
        },
      });
      const partner = user?.partner_users?.find(
        (link) => link.role === PartnerRole.PARTNER_ADMIN,
      )?.partners;
      if (partner) {
        if (partner.status === 'SUSPENDED') {
          throw new ForbiddenException('Your account was suspended by admin. Please contact to ACTIV Admin');
        }
        if (partner.status !== 'ACTIVE' && !(await this.canResumeVenueCorrections(partner))) {
          throw new ForbiddenException('Your account is awaiting admin approval. Please try again after it is approved.');
        }
      } else {
        const candidate = await this.findTeamMemberByIdentifier(phone, [phone]);
        if (!candidate) {
          throw new NotFoundException('No account was found for this number. Please create an account first.');
        }
        if (
          !candidate.member.isActive ||
          candidate.userStatus !== UserStatus.ACTIVE ||
          candidate.partnerStatus !== PartnerStatus.ACTIVE
        ) {
          throw new ForbiddenException('Your account is awaiting admin approval. Please try again after it is approved.');
        }
      }
    }

    await this.prisma.$transaction(async tx => {
      // Serialize sends/retries across backend instances for this phone.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`phone-otp:${phone}`}, 0))`;
      const now = new Date();
      const latestChallenge = await tx.otp_challenges.findFirst({
        where: { phone_e164: phone }, orderBy: { created_at: 'desc' },
      });
      if (latestChallenge && latestChallenge.created_at.getTime() > now.getTime() - PHONE_OTP_COOLDOWN_MS) {
        throw new BadRequestException('Please wait 60 seconds before requesting another OTP.');
      }
      await this.otpService.sendOtp(phone);
      await tx.otp_challenges.updateMany({
        where: { phone_e164: phone, consumed_at: null }, data: { consumed_at: now },
      });
      await tx.otp_challenges.create({ data: {
        id: randomUUID(), phone_e164: phone, code_hash: 'managed-by-msg91',
        expires_at: new Date(now.getTime() + PHONE_OTP_EXPIRY_MS),
      } });
    }, { timeout: 15_000 });

    return { phone };
  }

  async resendOtp(dto: RequestOtpDto) {
    const phone = this.normalizePhone(dto.phone);
    await this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`phone-otp:${phone}`}, 0))`;
      const challenge = await tx.otp_challenges.findFirst({
        where: { phone_e164: phone }, orderBy: { created_at: 'desc' },
      });
      if (!challenge || challenge.consumed_at || challenge.expires_at <= new Date() || challenge.attempts >= PHONE_OTP_MAX_ATTEMPTS) {
        throw new BadRequestException('Invalid or expired OTP. Please request a new OTP.');
      }
      if (challenge.created_at.getTime() > Date.now() - PHONE_OTP_COOLDOWN_MS) {
        throw new BadRequestException('Please wait 60 seconds before requesting another OTP.');
      }
      await this.otpService.resendOtp(phone);
      // MSG91 retries the same OTP: retain its challenge, attempt budget and expiry.
      const updated = await tx.otp_challenges.updateMany({
        where: { id: challenge.id, consumed_at: null, expires_at: { gt: new Date() } },
        data: { created_at: new Date() },
      });
      if (updated.count !== 1) throw new BadRequestException('Invalid or expired OTP.');
    }, { timeout: 15_000 });

    return { phone };
  }

  async verifyOtp(dto: VerifyOtpDto, intent: 'login' | 'register' = 'register') {
    const phone = this.normalizePhone(dto.phone);
    const challenge = await this.prisma.otp_challenges.findFirst({
      where: {
        phone_e164: phone,
      },
      orderBy: { created_at: 'desc' },
    });
    if (!challenge || challenge.consumed_at || challenge.expires_at <= new Date() || challenge.attempts >= PHONE_OTP_MAX_ATTEMPTS) {
      const reason = !challenge ? 'challenge_missing'
        : challenge.consumed_at ? 'challenge_consumed'
        : challenge.expires_at <= new Date() ? 'challenge_expired'
        : 'attempts_exhausted';
      this.logger.warn(`OTP verification rejected: ${reason}`);
      throw new BadRequestException('Invalid or expired OTP.');
    }

    // Reserve an attempt atomically BEFORE calling MSG91, including concurrent guesses.
    const attempt = await this.prisma.otp_challenges.updateMany({
      where: { id: challenge.id, consumed_at: null, expires_at: { gt: new Date() }, attempts: { lt: PHONE_OTP_MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (attempt.count !== 1) {
      this.logger.warn('OTP verification rejected: attempt_reservation_failed');
      throw new BadRequestException('Invalid or expired OTP.');
    }

    const isValid = await this.otpService.verifyOtp(phone, dto.otp);
    if (!isValid) {
      this.logger.warn('OTP verification rejected: provider_rejected');
      throw new BadRequestException('Invalid or expired OTP.');
    }

    const staffMember = await this.teamService.findByPhone(phone);
    if (intent === 'login' && !staffMember) {
      const user = await this.prisma.users.findUnique({
        where: { phone_e164: phone },
        include: { partner_users: { where: { partners: { deleted_at: null } }, include: { partners: true } } },
      });
      const partner = user?.partner_users?.find(
        (link) => link.role === PartnerRole.PARTNER_ADMIN,
      )?.partners;
      if (!partner) {
        throw new NotFoundException('No account was found for this number. Please create an account first.');
      }
      if (partner.status === 'SUSPENDED') {
        throw new ForbiddenException('Account was suspended by admin.');
      }
      if (partner.status !== 'ACTIVE' && !(await this.canResumeVenueCorrections(partner))) {
        throw new ForbiddenException('Your account is awaiting admin approval. Please try again after it is approved.');
      }
    }

    if (staffMember) {
      const claimed = await this.prisma.otp_challenges.updateMany({
        where: {
          id: challenge.id,
          consumed_at: null,
          expires_at: { gt: new Date() },
        },
        data: { consumed_at: new Date() },
      });
      if (claimed.count !== 1) {
        this.logger.warn('OTP verification rejected: challenge_claim_failed');
        throw new BadRequestException('Invalid or expired OTP.');
      }
      return this.completeTeamMemberLogin(staffMember);
    }

    const account = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.otp_challenges.updateMany({
        where: {
          id: challenge.id,
          consumed_at: null,
          expires_at: { gt: new Date() },
        },
        data: { consumed_at: new Date() },
      });
      if (claimed.count !== 1) {
        this.logger.warn('OTP verification rejected: challenge_claim_failed');
        throw new BadRequestException('Invalid or expired OTP.');
      }

      let user = await tx.users.findUnique({ where: { phone_e164: phone } });
      if (!user) {
        user = await tx.users.create({
          data: {
            id: randomUUID(),
            phone_e164: phone,
            updated_at: new Date(),
          },
        });
      }

      let isNewPartner = false;
      let link = await tx.partner_users.findFirst({
        where: { user_id: user.id, role: PartnerRole.PARTNER_ADMIN, partners: { deleted_at: null } },
        include: { partners: { include: { partner_business_profiles: true } } },
      });

      if (!link) {
        isNewPartner = true;
        const partnerId = randomUUID();
        await tx.partners.create({
          data: {
            id: partnerId,
            legal_name: user.name || 'Partner User',
            updated_at: new Date(),
          },
        });
        link = await tx.partner_users.create({
          data: {
            id: randomUUID(),
            partner_id: partnerId,
            user_id: user.id,
            role: 'PARTNER_ADMIN',
          },
          include: { partners: { include: { partner_business_profiles: true } } },
        });
        await tx.audit_events.create({
          data: {
            id: randomUUID(),
            actor_id: user.id,
            action: 'partner.registered',
            entity_type: 'partners',
            entity_id: partnerId,
            after_json: { outcome: 'success' },
          },
        });
      }

      return { user, link, isNewPartner };
    }, {
      maxWait: 10000,
      timeout: 15000,
    });

    if (account.isNewPartner) {
      await this.adminNotificationsService.notify(
        AdminNotificationType.PARTNER_REGISTERED,
        'New partner registered',
        `${account.link.partners.legal_name || 'A partner'} registered with ACTIV.`,
        { partnerId: account.link.partners.id },
      );
      // Welcome notification is sent after full onboarding is completed.
    }
    const response = await this.buildPartnerAuthResponse(
      account.link.partners,
      account.user,
      account.link.role,
    );
    return account.isNewPartner ? { ...response, isNewPartner: true } : response;
  }

  private async canResumeVenueCorrections(partner: { id: string; status: string }): Promise<boolean> {
    if (partner.status !== 'PENDING') return false;
    return !!(await this.prisma.venues.findFirst({ where: {
      partner_id: partner.id, status: 'DRAFT', submitted_at: null,
      review_status: 'pending', rejection_reason: { not: null },
    }, select: { id: true } }));
  }

  private async completeTeamMemberLogin(teamMember: TeamMember) {
    if (!teamMember.isActive) throw new UnauthorizedException('Account has been deactivated');
    teamMember.status = TeamMemberStatus.ACTIVE;
    await this.teamService.markActive(teamMember.id);

    const jwt_token = this.jwtService.sign(
      {
        sub: teamMember.id,
        role: 'team_member',
        type: 'team_member',
        partnerId: teamMember.partnerId,
        permissions: teamMember.permissions,
      },
      {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: this.configService.get<string>('JWT_EXPIRY') || '7d',
      },
    );

    let venue = await this.prisma.venues.findFirst({
      where: { partner_id: teamMember.partnerId, status: 'PUBLISHED' },
    });
    if (!venue) {
      venue = await this.prisma.venues.findFirst({
        where: { partner_id: teamMember.partnerId },
      });
    }

    return {
      jwt_token,
      userType: 'team_member',
      role: teamMember.role,
      permissions: teamMember.permissions,
      member: teamMember,
      venueId: venue?.id ?? null,
      venueName: venue?.name ?? null,
    };
  }

  async completePartnerProfile(partnerId: string, dto: CompletePartnerProfileDto) {
    const partner = await this.prisma.partners.findUnique({
      where: { id: partnerId },
      include: {
        partner_users: {
          where: { partners: { deleted_at: null } },
          include: { users: true },
          orderBy: { role: 'desc' },
        },
      },
    });

    if (!partner) {
      throw new NotFoundException('Partner not found');
    }

    const owner = partner.partner_users[0];
    if (!owner) throw new NotFoundException('Partner user not found');

    const existingEmail = await this.prisma.users.findFirst({
      where: {
        email: { equals: dto.email, mode: 'insensitive' },
        id: { not: owner.user_id },
      },
    });
    if (existingEmail) {
      throw new ConflictException('Email is already in use by another account');
    }

    const name = `${dto.firstName} ${dto.lastName}`.trim();
    const businessName =
      dto.businessName?.trim() ||
      (partner.legal_name && partner.legal_name !== 'Partner User'
        ? partner.legal_name
        : name) ||
      'Partner User';
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.users.update({
        where: { id: owner.user_id },
        data: { name, email: dto.email.trim(), updated_at: now },
      });
      const updatedPartner = await tx.partners.update({
        where: { id: partnerId },
        data: { legal_name: businessName, updated_at: now },
      });
      const profile = await tx.partner_business_profiles.upsert({
        where: { partner_id: partnerId },
        create: {
          id: randomUUID(),
          partner_id: partnerId,
          business_name: dto.businessName?.trim() || null,
          owner_name: name,
          phone_e164: dto.contactPhone
            ? this.normalizePhone(dto.contactPhone)
            : user.phone_e164,
          email: dto.email.trim(),
          updated_at: now,
        },
        update: {
          business_name: dto.businessName?.trim() || null,
          owner_name: name,
          phone_e164: dto.contactPhone
            ? this.normalizePhone(dto.contactPhone)
            : user.phone_e164,
          email: dto.email.trim(),
          updated_at: now,
        },
      });
      return {
        user,
        partner: { ...updatedPartner, partner_business_profiles: profile },
      };
    });

    return this.buildPartnerAuthResponse(result.partner, result.user, owner.role);
  }

  // ─── Shared ────────────────────────────────────────────────────────────────

  async changePassword(userId: string, changePasswordDto: ChangePasswordDto) {
    const user = await this.prisma.users.findUnique({ where: { id: userId } });
    if (!user?.password_hash) {
      throw new BadRequestException('Current password is incorrect');
    }

    const isCurrentValid = await bcrypt.compare(
      changePasswordDto.currentPassword,
      user.password_hash,
    );
    if (!isCurrentValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    await this.usersService.updatePassword(userId, changePasswordDto.newPassword);

    return { message: 'Password changed successfully' };
  }

  async changePartnerPassword(
    partnerId: string,
    dto: ChangePasswordDto,
    userId?: string,
  ) {
    const partnerUser = userId
      ? await this.prisma.partner_users.findFirst({
          where: { partner_id: partnerId, user_id: userId },
          include: { users: true },
        })
      : await this.prisma.partner_users.findFirst({
          where: { partner_id: partnerId, users: { status: 'ACTIVE' } },
          include: { users: true },
        });

    if (!partnerUser) {
      throw new NotFoundException('Partner user not found');
    }

    if (!partnerUser.users.password_hash) {
      throw new BadRequestException(
        'No password is set for this account. Please use OTP login.',
      );
    }

    const isCurrentValid = await bcrypt.compare(
      dto.currentPassword,
      partnerUser.users.password_hash,
    );
    if (!isCurrentValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    await this.prisma.users.update({
      where: { id: partnerUser.user_id },
      data: {
        password_hash: await bcrypt.hash(dto.newPassword, 10),
        updated_at: new Date(),
      },
    });

    return { message: 'Password changed successfully' };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const user = await this.findPasswordResetUser(dto.email);

    if (!user) {
      throw new BadRequestException('This email is not registered for an active ACTIV Partner account.');
    }

    // Namespace email recovery challenges so they cannot be used for phone OTP login.
    const challengeKey = `password-reset:${user.id}`;
    const latest = await this.prisma.otp_challenges.findFirst({
      where: { phone_e164: challengeKey },
      orderBy: { created_at: 'desc' },
    });
    if (latest && latest.created_at.getTime() > Date.now() - 60000) {
      throw new BadRequestException('Please wait before requesting another reset code.');
    }

    const code = randomInt(1000, 10000).toString();
    const challenge = await this.prisma.otp_challenges.create({
      data: {
        id: randomUUID(), phone_e164: challengeKey,
        code_hash: await bcrypt.hash(code, 10),
        expires_at: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    try {
      const sent = await this.mailService.sendPasswordResetEmail({
        toEmail: user.email,
        firstName: user.name?.trim().split(/\s+/)[0] || 'there',
        code,
        deliveryKey: `password-reset:${challenge.id}`,
        challengeKey,
        expiresAt: challenge.expires_at,
      });
      if (!sent) {
        throw new ServiceUnavailableException('Unable to send the reset email. Please try again.');
      }
    } catch (error) {
      await this.prisma.otp_challenges.delete({ where: { id: challenge.id } });
      throw error;
    }

    return { message: 'A reset code has been sent to your registered email.' };
  }

  private findPasswordResetUser(email: string) {
    return this.prisma.users.findFirst({
      where: {
        email: { equals: email.trim(), mode: 'insensitive' },
        status: UserStatus.ACTIVE,
        partner_users: { some: { partners: { status: PartnerStatus.ACTIVE } } },
      },
    });
  }

  private async findUserWithResetCode(email: string, code: string) {
    const user = await this.findPasswordResetUser(email);
    if (!user) {
      throw new BadRequestException('Invalid or expired reset code.');
    }
    const challenge = await this.prisma.otp_challenges.findFirst({
      where: { phone_e164: `password-reset:${user.id}` },
      orderBy: { created_at: 'desc' },
    });
    if (
      !challenge || challenge.consumed_at || challenge.attempts >= 5 ||
      challenge.expires_at <= new Date()
    ) {
      throw new BadRequestException('Invalid or expired reset code.');
    }
    if (!await bcrypt.compare(code, challenge.code_hash)) {
      await this.prisma.otp_challenges.updateMany({
        where: { id: challenge.id, attempts: { lt: 5 }, consumed_at: null },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('Invalid or expired reset code.');
    }
    return { user, challenge };
  }

  async verifyPasswordResetCode(dto: VerifyPasswordResetCodeDto) {
    await this.findUserWithResetCode(dto.email, dto.code);
    return { message: 'Reset code verified successfully' };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const { email, code, newPassword } = dto;
    const { user, challenge } = await this.findUserWithResetCode(email, code);
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.otp_challenges.updateMany({
        where: { id: challenge.id, consumed_at: null,
          expires_at: { gt: new Date() }, attempts: { lt: 5 } },
        data: { consumed_at: new Date() },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('Invalid or expired reset code.');
      }
      await tx.users.update({
        where: { id: user.id },
        data: { password_hash: passwordHash, updated_at: new Date() },
      });
    });

    return { message: 'Password reset successfully' };
  }

  async getProfile(userId: string) {
    const user = await this.usersService.findOne(userId);
    const { password, ...userWithoutPassword } = user as any;
    return userWithoutPassword;
  }

  async getPartnerAuthProfile(partner: Partner) {
    if ((partner as any).role === 'team_member') {
      const member = await this.teamService.findOne(partner.id, (partner as any).partnerId);
      return { member, userType: 'team_member', partner: undefined };
    }
    const fresh = await this.prisma.partners.findUnique({
      where: { id: partner.id },
      include: {
        partner_business_profiles: true,
        partner_users: { include: { users: true } },
        venues: {
          where: { deleted_at: null },
          select: {
            id: true,
            status: true,
            approved_at: true,
            review_status: true,
            partner_venue_legal_documents: true,
          },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!fresh) throw new NotFoundException('Partner not found');

    const owner = fresh.partner_users[0];
    if (!owner) throw new NotFoundException('Partner user not found');
    const response = await this.buildPartnerAuthResponse(fresh, owner.users, owner.role);
    if (fresh.status === 'SUSPENDED') {
      throw new UnauthorizedException('Account was suspended by admin.');
    }
    const business = fresh.partner_business_profiles;
    if (business?.kyc_status === 'REJECTED') {
      throw new UnauthorizedException(
        'Partner was rejected by ACTIV Admin. Please contact ACTIV Admin.',
      );
    }
    const approvedGst = await this.prisma.partner_gst_verification_requests?.findFirst({
      where: { partner_id: fresh.id, status: 'APPROVED' },
      orderBy: [{ reviewed_at: 'desc' }, { created_at: 'desc' }],
    });
    const businessGstVerified =
      Boolean(approvedGst) ||
      (business?.kyc_status === 'APPROVED' && Boolean(business?.gst_document_url));
    return {
      ...response,
      partner: {
        ...response.partner,
        isVerified: business?.kyc_status === 'APPROVED',
        panCardUrl: business?.pan_document_url ?? null,
        gstNumber: business?.gst_number ?? approvedGst?.gst_number ?? null,
        gstinDocUrl: business?.gst_document_url ?? approvedGst?.document_url ?? null,
        gstIsVerified: businessGstVerified,
        gstVerifiedAt:
          approvedGst?.reviewed_at ??
          (businessGstVerified ? (business?.updated_at ?? null) : null),
        legalDocuments: (fresh.venues ?? []).map((venue) => {
          const legal = venue.partner_venue_legal_documents;
          const verified = venue.review_status === VenueStatus.APPROVED ||
            (!venue.review_status && venue.status === 'PUBLISHED');
          // Older approvals wrote GST only to the partner profile. Use that
          // approved value to repair an older venue projection on read, but
          // do not resurrect a document explicitly removed afterwards.
          const gstProjectionStale = Boolean(approvedGst?.document_url) &&
            (!legal?.updated_at || !approvedGst?.reviewed_at ||
              legal.updated_at <= approvedGst.reviewed_at);
          const gstDocumentUrl = legal?.gstin_doc_url ??
            (gstProjectionStale ? approvedGst?.document_url ?? null : null);
          const gstNumber = legal?.gst_number ??
            (gstProjectionStale ? approvedGst?.gst_number ?? null : null);
          const gstName = legal?.gst_name ??
            (gstProjectionStale ? approvedGst?.legal_name ?? null : null);
          return {
            venueId: venue.id,
            isVerified: verified,
            aadhaarCardUrl: legal?.aadhaar_card_url ?? null,
            panCardUrl: legal?.pan_card_url ?? null,
            gstNumber,
            gstName,
            gstinDocUrl: gstDocumentUrl,
            gstIsVerified: verified && Boolean(gstDocumentUrl) && !legal?.gst_pending_review,
            documentsUpdatedAt: legal?.updated_at ?? null,
            aadhaarPendingReview: legal?.aadhaar_pending_review ?? false,
            panPendingReview: legal?.pan_pending_review ?? false,
            gstPendingReview: legal?.gst_pending_review ?? false,
            aadhaarVerifiedAt: verified && legal?.aadhaar_card_url && !legal.aadhaar_pending_review ? venue.approved_at : null,
            panVerifiedAt: verified && legal?.pan_card_url && !legal.pan_pending_review ? venue.approved_at : null,
            gstVerifiedAt: verified && gstDocumentUrl && !legal?.gst_pending_review ?
              (approvedGst?.reviewed_at ?? venue.approved_at) : null,
          };
        }),
      },
    };
  }

  private normalizePhone(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10) return `+91${digits}`;
    if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
    if (digits.length < 10) throw new BadRequestException('Invalid phone number');
    return `+${digits}`;
  }

  private async buildPartnerAuthResponse(partner: any, user: any, role: any) {
    const tokens = await this.generatePartnerTokens(partner);
    const profile = partner.partner_business_profiles;
    const names = (user.name || '').trim().split(/\s+/);
    const isProfileComplete = Boolean(user.name && user.email);
    const isActive = partner.status === 'ACTIVE';

    return {
      partner: {
        id: partner.id,
        firstName: names[0] || null,
        lastName: names.slice(1).join(' ') || null,
        email: user.email,
        phone: user.phone_e164,
        businessName: profile?.business_name || partner.legal_name,
        isActive,
        avatarUrl: user.profile_photo ?? null,
        role,
      },
      userType: 'partner',
      ...tokens,
      jwt_token: tokens.accessToken,
      isProfileComplete,
      is_profile_completed: isProfileComplete,
      is_partner_active: isActive,
    };
  }

  // ─── Token Generation ──────────────────────────────────────────────────────

  private async generateUserTokens(user: {
    id: string;
    email: string | null;
    role: UserRole;
  }) {
    const payload = { sub: user.id, email: user.email, role: user.role, type: 'user' };

    const accessToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>('JWT_SECRET'),
      expiresIn: this.configService.get<string>('JWT_EXPIRY') || '7d',
    });

    return { accessToken };
  }

  private async generatePartnerTokens(partner: { id: string }) {
    const payload = { sub: partner.id, role: 'partner', type: 'partner' };

    const accessToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>('JWT_SECRET'),
      expiresIn: this.configService.get<string>('JWT_EXPIRY') || '7d',
    });

    return { accessToken };
  }
}
