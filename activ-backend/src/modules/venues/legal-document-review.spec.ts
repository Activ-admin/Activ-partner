import { ConflictException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../common/enums/user-role.enum';
import { VenueStatus } from '../../common/enums/venue-status.enum';
import { VenuesController } from './venues.controller';
import { VenuesService } from './venues.service';

describe('venue document review', () => {
  const legal = { upsert: jest.fn(), updateMany: jest.fn() };
  const venue = {
    partner_id: 'owner', partners: { id: 'owner' }, review_status: VenueStatus.APPROVED,
  };
  const service = Object.assign(Object.create(VenuesService.prototype), {
    prisma: {
      venues: { findUnique: jest.fn().mockResolvedValue(venue) },
      partner_venue_legal_documents: legal,
      partner_business_profiles: { upsert: jest.fn() },
      $transaction: async () => [null, {}],
    },
  }) as VenuesService;

  beforeEach(() => jest.clearAllMocks());

  it('marks only the replacement pending when the owner uploads it', async () => {
    await service.saveLegalInfo('venue', 'owner', { aadhaarCardUrl: '/replacement.png' });
    const { update } = legal.upsert.mock.calls[0][0];
    expect(update).toMatchObject({
      aadhaar_card_url: '/replacement.png', aadhaar_pending_review: true,
    });
    expect(update).not.toHaveProperty('pan_pending_review');
    expect(update).not.toHaveProperty('gst_pending_review');
  });

  it('keeps upload ownership and restricts approval to admins', async () => {
    await expect(service.saveLegalInfo('venue', 'other', { aadhaarCardUrl: '/other.png' }))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(legal.upsert).not.toHaveBeenCalled();
    expect(Reflect.getMetadata('roles', VenuesController.prototype.approveLegalDocuments))
      .toEqual([UserRole.ADMIN]);
  });

  it('approves pending documents only for the version the admin reviewed', async () => {
    const version = '2026-12-10T00:00:00.000Z';
    legal.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await service.approveLegalDocuments('venue', version);
    expect(legal.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ venue_id: 'venue', updated_at: new Date(version) }),
      data: {
        aadhaar_pending_review: false, pan_pending_review: false, gst_pending_review: false,
      },
    }));
    await expect(service.approveLegalDocuments('venue', version))
      .rejects.toBeInstanceOf(ConflictException);
  });
});
