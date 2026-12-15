import { Module } from '@nestjs/common';

import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { Msg91WhatsappService } from './msg91-whatsapp.service';

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, Msg91WhatsappService],
  exports: [NotificationsService, Msg91WhatsappService],
})
export class NotificationsModule {}
