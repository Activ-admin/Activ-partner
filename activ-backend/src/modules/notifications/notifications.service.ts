import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';

import { PrismaService } from '../../prisma/prisma.service';
import { CACHE_TTL_SECONDS } from '../../common/redis/redis-cache.keys';
import { RedisCacheService } from '../../common/redis/redis-cache.service';
import { NotificationRecord as Notification, NotificationType } from '../../common/domain-types';
import { PushNotificationsService } from '../push-notifications/push-notifications.service';
import { Msg91WhatsappService } from './msg91-whatsapp.service';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: RedisCacheService,
    @Optional() private readonly pushNotificationsService?: PushNotificationsService,
    @Optional() private readonly whatsappService?: Msg91WhatsappService,
  ) {}

  private mapNotification(notification: {
    id: string;
    user_id: string;
    type: string;
    title: string;
    body: string;
    data: unknown;
    read_at: Date | null;
    created_at: Date;
  }, partnerId: string): Notification {
    return {
      id: notification.id,
      partnerId,
      type: notification.type as NotificationType,
      title: notification.title,
      body: notification.body,
      data: notification.data && typeof notification.data === 'object'
          ? notification.data as Record<string, any>
          : null,
      isRead: notification.read_at !== null,
      createdAt: notification.created_at,
    };
  }

  private async getPartnerUserId(partnerId: string): Promise<string | null> {
    const links = await this.prisma.partner_users.findMany({
      where: { partner_id: partnerId, users: { status: 'ACTIVE' } },
      select: { user_id: true, role: true },
    });
    return links.find((link) => link.role === 'PARTNER_ADMIN')?.user_id
      ?? links[0]?.user_id
      ?? null;
  }

  // Persist the event first, then wait for FCM acceptance so the mutation
  // response does not finish before the tray push has been submitted.
  async notify(
    partnerId: string,
    type: NotificationType,
    title: string,
    body: string,
    data?: Record<string, any>,
  ): Promise<void> {
    try {
      const userId = await this.getPartnerUserId(partnerId);
      if (!userId) return;
      const now = new Date();
      await this.prisma.notifications.create({
        data: {
          id: randomUUID(),
          user_id: userId,
          type,
          title,
          body,
          data: data ?? undefined,
          status: 'SENT',
          sent_at: now,
        },
      });
      await this.cache?.invalidateTags(`notifications:${partnerId}`);
      await this.pushNotificationsService?.sendToPartner(
        partnerId,
        title,
        body,
        data,
      );
      if (this.whatsappService) {
        try {
          const [owner, partner] = await Promise.all([
            this.prisma.users.findUnique({
              where: { id: userId },
              select: { phone_e164: true, name: true },
            }),
            this.prisma.partners.findUnique({
              where: { id: partnerId },
              select: { legal_name: true },
            }),
          ]);
          if (!owner?.phone_e164) {
            this.logger.warn(`WhatsApp notification skipped (${type}): partner phone is missing.`);
            return;
          }
          const partnerName =
            (partner?.legal_name && partner.legal_name !== 'Partner User'
              ? partner.legal_name
              : owner.name) || 'Partner';
          await this.whatsappService.sendNotification(
            owner.phone_e164,
            partnerName,
            `${title}: ${body}`,
            type,
          );
        } catch (error) {
          this.logger.warn(
            `WhatsApp notification failed (${type}): ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    } catch (e) {
      this.logger.warn(`Failed to create notification (${type}): ${e}`);
    }
  }

  async findByPartner(partnerId: string, currentUserId?: string): Promise<Notification[]> {
    const defaultUserId = await this.getPartnerUserId(partnerId);
    const userIds = Array.from(new Set([defaultUserId, currentUserId].filter(Boolean))) as string[];
    if (userIds.length === 0) return [];
    const notifications = await this.prisma.notifications.findMany({
      where: { user_id: { in: userIds } },
      orderBy: { created_at: 'desc' },
      take: 100,
    });
    return notifications.map((notification) => this.mapNotification(notification, partnerId));
  }

  async markRead(id: string, partnerId: string, currentUserId?: string): Promise<Notification> {
    const defaultUserId = await this.getPartnerUserId(partnerId);
    const userIds = Array.from(new Set([defaultUserId, currentUserId].filter(Boolean))) as string[];
    const notification = userIds.length > 0 && await this.prisma.notifications.findFirst({
      where: { id, user_id: { in: userIds } },
    });
    if (!notification) throw new NotFoundException('Notification not found');
    const updated = await this.prisma.notifications.update({
      where: { id },
      data: { read_at: new Date() },
    });
    await this.cache?.invalidateTags(`notifications:${partnerId}`);
    return this.mapNotification(updated, partnerId);
  }

  async clearAll(partnerId: string, currentUserId?: string): Promise<void> {
    const defaultUserId = await this.getPartnerUserId(partnerId);
    const userIds = Array.from(new Set([defaultUserId, currentUserId].filter(Boolean))) as string[];
    if (userIds.length === 0) return;
    await this.prisma.notifications.deleteMany({
      where: { user_id: { in: userIds } },
    });
    await this.cache?.invalidateTags(`notifications:${partnerId}`);
  }

  async markAllRead(partnerId: string, currentUserId?: string): Promise<void> {
    const defaultUserId = await this.getPartnerUserId(partnerId);
    const userIds = Array.from(new Set([defaultUserId, currentUserId].filter(Boolean))) as string[];
    if (userIds.length === 0) return;
    await this.prisma.notifications.updateMany({
      where: { user_id: { in: userIds }, read_at: null },
      data: { read_at: new Date() },
    });
    await this.cache?.invalidateTags(`notifications:${partnerId}`);
  }

  async unreadCount(partnerId: string, currentUserId?: string): Promise<number> {
    const fetcher = async () => {
      const defaultUserId = await this.getPartnerUserId(partnerId);
      const userIds = Array.from(new Set([defaultUserId, currentUserId].filter(Boolean))) as string[];
      if (userIds.length === 0) return 0;
      return this.prisma.notifications.count({
        where: { user_id: { in: userIds }, read_at: null },
      });
    };
    if (!this.cache) return fetcher();
    const scopeId = `${partnerId}:${currentUserId || 'default'}`;
    return this.cache.getOrSet(
      this.cache.keys.partnerNotificationsUnread(scopeId),
      CACHE_TTL_SECONDS.PARTNER_NOTIFICATION_COUNT,
      fetcher,
      [`notifications:${partnerId}`],
    );
  }
}
