import { ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdminCreateVenueDto } from './dto/admin-create-venue.dto';
import { VenuesService } from './venues.service';

describe('admin venue initial activity selection', () => {
  const first = '00000000-0000-4000-8000-000000000001';
  const second = '00000000-0000-4000-8000-000000000002';
  const input = { partnerId: '00000000-0000-4000-8000-000000000003', name: 'Sports Arena' };

  it('accepts exactly one category', async () => {
    expect(await validate(plainToInstance(AdminCreateVenueDto, { ...input, categoryIds: [first] }))).toHaveLength(0);
  });

  it.each([
    { categoryIds: [] },
    { categoryIds: [first, second] },
    { categoryIds: [first, first] },
  ])('rejects an invalid category count: $categoryIds', async ({ categoryIds }) => {
    const errors = await validate(plainToInstance(AdminCreateVenueDto, { ...input, categoryIds }));
    expect(errors.some(error => error.property === 'categoryIds')).toBe(true);
  });

  it('retains inherited UUID validation', async () => {
    const errors = await validate(plainToInstance(AdminCreateVenueDto, { ...input, categoryIds: ['not-a-category-id'] }));
    expect(errors.some(error => error.property === 'categoryIds')).toBe(true);
  });

  it('rejects a scalar category ID rather than accepting it as an array', async () => {
    const errors = await validate(plainToInstance(AdminCreateVenueDto, { ...input, categoryIds: first }));
    expect(errors.some(error => error.property === 'categoryIds')).toBe(true);
  });
});

describe('admin venue duplicate phone & email validation', () => {
  const partnerId = '00000000-0000-4000-8000-000000000003';
  const categoryId = '00000000-0000-4000-8000-000000000001';

  const makeService = (txOverrides: Record<string, any> = {}) => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      venues: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'venue-1' }),
        ...txOverrides.venues,
      },
      partner_venue_profiles: { create: jest.fn().mockResolvedValue({}) },
      venue_category_links: { createMany: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      partners: {
        findUnique: jest.fn().mockResolvedValue({
          id: partnerId,
          partner_business_profiles: {
            email: 'owner@example.com',
            phone_e164: '+919876543210',
          },
          partner_users: [
            { users: { email: 'owner@example.com', phone_e164: '+919876543210' } },
          ],
        }),
      },
      partner_service_categories: {
        findMany: jest.fn().mockResolvedValue([{ id: categoryId, name: 'Cricket', slug: 'cricket', status: 'APPROVED' }]),
      },
      activities: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(async (fn: any) => fn(tx)),
    };
    const commissionService = {
      getCommissionByCity: jest.fn().mockResolvedValue({ commissionPercentage: 15 }),
    };
    const service = new VenuesService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      prisma as any,
      commissionService as any,
    );
    return { service, tx };
  };

  it('rejects creating a venue when a non-archived venue already uses the same phone number', async () => {
    const { service, tx } = makeService({
      venues: {
        findFirst: jest.fn().mockResolvedValueOnce({ id: 'existing-venue' }),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
      },
    });

    await expect(
      service.create(
        {
          partnerId,
          categoryIds: [categoryId],
          name: 'New Sports Arena',
          venuePhone: '9876543210',
          latitude: 12.9716,
          longitude: 77.5946,
        } as AdminCreateVenueDto,
        partnerId,
        { rejectDuplicates: true },
      ),
    ).rejects.toThrow(new ConflictException('A venue with this phone number already exists'));

    expect(tx.venues.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { not: 'ARCHIVED' },
          partner_venue_profiles: {
            OR: [
              { contact_phone_e164: { in: ['9876543210', '+919876543210', '919876543210'] } },
              { owner_phone_e164: { in: ['9876543210', '+919876543210', '919876543210'] } },
            ],
          },
        }),
      }),
    );
    expect(tx.venues.create).not.toHaveBeenCalled();
  });

  it('rejects creating a venue when a non-archived venue already exists for the same partner email and phone', async () => {
    const { service, tx } = makeService({
      venues: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ id: 'existing-partner-venue' }),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
      },
    });

    await expect(
      service.create(
        {
          partnerId,
          categoryIds: [categoryId],
          name: 'Another Arena',
          venuePhone: '9123456789',
          latitude: 12.9716,
          longitude: 77.5946,
        } as AdminCreateVenueDto,
        partnerId,
        { rejectDuplicates: true },
      ),
    ).rejects.toThrow(
      new ConflictException('A venue with this email and phone number already exists'),
    );

    expect(tx.venues.create).not.toHaveBeenCalled();
  });
});
