import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { VenuesService } from './venues.service';

describe('venue deletion', () => {
  const setup = (venue: any) => {
    const tx = {
      $queryRawUnsafe: jest.fn().mockResolvedValue(venue ? [venue] : []),
      venues: { update: jest.fn(), delete: jest.fn() },
    };
    const prisma = { $transaction: jest.fn(async (callback) => callback(tx)) };
    const service = Object.assign(Object.create(VenuesService.prototype), {
      prisma,
      notificationsService: { notify: jest.fn().mockResolvedValue(undefined) },
      partnerEmailService: { send: jest.fn().mockResolvedValue(true) },
    }) as VenuesService;
    return { tx, prisma, service };
  };
  const admin = { id: 'admin', role: 'admin' };
  const venue = { id: 'venue', partner_id: 'owner', status: 'PUBLISHED', booking_accept: true };

  it.each([admin, { id: 'owner', role: 'partner' }])('archives without removing booking or financial references for $role', async (actor) => {
    const { service, tx } = setup(venue);
    await expect(service.remove('venue', actor)).resolves.toEqual({ permanentlyDeleted: false });
    expect(tx.venues.update).toHaveBeenCalledWith({
      where: { id: 'venue' },
      data: { status: 'ARCHIVED', booking_accept: false, deleted_at: expect.any(Date) },
    });
    expect(tx.venues.delete).not.toHaveBeenCalled();
    expect((service as any).partnerEmailService.send).toHaveBeenCalledTimes(1);
  });

  it('does not re-notify on repeat deletion', async () => {
    const { service, tx } = setup({ ...venue, deleted_at: new Date() });
    await service.remove('venue', admin);
    expect(tx.venues.update).not.toHaveBeenCalled();
    expect((service as any).partnerEmailService.send).not.toHaveBeenCalled();
  });

  it.each([{ id: 'other', role: 'partner' }, { id: 'owner', role: 'user' }])('rejects unauthorized deletion by $role', async (user) => {
    const { service, tx } = setup(venue);
    await expect(service.remove('venue', user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.venues.update).not.toHaveBeenCalled();
    expect(tx.venues.delete).not.toHaveBeenCalled();
  });

  it('returns 404 when the venue is already gone', async () => {
    const { service } = setup(null);
    await expect(service.remove('missing', admin)).rejects.toBeInstanceOf(NotFoundException);
  });
});
