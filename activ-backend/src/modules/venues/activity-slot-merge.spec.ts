import { VenuesService } from './venues.service';

describe('merged facility slot availability', () => {
  function setup() {
    const activity: any = {
      id: 'activity', facility_id: 'facility', status: 'APPROVED',
      service_category_id: 'category', min_duration_minutes: 60,
      venues: { partner_id: 'partner', booking_accept: true },
    };
    const prisma: any = {
      partner_venue_services: { findFirst: jest.fn().mockResolvedValue(activity) },
      partner_venue_availability: {
        findMany: jest.fn().mockResolvedValue([
          { open_time: '06:00', close_time: '07:00' },
        ])
      },
      slots: {
        findMany: jest.fn().mockResolvedValue([{
          starts_at: new Date('2030-01-01T00:30:00Z'),
          ends_at: new Date('2030-01-01T01:30:00Z'),
          status: 'AVAILABLE', capacity: 1, booked_quantity: 0,
        }])
      },
      bookings: { findMany: jest.fn().mockResolvedValue([]) },
      partner_walk_in_reservations: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = Object.assign(Object.create(VenuesService.prototype), { prisma }) as VenuesService;
    const load = (court = 'Court 01') => service.getActivitySlots('venue', 'activity', 'partner', '2030-01-01', court);
    return { prisma, load, activity };
  }

  it('queries an IST calendar day and displays generated UTC slots in IST', async () => {
    const { prisma, load } = setup();
    expect((await load()).slots).toEqual([{ startTime: '06:00', endTime: '07:00', status: 'available' }]);
    expect(prisma.slots.findMany.mock.calls[0][0].where.starts_at).toEqual({
      gte: new Date('2029-12-31T18:30:00Z'), lt: new Date('2030-01-01T18:30:00Z'),
    });
  });

  it('keeps walk-in reservations unavailable when facility slots exist', async () => {
    const { prisma, load } = setup();
    // Walk-in records store India wall-clock time as the corresponding UTC instant.
    prisma.partner_walk_in_reservations.findMany.mockResolvedValue([{
      id: 'reservation', starts_at: new Date('2030-01-01T00:30:00Z'),
      ends_at: new Date('2030-01-01T01:30:00Z'),
      notes: 'Court: Court 01',
    }]);
    expect((await load()).slots[0]).toMatchObject({ status: 'walk_in_reserved', reservationId: 'reservation' });
    expect((await load('Court 02')).slots[0]).toMatchObject({ status: 'available' });
  });

  it.each([true, false])('detects ACTIV bookings with generated slots = %s', async (generated) => {
    const { prisma, load } = setup();
    if (!generated) prisma.slots.findMany.mockResolvedValue([]);
    prisma.bookings.findMany.mockResolvedValue([{
      slots: { starts_at: new Date('2030-01-01T00:30:00Z'), ends_at: new Date('2030-01-01T01:30:00Z') },
      booking_allocations: [],
    }]);
    expect((await load()).slots[0]).toMatchObject({ startTime: '06:00', status: 'activ_booking' });
  });

  it('marks an interval occupied when it is only present in a later allocation', async () => {
    const { prisma, load } = setup();
    prisma.bookings.findMany.mockResolvedValue([{
      slots: { starts_at: new Date('2029-12-31T23:30:00Z'), ends_at: new Date('2030-01-01T00:30:00Z') },
      booking_allocations: [{
        slots: { starts_at: new Date('2030-01-01T00:30:00Z'), ends_at: new Date('2030-01-01T01:30:00Z') },
      }],
    }]);
    expect((await load()).slots[0]).toMatchObject({ status: 'activ_booking' });
  });

  it.each(['matchFormat', 'turfSize', 'courtSize'])('includes saved %s in court labels', async key => {
    const { activity, load } = setup();
    activity.onboarding_data = { numberOfCourt: 2, [key]: '6*6' };
    expect((await load()).courts).toEqual(['Court 01 (6*6)', 'Court 02 (6*6)']);
  });
  it('uses the saved match format before the court surface, including array answers', async () => {
    const { activity, prisma, load } = setup();
    activity.onboarding_data = { courtType: 'Wooden' };
    prisma.partner_venue_answers = {
      findMany: jest.fn().mockResolvedValue([
        { answer: ['6*6'], partner_service_questions: { question: 'Match Format' } },
        { answer: 'Wooden', partner_service_questions: { question: 'Court Type' } },
      ])
    };
    expect((await load()).courts).toEqual(['Court 01 (6*6)']);
  });
  it('retains explicit court names without duplicating their saved detail', async () => {
    const { activity, load } = setup();
    activity.onboarding_data = { courtSize: '6*6', courts: ['Court 01 (6*6)'] };
    expect((await load()).courts).toEqual(['Court 01 (6*6)']);
  });
  it('does not invent a size when no court detail was saved', async () => {
    const { load } = setup();
    expect((await load()).courts).toEqual(['Court 01']);
  });

  it('auto-publishes a missing catalogue activity when syncing approved partner availability to slots', async () => {
    const createdSlots: any[] = [];
    const prisma: any = {
      partner_venue_services: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'svc-1',
            venue_id: 'venue-1',
            service_category_id: 'cat-1',
            title: 'Adventure Sports',
            min_duration_minutes: 60,
            capacity: 6,
            price_per_hour_paise: BigInt(80000),
            facility_id: null,
            partner_service_categories: { id: 'cat-1', slug: 'adventure-sports', name: 'Adventure Sports' },
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
      activities: {
        findFirst: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({ id: 'act-1', sport_code: 'adventure-sports', name: 'Adventure Sports', status: 'PUBLISHED' }),
      },
      venue_activities: { upsert: jest.fn().mockResolvedValue({}) },
      facilities: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'fac-1', venue_id: 'venue-1', activity_id: 'act-1' }),
      },
      partner_venue_availability: {
        findMany: jest.fn().mockResolvedValue([
          { day: 'monday', open_time: '09:00 AM', close_time: '11:00 AM', capacity: 6, price_paise: BigInt(80000), discounted_price_paise: BigInt(50000) },
          { day: 'tuesday', open_time: '09:00 AM', close_time: '11:00 AM', capacity: 6, price_paise: BigInt(80000), discounted_price_paise: BigInt(50000) },
          { day: 'wednesday', open_time: '09:00 AM', close_time: '11:00 AM', capacity: 6, price_paise: BigInt(80000), discounted_price_paise: BigInt(50000) },
          { day: 'thursday', open_time: '09:00 AM', close_time: '11:00 AM', capacity: 6, price_paise: BigInt(80000), discounted_price_paise: BigInt(50000) },
          { day: 'friday', open_time: '09:00 AM', close_time: '11:00 AM', capacity: 6, price_paise: BigInt(80000), discounted_price_paise: BigInt(50000) },
          { day: 'saturday', open_time: '09:00 AM', close_time: '11:00 AM', capacity: 6, price_paise: BigInt(80000), discounted_price_paise: BigInt(50000) },
          { day: 'sunday', open_time: '09:00 AM', close_time: '11:00 AM', capacity: 6, price_paise: BigInt(80000), discounted_price_paise: BigInt(50000) },
        ]),
      },
      slots: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockImplementation(async ({ data }) => { createdSlots.push(...data); }),
      },
    };
    const service = Object.assign(Object.create(VenuesService.prototype), { prisma }) as any;
    await service.syncLegacyActivitySlotsInTransaction(prisma, 'venue-1');
    expect(prisma.activities.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { sport_code_name: { sport_code: 'adventure-sports', name: 'Adventure Sports' } },
      create: expect.objectContaining({ sport_code: 'adventure-sports', name: 'Adventure Sports', status: 'PUBLISHED' }),
    }));
    expect(prisma.facilities.create).toHaveBeenCalled();
    expect(createdSlots.length).toBeGreaterThan(0);
    expect(createdSlots[0].price_paise).toBe(BigInt(50000));
  });
});
