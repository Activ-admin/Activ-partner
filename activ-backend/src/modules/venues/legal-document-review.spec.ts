import { ConflictException, ForbiddenException } from '@nestjs/common';
import { UserRole } from '../../common/enums/user-role.enum';
import { VenueStatus } from '../../common/enums/venue-status.enum';
import { VenuesController } from './venues.controller';
import { VenuesService } from './venues.service';

describe('venue document review', () => {
  const legal = { upsert: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn() };
  const businessProfile = { upsert: jest.fn().mockResolvedValue({}) };
  const gstRequests = { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) };
  const venue = {
    partner_id: 'owner', partners: { id: 'owner' }, review_status: VenueStatus.APPROVED,
  };
  const service = Object.assign(Object.create(VenuesService.prototype), {
    notificationsService: { notify: jest.fn().mockResolvedValue(undefined) },
    prisma: {
      venues: { findUnique: jest.fn().mockResolvedValue(venue) },
      partner_venue_legal_documents: legal,
      partner_business_profiles: businessProfile,
      $transaction: async (work: Function) => work({
        $queryRaw: jest.fn(),
        partner_venue_legal_documents: legal,
        partner_business_profiles: businessProfile,
        partner_gst_verification_requests: gstRequests,
      }),
    },
  }) as VenuesService;

  beforeEach(() => jest.clearAllMocks());

  it('queues first-time onboarding documents without a GST certificate', async () => {
    (service as any).prisma.venues.findUnique.mockResolvedValueOnce({ ...venue, review_status: 'pending', status: 'DRAFT' });
    await service.saveLegalInfo('venue', 'owner', {
      aadhaarNumber: '234567890123', aadhaarCardUrl: '/id.pdf',
      panNumber: 'ABCDE1234F', panCardUrl: '/pan.pdf',
    });
    expect(legal.upsert.mock.calls[0][0].create).toMatchObject({
      aadhaar_pending_review: true, pan_pending_review: true,
    });
  });

  it.each([
    [{ aadhaarCardUrl: '/aadhaar.pdf' }, 'Enter the Aadhaar number for the Aadhaar card.'],
    [{ aadhaarNumber: '234567890123' }, 'Upload an Aadhaar card for the Aadhaar number.'],
  ] as const)('rejects an incomplete Aadhaar pair', async (data, message) => {
    await expect(service.saveLegalInfo('venue', 'owner', data)).rejects.toThrow(message);
    expect(legal.upsert).not.toHaveBeenCalled();
  });

  it.each([
    [{ panCardUrl: '/pan.pdf' }, 'Enter the PAN number for the PAN card.'],
    [{ panNumber: 'ABCDE1234F' }, 'Upload a PAN card for the PAN number.'],
  ] as const)('rejects an incomplete PAN pair', async (data, message) => {
    await expect(service.saveLegalInfo('venue', 'owner', data)).rejects.toThrow(message);
    expect(legal.upsert).not.toHaveBeenCalled();
  });

  it.each([
    [{ gstinDocUrl: '/gst.pdf' }, 'Enter the GST number for the GST certificate.'],
    [{ gstNumber: '27AAPFU0939F1ZV' }, 'Upload a GST certificate for the GST number.'],
  ] as const)('rejects an incomplete GST pair', async (data, message) => {
    await expect(service.saveLegalInfo('venue', 'owner', data)).rejects.toThrow(message);
    expect(legal.upsert).not.toHaveBeenCalled();
  });

  it('allows saving legal info without GST because GST is optional', async () => {
    await service.saveLegalInfo('venue', 'owner', { gstName: 'Optional Biz' });
    expect(legal.upsert).toHaveBeenCalled();
  });

  it('allows a replacement using the saved PAN number', async () => {
    legal.findUnique.mockResolvedValueOnce({ pan_number: 'ABCDE1234F' });
    await service.saveLegalInfo('venue', 'owner', { panCardUrl: '/pan.pdf' });
    expect(legal.upsert.mock.calls[0][0].update).toMatchObject({ pan_card_url: '/pan.pdf' });
  });

  it('clears the PAN card and number from both records on removal', async () => {
    const controller = Object.assign(Object.create(VenuesController.prototype), {
      venuesService: service,
    }) as VenuesController;
    await controller.saveLegalInfo('venue', { id: 'admin', role: UserRole.ADMIN },
      { clearPanCard: 'true', panNumber: 'ABCDE1234F' }, {});
    expect(legal.upsert.mock.calls[0][0].update).toMatchObject({
      pan_card_url: null, pan_number: null, pan_pending_review: false,
    });
    expect(businessProfile.upsert.mock.calls[0][0].update).toMatchObject({
      pan_document_url: null, pan_number: null,
    });
  });

  it('clears GST number, name, document, and verification requests on removal', async () => {
    const controller = Object.assign(Object.create(VenuesController.prototype), {
      venuesService: service,
    }) as VenuesController;
    await controller.saveLegalInfo('venue', { id: 'admin', role: UserRole.ADMIN },
      { clearGstinDoc: 'true', gstNumber: '27AAPFU0939F1ZV', gstName: 'Biz' }, {});
    expect(legal.upsert.mock.calls[0][0].update).toMatchObject({
      gstin_doc_url: null, gst_number: null, gst_name: null, gst_pending_review: false,
    });
    expect(businessProfile.upsert.mock.calls[0][0].update).toMatchObject({
      gst_document_url: null, gst_number: null,
    });
    expect(gstRequests.deleteMany).toHaveBeenCalledWith({ where: { partner_id: 'owner' } });
  });

  it('clears Aadhaar number, name, and document on removal', async () => {
    const controller = Object.assign(Object.create(VenuesController.prototype), {
      venuesService: service,
    }) as VenuesController;
    await controller.saveLegalInfo('venue', { id: 'admin', role: UserRole.ADMIN },
      { clearAadhaarCard: 'true', aadhaarNumber: '234567890123', aadhaarName: 'Gshhs' }, {});
    expect(legal.upsert.mock.calls[0][0].update).toMatchObject({
      aadhaar_card_url: null, aadhaar_number: null, aadhaar_name: null, aadhaar_pending_review: false,
    });
  });

  it('marks only the replacement pending when the owner uploads it', async () => {
    legal.findUnique.mockResolvedValueOnce({ aadhaar_number: '234567890123' });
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
