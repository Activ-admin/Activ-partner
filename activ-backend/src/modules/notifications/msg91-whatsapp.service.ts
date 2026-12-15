import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class Msg91WhatsappService {
  private readonly logger = new Logger(Msg91WhatsappService.name);
  private readonly endpoint =
    'https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/';

  async sendNotification(
    phone: string,
    partnerName: string,
    message: string,
  ): Promise<void> {
    const authKey = process.env.MSG91_AUTH_KEY?.trim();
    const integratedNumber = process.env.MSG91_WHATSAPP_NUMBER?.trim();
    const templateName =
      process.env.MSG91_WHATSAPP_TEMPLATE?.trim() ||
      'activ_partner_notification';

    if (!authKey || !integratedNumber) return;

    const normalizedPhone = phone.replace(/\D/g, '');
    if (normalizedPhone.length < 10) return;

    try {
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          authkey: authKey,
        },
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
                  components: {
                    body_1: {
                      type: 'text',
                      value: partnerName || 'Partner',
                    },
                    body_2: {
                      type: 'text',
                      value: message,
                    },
                  },
                },
              ],
            },
          },
        }),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        this.logger.warn(
          `MSG91 WhatsApp failed (${response.status}): ${text}`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `MSG91 WhatsApp error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
