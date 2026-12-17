import { Injectable, Logger } from '@nestjs/common';

const TEMPLATE_BY_TYPE: Record<string, string> = {
  PARTNER_WELCOME: 'activ_partner_notification',
  PARTNER_VERIFIED: 'activ_partner_account_approved',
  VENUE_APPROVED: 'activ_partner_venue_approved',
  VENUE_REJECTED: 'activ_partner_venue_rejected',
  VENUE_SUSPENDED: 'activ_partner_venue_suspended',
  VENUE_REAPPROVED: 'activ_partner_venue_reapproved',
  ACTIVITY_APPROVED: 'activ_partner_activity_approved',
  ACTIVITY_REJECTED: 'activ_partner_activity_rejected',
  BOOKING_CONFIRMED: 'activ_partner_booking_confirmed',
  BOOKING_CANCELLED: 'activ_partner_booking_cancelled',
  BOOKING_RESCHEDULED: 'activ_partner_booking_rescheduled',
  BOOKING_REMINDER: 'activ_partner_booking_reminder',
  BOOKING_COMPLETED: 'activ_partner_booking_completed',
  PAYOUT_INITIATED: 'activ_partner_settlement_initiated',
  PAYOUT_PROCESSED: 'activ_partner_settlement_completed',
  PAYOUT_FAILED: 'activ_partner_settlement_failed',
  TEAM_INVITATION: 'activ_partner_team_invitation',
};

@Injectable()
export class Msg91WhatsappService {
  private readonly logger = new Logger(Msg91WhatsappService.name);
  private readonly endpoint =
    'https://control.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/';

  async sendNotification(
    phone: string,
    partnerName: string,
    message: string,
    type?: string,
  ): Promise<void> {
    const authKey =
      process.env.MSG91_AUTHKEY?.trim() || process.env.MSG91_AUTH_KEY?.trim();
    const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER?.trim();
    const fallbackTemplate =
      process.env.MSG91_WHATSAPP_TEMPLATE?.trim() ||
      'activ_partner_notification';
    const templateName =
      (type && TEMPLATE_BY_TYPE[type.toUpperCase()]) || fallbackTemplate;

    if (!authKey || !integratedNumber) {
      this.logger.warn(
        'WhatsApp notification skipped: MSG91 auth key or WhatsApp integrated number is not configured.',
      );
      return;
    }

    const normalizedPhone = phone.replace(/\D/g, '');
    if (normalizedPhone.length < 10) {
      this.logger.warn(`WhatsApp notification skipped (${type || 'unknown'}): partner phone is invalid.`);
      return;
    }

    const components: Record<string, { type: 'text'; value: string }> = {
      body_1: {
        type: 'text',
        value: partnerName || 'Partner',
      },
    };
    if (templateName !== 'activ_partner_account_approved') {
      components.body_2 = {
        type: 'text',
        value: message,
      };
    }

    try {
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          authkey: authKey,
        },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          integrated_number: integratedNumber,
          content_type: 'template',
          payload: {
            messaging_product: 'whatsapp',
            type: 'template',
            template: {
              name: templateName,
              language: {
                code: 'en',
                policy: 'deterministic',
              },
              namespace: null,
              to_and_components: [
                {
                  to: [normalizedPhone],
                  components,
                },
              ],
            },
          },
        }),
      });
      if (!response.ok) {
        this.logger.warn(
          `MSG91 WhatsApp request rejected (${response.status}) [${templateName}].`,
        );
        return;
      }
      const result = await response.json().catch(() => null);
      if (result?.hasError || result?.status === 'error') {
        this.logger.warn(
          `MSG91 WhatsApp rejected [${templateName}] (request ${result?.request_id || 'unknown'}).`,
        );
      } else {
        this.logger.log(
          `MSG91 WhatsApp accepted [${templateName}] (request ${result?.request_id || 'unknown'}).`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `MSG91 WhatsApp error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
