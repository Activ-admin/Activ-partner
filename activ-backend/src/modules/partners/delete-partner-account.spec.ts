import { NotFoundException } from '@nestjs/common';
import { PartnersService } from './partners.service';

describe('partner account deletion', () => {
  const setup = () => {
    const tx = {
      partners: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      venues: { updateMany: jest.fn() },
      users: { findMany: jest.fn().mockResolvedValue([{ id: 'owner', phone_e164: 'phone' }]), update: jest.fn() },
      otp_challenges: { deleteMany: jest.fn() },
      sessions: { deleteMany: jest.fn() },
      user_devices: { deleteMany: jest.fn() },
    };
    const prisma = { $transaction: jest.fn(async (callback) => callback(tx)) };
    const service = Object.assign(Object.create(PartnersService.prototype), { prisma });
    return { service, tx, prisma };
  };

  it.each(['deleteAccount', 'remove'])('%s closes access and keeps all booking and financial links', async (method) => {
    const { service, tx, prisma } = setup();
    await service[method]('partner');
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: 'Serializable' }));
    const now = tx.partners.updateMany.mock.calls[0][0].data.deleted_at;
    expect(now).toBeInstanceOf(Date);
    expect(tx.partners.updateMany).toHaveBeenCalledWith({
      where: { id: 'partner', deleted_at: null },
      data: { deleted_at: now, updated_at: now, status: 'SUSPENDED' },
    });
    expect(tx.venues.updateMany).toHaveBeenCalledWith({
      where: { partner_id: 'partner', deleted_at: null },
      data: { deleted_at: now, status: 'ARCHIVED', booking_accept: false },
    });
    expect(tx.sessions.deleteMany).toHaveBeenCalledWith({ where: { user_id: 'owner' } });
    expect(tx.users.update).toHaveBeenCalledWith({
      where: { id: 'owner' },
      data: expect.objectContaining({ status: 'DELETED', password_hash: null, phone_e164: 'deleted-owner', email: null }),
    });
  });

  it('preserves shared and administrator logins', async () => {
    const { service, tx } = setup();
    tx.users.findMany.mockResolvedValue([]);
    await service.remove('partner');
    expect(tx.users.findMany.mock.calls[0][0].where).toEqual({
      is_admin: false, partner_users: {
        some: { partner_id: 'partner', role: 'PARTNER_ADMIN' },
        none: { partner_id: { not: 'partner' } },
      },
    });
    expect(tx.users.update).not.toHaveBeenCalled();
    expect(tx.sessions.deleteMany).not.toHaveBeenCalled();
  });

  it('stops before changing venues for missing or deleted accounts', async () => {
    const { service, tx } = setup();
    tx.partners.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);
    expect(tx.venues.updateMany).not.toHaveBeenCalled();
  });
});
