import { Injectable, INestApplication, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { PassportModule, PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { VenuesController } from './venues.controller';
import { VenuesService } from './venues.service';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

const secret = 'admin-venue-details-test-only';
const pendingId = 'fe9d8236-e7d7-47d1-9022-41e1fde9b2ec';
const approvedId = '11111111-1111-4111-8111-111111111111';
const missingId = '22222222-2222-4222-8222-222222222222';

@Injectable()
class TestJwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({ jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), secretOrKey: secret });
  }
  validate(payload: { role: string }) {
    return { id: 'test-user', role: payload.role };
  }
}

describe('admin venue detail access', () => {
  let app: INestApplication;
  let url: string;
  let service: VenuesService;
  let reviews: Record<string, any>;
  const submitted = new Date('2026-10-08T12:55:40.731Z');
  const token = (role: string) => new JwtService({ secret }).sign({ role }, { expiresIn: '5m' });
  const request = (path: string, role?: string) => fetch(`${url}/venues/${path}`, {
    headers: role ? { Authorization: `Bearer ${token(role)}` } : {},
  });

  beforeAll(async () => {
    service = Object.assign(Object.create(VenuesService.prototype), {
      notificationsService: { notify: jest.fn().mockResolvedValue(undefined) },
      prisma: {
        venues: { findUnique: jest.fn(async ({ where }) => reviews[where.id] ?? null) },
        partner_venue_services: { findUnique: jest.fn().mockResolvedValue(null) },
        users: { findUnique: jest.fn(async () => ({ name: 'Test Admin' })) },
        partner_venue_answers: { updateMany: jest.fn(async () => ({ count: 1 })) },
        partner_bank_accounts: { findFirst: jest.fn(async () => ({ id: 'bank-1', partner_id: 'partner', account_holder_name: 'Test Holder', bank_name: 'HDFC Bank', account_number: '1234567890', ifsc_code: 'HDFC0001234', account_type: 'SAVINGS', branch_name: 'Indore', cancelled_cheque_url: '/cheque.jpg', status: 'APPROVED', is_primary: true })) },
      },
      findOne: jest.fn(async (id: string) => {
        const review = reviews[id];
        if (!review) throw new NotFoundException('Venue not found');
        return { id, partnerId: 'partner', name: 'Arena',
          status: review.status === 'PUBLISHED' ? 'approved' : 'draft', bookingAccept: true,
          partner: { email: 'owner@example.com' }, electronicSignature: 'private-signature',
          termsAccepted: true, termsAcceptedAt: submitted,
          services: [{ id: 'activity', categoryId: 'category', status: 'approved', isActive: true },
            { id: 'draft-activity', categoryId: 'draft-category', status: 'draft', isActive: true }],
          categories: [{ id: 'category' }, { id: 'draft-category' }],
          images: [{ venueServiceId: 'activity' }, { venueServiceId: 'draft-activity' }],
          availability: { category: [], 'draft-category': [] } };
      }),
      getVenueStats: jest.fn(async () => ({ total: 2 })),
    });
    const module = await Test.createTestingModule({
      imports: [PassportModule], controllers: [VenuesController],
      providers: [TestJwtStrategy, JwtAuthGuard, RolesGuard, { provide: VenuesService, useValue: service },
        { provide: CloudinaryService, useValue: {} }],
    }).compile();
    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });

  beforeEach(() => {
    reviews = {
      [pendingId]: { status: 'DRAFT', submitted_at: submitted, approved_at: null,
        approved_by: null, rejection_reason: null, review_status: null,
        partner_venue_legal_documents: { aadhaar_name: 'Owner', aadhaar_number: 'test-aadhaar',
          aadhaar_card_url: '/aadhaar.jpg', pan_number: 'test-pan', pan_card_url: '/pan.jpg',
          gst_number: 'test-gst', gst_name: 'Company', gstin_doc_url: '/gst.jpg' } },
      [approvedId]: { status: 'PUBLISHED', submitted_at: submitted, approved_at: submitted,
        approved_by: 'admin', rejection_reason: null, partner_venue_legal_documents: null },
    };
  });

  afterAll(async () => { await app?.close(); });

  it('forbids admins from editing partner availability', async () => {
    const result = await fetch(`${url}/venues/${approvedId}/availability`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token('admin')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ venue_timing: {} }),
    });
    expect(result.status).toBe(403);
  });

  it.each(['admin', 'partner', 'team_member', 'user'])('limits answer editing for role %s', async (role) => {
    const result = await fetch(`${url}/venues/admin/${pendingId}/answers/${approvedId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token(role)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer: ['Updated response'] }),
    });
    expect(result.status).toBe(role === 'admin' ? 200 : 403);
    if (role === 'admin') expect(service['prisma'].partner_venue_answers.updateMany).toHaveBeenCalledWith({
      where: { id: approvedId, venue_id: pendingId },
      data: { answer: ['Updated response'], updated_at: expect.any(Date) },
    });
  });

  it.each(['admin', 'partner', 'team_member', 'user'])('guards venue photo uploads for role %s', async (role) => {
    const result = await fetch(`${url}/venues/admin/${pendingId}/images`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token(role)}` },
      body: new FormData(),
    });
    expect(result.status).toBe(role === 'admin' ? 400 : 403);
  });

  it('returns submitted pending details and normalized legal documents to admins', async () => {
    const response = await request(`admin/${pendingId}`, 'admin');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.data).toMatchObject({ id: pendingId, status: 'pending', submittedAt: submitted.toISOString(),
      electronicSignature: 'private-signature', termsAccepted: true,
      partner: { email: 'owner@example.com', aadhaarNumber: 'test-aadhaar', panCardUrl: '/pan.jpg', gstinDocUrl: '/gst.jpg', bankAccountNumber: '1234567890', bankName: 'HDFC Bank' }, bankAccount: { accountNumber: '1234567890', bankName: 'HDFC Bank', status: 'approved' } });
    expect(reviews[pendingId].status).toBe('DRAFT');
  });

  it('keeps an unsubmitted draft a draft', async () => {
    reviews[pendingId].submitted_at = null;
    expect((await service.findAdminVenue(pendingId)).status).toBe('draft');
  });

  it('returns approval timestamps and permits venues without legal documents', async () => {
    const venue = await service.findAdminVenue(approvedId);
    expect(venue).toMatchObject({ status: 'approved', approvedAt: submitted, approvedBy: 'admin' });
    expect(venue.partner.panNumber).toBeNull();
  });

  it.each([null, { status: 'APPROVED', account_holder_name: 'Test Holder' }])(
    'lists the bank requirement once for an absent or incomplete account (%j)',
    async (bankAccount) => {
      jest.mocked(service["prisma"].partner_bank_accounts.findFirst).mockResolvedValueOnce(bankAccount as any);
      const venue = await service.findAdminVenue(approvedId);
      expect(venue.liveReady).toBe(false);
      expect(venue.liveMissing.filter((detail) => detail === 'approved bank account')).toHaveLength(1);
    },
  );

  it.each([true, false])('checks for an approved account when the primary account is under review (approved account exists: %s)', async (hasApprovedAccount) => {
    const findBank = jest.mocked(service['prisma'].partner_bank_accounts.findFirst);
    findBank.mockClear().mockResolvedValueOnce({ id: 'pending-bank', status: 'UNDER_REVIEW' } as any);
    if (!hasApprovedAccount) findBank.mockResolvedValueOnce(null);

    const venue = await service.findAdminVenue(approvedId);

    expect(venue.bankAccount).toMatchObject({ id: 'pending-bank', status: 'under_review' });
    expect(findBank).toHaveBeenNthCalledWith(2, {
      where: { partner_id: 'partner', status: 'APPROVED' },
      orderBy: [{ is_primary: 'desc' }, { created_at: 'desc' }],
    });
    expect(venue.liveMissing.includes('approved bank account')).toBe(!hasApprovedAccount);
  });

  it.each([true, false])('checks protected bank accounts for live readiness (encrypted number exists: %s)', async (hasEncryptedNumber) => {
    jest.mocked(service['prisma'].partner_bank_accounts.findFirst).mockResolvedValueOnce({
      status: 'APPROVED', account_holder_name: 'Test Holder',
      bank_name: 'HDFC Bank', ifsc_code: 'HDFC0001234',
      account_number: null, account_number_last4: '7890',
      account_number_ciphertext: hasEncryptedNumber ? 'v1:fixture' : null,
    } as any);
    const venue = await service.findAdminVenue(approvedId);
    expect(venue.liveMissing.includes('approved bank account')).toBe(!hasEncryptedNumber);
  });

  it('returns rejected and suspended venues for admin review', async () => {
    reviews[pendingId].status = 'ARCHIVED';
    reviews[pendingId].review_status = 'suspended';
    reviews[pendingId].rejection_reason = 'Under review';
    expect(await service.findAdminVenue(pendingId)).toMatchObject({ status: 'suspended', rejectionReason: 'Under review' });
  });

  it('rejects unauthenticated access', async () => {
    expect((await request(`admin/${pendingId}`)).status).toBe(401);
  });

  it.each(['partner', 'team_member', 'user'])('rejects %s access', async (role) => {
    expect((await request(`admin/${pendingId}`, role)).status).toBe(403);
  });

  it('returns a genuine 404 for a missing venue', async () => {
    expect((await request(`admin/${missingId}`, 'admin')).status).toBe(404);
  });

  it('rejects an invalid venue UUID', async () => {
    expect((await request('admin/not-a-uuid', 'admin')).status).toBe(400);
  });

  it('does not shadow the existing static admin stats route', async () => {
    const response = await request('admin/stats', 'admin');
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ total: 2 });
  });

  it('continues to hide pending venues on the public endpoint, even from admins', async () => {
    expect((await request(pendingId)).status).toBe(404);
    expect((await request(pendingId, 'admin')).status).toBe(404);
  });

  it('returns sanitized approved public details without private or draft activity data', async () => {
    const response = await request(approvedId);
    expect(response.status).toBe(200);
    const data = (await response.json()).data;
    expect(data).not.toHaveProperty('partner');
    expect(data).not.toHaveProperty('electronicSignature');
    expect(data).not.toHaveProperty('termsAcceptedAt');
    expect(data.services.map((activity) => activity.id)).toEqual(['activity']);
    expect(data.images).toHaveLength(1);
    expect(Object.keys(data.availability)).toEqual(['category']);
  });

  it('continues to hide venues not accepting bookings from public users', async () => {
    const findOne = service.findOne.bind(service);
    const publicService = Object.assign(Object.create(VenuesService.prototype), {
      findOne: async (id: string) => ({ ...await findOne(id), bookingAccept: false }),
    });
    await expect(publicService.findPublicVenue(approvedId)).rejects.toThrow('Venue not available');
  });

  it('requires partner-configured availability slots before making a venue live', async () => {
    const venueWithoutSlots = await service.findAdminVenue(approvedId);
    expect(venueWithoutSlots.liveMissing).toContain('availability slots');

    const liveService = Object.assign(Object.create(VenuesService.prototype), {
      prisma: {
        venues: {
          findUnique: jest.fn().mockResolvedValue({
            id: approvedId,
            status: 'PUBLISHED',
            booking_accept: false,
            metadata: {},
            partner_venue_legal_documents: {
              aadhaar_name: 'Owner',
              aadhaar_number: '123456789012',
              aadhaar_card_url: '/a.jpg',
              pan_number: 'ABCDE1234F',
              pan_card_url: '/p.jpg',
            },
            partners: {
              partner_business_profiles: {
                kyc_status: 'APPROVED',
                business_name: 'Arena',
                owner_name: 'Owner',
                phone_e164: '+919876543210',
                email: 'owner@example.com',
                address_line_1: 'Street 1',
                city: 'Indore',
                state: 'MP',
                postal_code: '452001',
              },
              partner_users: [],
              partner_bank_accounts: [
                {
                  account_holder_name: 'Owner',
                  bank_name: 'HDFC Bank',
                  ifsc_code: 'HDFC0001234',
                  account_number_ciphertext: 'v1:fixture',
                },
              ],
            },
            partner_venue_profiles: null,
            partner_venue_availability: [{ open_time: '-', close_time: '-' }],
          }),
        },
      },
    });

    await expect(liveService.makeLive(approvedId, 'admin-id')).rejects.toThrow(
      'Add slots first from the partner side before making this venue live.',
    );
  });

  it('requires partner verification before making a venue live', async () => {
    const venueUnverified = await service.findAdminVenue(approvedId);
    expect(venueUnverified.liveMissing).toContain('partner verification');

    const liveService = Object.assign(Object.create(VenuesService.prototype), {
      prisma: {
        venues: {
          findUnique: jest.fn().mockResolvedValue({
            id: approvedId,
            status: 'PUBLISHED',
            booking_accept: false,
            metadata: {},
            partner_venue_legal_documents: {
              aadhaar_name: 'Owner',
              aadhaar_number: '123456789012',
              aadhaar_card_url: '/a.jpg',
              pan_number: 'ABCDE1234F',
              pan_card_url: '/p.jpg',
            },
            partners: {
              partner_business_profiles: {
                kyc_status: 'PENDING',
                business_name: 'Arena',
                owner_name: 'Owner',
                phone_e164: '+919876543210',
                email: 'owner@example.com',
                address_line_1: 'Street 1',
                city: 'Indore',
                state: 'MP',
                postal_code: '452001',
              },
              partner_users: [],
              partner_bank_accounts: [
                {
                  account_holder_name: 'Owner',
                  bank_name: 'HDFC Bank',
                  ifsc_code: 'HDFC0001234',
                  account_number_ciphertext: 'v1:fixture',
                },
              ],
            },
            partner_venue_profiles: null,
            partner_venue_availability: [{ open_time: '09:00 AM', close_time: '06:00 PM' }],
          }),
        },
      },
    });

    await expect(liveService.makeLive(approvedId, 'admin-id')).rejects.toThrow(
      'Partner must be verified before making this venue live.',
    );
  });
});
