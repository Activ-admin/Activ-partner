import { NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';

export async function deletePartnerAccount(tx: Prisma.TransactionClient, partnerId: string): Promise<void> {
  const now = new Date();
  const { count } = await tx.partners.updateMany({
    where: { id: partnerId, deleted_at: null },
    data: { deleted_at: now, updated_at: now, status: 'SUSPENDED' },
  });
  if (!count) throw new NotFoundException('Partner account not found');

  await tx.venues.updateMany({
    where: { partner_id: partnerId, deleted_at: null },
    data: { deleted_at: now, status: 'ARCHIVED', booking_accept: false },
  });

  // Keep historical foreign keys and leave shared, administrator and staff logins intact.
  const owners = await tx.users.findMany({
    where: {
      is_admin: false,
      partner_users: {
        some: { partner_id: partnerId, role: 'PARTNER_ADMIN' },
        none: { partner_id: { not: partnerId } },
      },
    },
    select: { id: true, phone_e164: true },
  });
  for (const owner of owners) {
    await tx.otp_challenges.deleteMany({ where: { phone_e164: owner.phone_e164 } });
    await tx.sessions.deleteMany({ where: { user_id: owner.id } });
    await tx.user_devices.deleteMany({ where: { user_id: owner.id } });
    await tx.users.update({
      where: { id: owner.id },
      data: {
        status: 'DELETED', deletion_requested_at: now, updated_at: now,
        phone_e164: 'deleted-' + owner.id, email: null, password_hash: null, profile_photo: null,
      },
    });
  }
}
