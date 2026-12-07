import { BadRequestException, ConflictException } from '@nestjs/common';
import { VenuesController } from './venues.controller';
import { VenuesService } from './venues.service';

const venueId = '10000000-0000-4000-8000-000000000001';
const existing = '10000000-0000-4000-8000-000000000002';
const categoryId = '10000000-0000-4000-8000-000000000003';
const questionId = '10000000-0000-4000-8000-000000000004';
const documentId = '10000000-0000-4000-8000-000000000005';

function fixture() {
  const current = [{ service_category_id: existing }];
  const tx = {
    $queryRaw: jest.fn(),
    partner_venue_services: {
      findMany: jest.fn().mockResolvedValue(current),
      updateMany: jest.fn(), create: jest.fn(),
    },
    partner_venue_availability: { deleteMany: jest.fn(), createMany: jest.fn() },
  };
  const prisma = {
    venues: { findUnique: jest.fn().mockResolvedValue({ id: venueId, partner_venue_services: current }) },
    partner_service_categories: { findMany: jest.fn().mockResolvedValue([{ id: categoryId, name: 'Basketball' }]) },
    partner_amenity_catalog: { findMany: jest.fn().mockResolvedValue([{ title: 'Parking' }]) },
    $transaction: jest.fn((run) => run(tx)),
  };
  const questions = { findByCategoryId: jest.fn().mockResolvedValue([
    { id: questionId, questionText: 'Activity Description', questionType: 'textarea', isRequired: true },
    { id: documentId, questionText: 'Floor plan', questionType: 'file', isRequired: true },
  ]) };
  const cloud = {
    uploadFiles: jest.fn(async (files: Express.Multer.File[]) => files.map((file) => `https://media.test/${file.originalname}`)),
  };
  const service = new VenuesService(null as any, questions as any, null as any, null as any,
    null as any, prisma as any, null as any);
  const controller = new VenuesController(service, cloud as any);
  const photos = [0, 1, 2, 3].map((index) => ({
    originalname: `court-${index}.jpg`, mimetype: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, index]),
  }));
  const files = [...photos, {
    originalname: 'plan.pdf', mimetype: 'application/pdf', buffer: Buffer.from('%PDF-'),
  }] as Express.Multer.File[];
  const activity = {
    categoryId, photos: [0, 1, 2, 3],
    answers: [{ questionId, answer: 'Indoor court' }],
    fileAnswers: [{ questionId: documentId, fileIndex: 4 }],
    amenities: ['Parking'],
    slots: [{ day: 'Monday', open: '09:00', close: '10:00', capacity: 8, price: 500, discountedPrice: 450 }],
  };
  const payload = { previousCategoryIds: [existing], categoryIds: [existing, categoryId], activities: [activity] };
  return { controller, cloud, payload, activity, files, tx, prisma };
}

it('stores the activity, scoped answers, photos, amenities and schedule in one category update', async () => {
  const { controller, payload, files, tx, prisma } = fixture();
  await controller.editAdminCategories(venueId, files, JSON.stringify(payload));
  expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  expect(tx.partner_venue_services.updateMany).toHaveBeenCalledWith(expect.objectContaining({
    where: { venue_id: venueId, status: { not: 'ARCHIVED' }, service_category_id: { notIn: [existing, categoryId] } },
  }));
  expect(tx.partner_venue_services.create).toHaveBeenCalledWith({ data: expect.objectContaining({
    service_category_id: categoryId, description: 'Indoor court', status: 'DRAFT',
    partner_venue_images: { createMany: { data: expect.arrayContaining([
      expect.objectContaining({ url: 'https://media.test/court-0.jpg', is_cover: true }),
    ]) } },
    partner_service_amenities: { createMany: { data: [{ title: 'Parking', sort_order: 0 }] } },
    partner_venue_answers: { createMany: { data: expect.arrayContaining([
      expect.objectContaining({ question_id: questionId, answer: 'Indoor court' }),
      expect.objectContaining({ question_id: documentId, answer: 'https://media.test/plan.pdf' }),
    ]) } },
  }) });
  expect(tx.partner_venue_availability.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({
    service_category_id: categoryId, day: 'monday', capacity: 8, price_paise: 50000n, discounted_price_paise: 45000n,
  })] });
});

it.each([
  ['missing setup', (data: ReturnType<typeof fixture>) => { data.payload.activities = []; }],
  ['too few photos', (data: ReturnType<typeof fixture>) => { data.activity.photos.pop(); }],
  ['missing required answer', (data: ReturnType<typeof fixture>) => { data.activity.answers = []; }],
  ['missing amenities', (data: ReturnType<typeof fixture>) => { data.activity.amenities = []; }],
  ['missing schedule', (data: ReturnType<typeof fixture>) => { data.activity.slots = []; }],
  ['overlapping times', (data: ReturnType<typeof fixture>) => { data.activity.slots.push({ ...data.activity.slots[0] }); }],
  ['duplicate photos', (data: ReturnType<typeof fixture>) => { data.files[1].buffer = data.files[0].buffer; }],
] as const)('rejects %s before uploading or changing the venue', async (_, invalidate) => {
  const data = fixture();
  invalidate(data);
  await expect(data.controller.editAdminCategories(venueId, data.files, JSON.stringify(data.payload)))
    .rejects.toBeInstanceOf(BadRequestException);
  expect(data.cloud.uploadFiles).not.toHaveBeenCalled();
  expect(data.prisma.$transaction).not.toHaveBeenCalled();
});

it('rejects a category selection that changed during uploads before writing anything', async () => {
  const { controller, payload, files, tx } = fixture();
  tx.partner_venue_services.findMany.mockResolvedValue([{ service_category_id: existing }, { service_category_id: categoryId }]);
  await expect(controller.editAdminCategories(venueId, files, JSON.stringify(payload))).rejects.toBeInstanceOf(ConflictException);
  expect(tx.partner_venue_services.updateMany).not.toHaveBeenCalled();
  expect(tx.partner_venue_services.create).not.toHaveBeenCalled();
});
