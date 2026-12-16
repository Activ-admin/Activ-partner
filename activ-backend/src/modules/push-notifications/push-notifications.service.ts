import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';

@Injectable()
export class PushNotificationsService implements OnModuleInit {
  private readonly logger = new Logger(PushNotificationsService.name);
  private readonly tokensByPartner = new Map<string, Set<string>>();
  private initialized = false;

  constructor(private configService: ConfigService) {}

  onModuleInit() {
    const projectId = this.configService.get<string>('FIREBASE_PROJECT_ID')?.trim();
    const clientEmail = this.configService.get<string>('FIREBASE_CLIENT_EMAIL')?.trim();
    const rawKey = this.configService.get<string>('FIREBASE_PRIVATE_KEY');
    const privateKey = rawKey?.replace(/\\n/g, '\n');

    if (!projectId || !clientEmail || !privateKey) {
      this.logger.warn('Firebase Admin SDK credentials not configured; push notifications disabled.');
      return;
    }

    try {
      if (!getApps().length) {
        initializeApp({
          credential: cert({
            projectId,
            clientEmail,
            privateKey,
          }),
        });
      }
      this.initialized = true;
    } catch (error) {
      this.logger.warn(`Firebase Admin init failed: ${error}`);
    }
  }

  registerToken(partnerId: string, token: string) {
    if (!partnerId || !token) return;
    let tokens = this.tokensByPartner.get(partnerId);
    if (!tokens) {
      tokens = new Set<string>();
      this.tokensByPartner.set(partnerId, tokens);
    }
    tokens.add(token);
  }

  async sendToPartner(
    partnerId: string,
    title: string,
    body: string,
    data?: Record<string, any>,
  ): Promise<boolean> {
    if (!this.initialized) {
      this.logger.warn('FCM push skipped: Firebase Admin is not configured.');
      return false;
    }

    const stringData: Record<string, string> = {};
    if (data) {
      for (const [k, v] of Object.entries(data)) {
        if (v !== undefined && v !== null) stringData[k] = String(v);
      }
    }

    const tokens = Array.from(this.tokensByPartner.get(partnerId) ?? []);
    try {
      if (tokens.length > 0) {
        const result = await getMessaging().sendEachForMulticast({
          tokens,
          notification: { title, body },
          data: stringData,
          android: {
            priority: 'high',
            notification: {
              channelId: 'activ_partner_high',
              priority: 'max',
              sound: 'default',
              defaultVibrateTimings: true,
            },
          },
          apns: {
            headers: { 'apns-priority': '10' },
            payload: { aps: { sound: 'default' } },
          },
        });
        if (result.failureCount > 0) {
          this.logger.warn(
            `FCM push rejected for ${result.failureCount} device(s) of partner ${partnerId}.`,
          );
        }
      } else {
        const messageId = await getMessaging().send({
          topic: `partner_${partnerId}`,
          notification: { title, body },
          data: stringData,
          android: {
            priority: 'high',
            notification: {
              channelId: 'activ_partner_high',
              priority: 'max',
              sound: 'default',
              defaultVibrateTimings: true,
            },
          },
          apns: {
            headers: { 'apns-priority': '10' },
            payload: { aps: { sound: 'default' } },
          },
        });
        this.logger.log(`FCM topic push accepted for partner ${partnerId}: ${messageId}`);
      }
      return true;
    } catch (error) {
      this.logger.warn(`FCM push failed for partner ${partnerId}: ${error}`);
      return false;
    }
  }
}
