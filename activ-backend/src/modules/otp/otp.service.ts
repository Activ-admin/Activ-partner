import { Injectable, Logger, BadRequestException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { isProductionEnvironment } from '../../config/environment';
import { isMsg91TemplateId, MSG91_TIMEOUT_MS, PHONE_OTP_LENGTH, PHONE_OTP_EXPIRY_MS } from '../../config/msg91';

/** MSG91 owns OTP generation and verification; local challenges gate app login. */
@Injectable()
export class OtpService implements OnModuleInit {
  private readonly logger = new Logger(OtpService.name);

  constructor(private configService: ConfigService) {}

  onModuleInit(): void {
    const mode = this.resolveMode();
    this.logger.log(`OTP runtime: app_env=${this.value('APP_ENV', 'unset')} node_env=${this.value('NODE_ENV', 'unset')} msg91_enabled=${this.value('MSG91_OTP_ENABLED', 'unset')} mode=${mode} authkey_present=${this.fingerprint(this.value('MSG91_AUTHKEY')) !== 'absent'} authkey_fingerprint=${this.fingerprint(this.value('MSG91_AUTHKEY'))} template_fingerprint=${this.fingerprint(this.value('MSG91_OTP_TEMPLATE_ID'))}`);
    if (this.isProduction() && !isMsg91TemplateId(this.configService.get<string>('MSG91_TEAM_INVITE_TEMPLATE_ID')?.trim())) {
      throw new ServiceUnavailableException('Production requires a valid MSG91_TEAM_INVITE_TEMPLATE_ID');
    }
  }

  async sendOtp(phone: string): Promise<void> {
    const mode = this.resolveMode();
    this.logger.log(`sendOtp invoked: mode=${mode}`);
    if (mode === 'mock') return;
    const params = new URLSearchParams({
      template_id: this.configService.get<string>('MSG91_OTP_TEMPLATE_ID').trim(),
      mobile: this.toMsg91Format(phone),
      otp_length: String(PHONE_OTP_LENGTH),
      otp_expiry: String(PHONE_OTP_EXPIRY_MS / 60_000),
    });
    if (!await this.request('otp', params, 'POST', 'request_id')) {
      throw new BadRequestException('Failed to send OTP. Please try again.');
    }
  }

  async verifyOtp(phone: string, otp: string): Promise<boolean> {
    const mode = this.resolveMode();
    if (!new RegExp(`^\\d{${PHONE_OTP_LENGTH}}$`).test(otp)) return false;
    if (mode === 'mock') return otp === this.configService.get<string>('OTP_MOCK_CODE');
    return this.request('otp/verify', new URLSearchParams({ mobile: this.toMsg91Format(phone), otp }), 'GET');
  }

  async resendOtp(phone: string, retryType: 'text' | 'voice' = 'text'): Promise<void> {
    const mode = this.resolveMode();
    if (mode === 'mock') return;
    if (!await this.request('otp/retry', new URLSearchParams({ mobile: this.toMsg91Format(phone), retrytype: retryType }), 'GET')) {
      throw new BadRequestException('Failed to resend OTP. Please try again.');
    }
  }

  private async request(endpoint: string, params: URLSearchParams, method: 'POST' | 'GET', idField?: string): Promise<boolean> {
    const startedAt = Date.now();
    this.logger.log(`MSG91 submission attempt: endpoint=${endpoint} mode=msg91`);
    try {
      const response = await fetch(`https://control.msg91.com/api/v5/${endpoint}?${params}`, {
        method,
        signal: AbortSignal.timeout(MSG91_TIMEOUT_MS),
        headers: {
          authkey: this.configService.get<string>('MSG91_AUTHKEY').trim(),
          'Content-Type': 'application/json', Accept: 'application/json',
        },
      });
      const result = await response.json();
      const accepted = response.ok && result?.type === 'success' &&
        (!idField || (typeof result[idField] === 'string' && result[idField].trim().length > 0));
      const requestId = idField && typeof result?.[idField] === 'string' ? this.sanitizeRequestId(result[idField]) : 'not-returned';
      this.logger.log(`MSG91 response: endpoint=${endpoint} http_status=${response.status} accepted=${accepted} request_id=${requestId} duration_ms=${Date.now() - startedAt}`);
      if (!accepted) this.logger.warn(`MSG91 ${endpoint} rejected (HTTP ${response.status})`);
      return accepted;
    } catch (error) {
      // Provider errors/URLs can contain OTPs and phone numbers; never log them.
      const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network_error';
      this.logger.warn(`MSG91 ${endpoint} failed: reason=${reason} duration_ms=${Date.now() - startedAt}`);
      return false;
    }
  }

  private isProduction(): boolean {
    return isProductionEnvironment({
      NODE_ENV: this.configService.get<string>('NODE_ENV'),
      APP_ENV: this.configService.get<string>('APP_ENV'),
    });
  }

  private resolveMode(): 'msg91' | 'mock' {
    const enabled = this.configService.get<string>('MSG91_OTP_ENABLED') === 'true';
    const requestedMode = this.configService.get<string>('MSG91_OTP_MODE')?.trim().toLowerCase();
    const mockAuthorized = this.configService.get<string>('OTP_MOCK_AUTHORIZED') === 'true';
    const mockEnvironment = ['local', 'test'].includes(this.value('APP_ENV', '').toLowerCase()) || this.value('NODE_ENV', '').toLowerCase() === 'test';

    if (enabled && requestedMode === 'mock') {
      throw new ServiceUnavailableException('MSG91_OTP_ENABLED=true conflicts with mock OTP mode');
    }
    if (enabled && (!this.configService.get<string>('MSG91_AUTHKEY')?.trim() ||
      !isMsg91TemplateId(this.configService.get<string>('MSG91_OTP_TEMPLATE_ID')?.trim()))) {
      throw new ServiceUnavailableException('MSG91 OTP configuration is incomplete');
    }
    if (enabled) return 'msg91';

    if (!this.isProduction() && requestedMode === 'mock' && mockAuthorized && mockEnvironment && /^\d{4}$/.test(this.value('OTP_MOCK_CODE', ''))) {
      return 'mock';
    }

    throw new ServiceUnavailableException(
      this.isProduction()
        ? 'Production requires MSG91_OTP_ENABLED=true'
        : 'OTP delivery is disabled; explicitly authorize isolated local/test mock mode',
    );
  }

  private value(key: string, fallback = ''): string {
    return this.configService.get<string>(key)?.trim() || fallback;
  }

  private fingerprint(value: string): string {
    return value ? createHash('sha256').update(value).digest('hex').slice(0, 12) : 'absent';
  }

  private sanitizeRequestId(value: string): string {
    const compact = value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
    return compact || 'invalid';
  }

  private toMsg91Format(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    return digits.length === 10 ? `91${digits}` : digits;
  }
}
