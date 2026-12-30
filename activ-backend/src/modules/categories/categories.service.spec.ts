import { NotFoundException } from '@nestjs/common';
import { QuestionsService } from '../questions/questions.service';
import { CategoriesService } from './categories.service';
import { CategoryType } from '../../common/enums/category-type.enum';
import { PaginationDto } from '../../common/dto/pagination.dto';

describe('category deletion', () => {
  const archive = jest.fn();
  const updateMany = jest.fn();
  const tx = {
    partner_service_categories: { updateManyAndReturn: archive },
    activities: { updateMany },
  };
  const invalidateTags = jest.fn();
  const service = new CategoriesService(
    { $transaction: (run: (client: typeof tx) => unknown) => run(tx) } as any,
    { invalidateTags } as any,
  );

  beforeEach(() => jest.clearAllMocks());

  it('archives only the catalogue pair without touching venue records', async () => {
    archive.mockResolvedValueOnce([{ slug: 'court', name: 'Court' }]);
    await service.remove('category');
    expect(archive).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'category', deleted_at: null },
      data: { deleted_at: expect.any(Date), updated_at: expect.any(Date), status: 'ARCHIVED' },
    }));
    expect(updateMany).toHaveBeenCalledWith({
      where: { sport_code: 'court', name: 'Court' }, data: { status: 'ARCHIVED' },
    });
    expect(invalidateTags).toHaveBeenCalledWith('categories');
  });

  it('rejects repeated deletion', async () => {
    archive.mockResolvedValueOnce([]);
    await expect(service.remove('category')).rejects.toBeInstanceOf(NotFoundException);
    expect(updateMany).not.toHaveBeenCalled();
    expect(invalidateTags).not.toHaveBeenCalled();
  });

  it('propagates unrelated database failures', async () => {
    const failure = new Error('Unavailable');
    archive.mockRejectedValueOnce(failure);
    await expect(service.remove('category')).rejects.toBe(failure);
  });

  it('excludes deleted categories from both lists, counts, edits and question assignments', async () => {
    const categories = {
      findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn().mockResolvedValue(null),
    };
    const db = { partner_service_categories: categories, activities: { findMany: async () => [] } } as any;
    const catalogue = new CategoriesService(db);
    await catalogue.findAll(new PaginationDto());
    await catalogue.findAllActive();
    for (const query of [categories.findMany, categories.count]) {
      expect(query.mock.calls.map(([args]) => args.where)).toEqual([
        { deleted_at: null }, { deleted_at: null, status: 'APPROVED' },
      ]);
    }
    await expect(catalogue.toggleStatus('gone')).rejects.toBeInstanceOf(NotFoundException);
    await expect(catalogue.update('gone', { isActive: true })).rejects.toBeInstanceOf(NotFoundException);
    await expect(new QuestionsService(db).create({ categoryId: 'gone' } as any)).rejects.toBeInstanceOf(NotFoundException);
    for (const [args] of categories.findUnique.mock.calls) {
      expect(args.where).toEqual({ id: 'gone', deleted_at: null });
    }
  });
});

it('keeps category artwork in admin and active listings until replaced or cleared', async () => {
  const imageUrl = 'https://res.cloudinary.com/example/image/upload/category.png';
  let row: Record<string, unknown> | undefined;
  const categories = {
    findUnique: jest.fn(() => row),
    create: jest.fn(({ data }) => (row = data)),
    update: jest.fn(({ data }) => {
      const changes = Object.entries(data).filter(([, value]) => value !== undefined);
      return row = { ...row, ...Object.fromEntries(changes) };
    }),
    findMany: jest.fn(() => [row]),
    count: jest.fn(() => 1),
  };
  const service = new CategoriesService({
    partner_service_categories: categories,
    activities: {
      create: jest.fn(({ data }) => data),
      findFirst: jest.fn(), findMany: jest.fn(() => []),
    },
  } as any);
  const created = await service.create({ name: 'Abcdef', type: CategoryType.SINGLE_BOOKING, imageUrl });
  expect(created.imageUrl).toBe(imageUrl);
  expect((await service.update(created.id, { description: 'Updated' })).imageUrl).toBe(imageUrl);
  expect((await service.findAll(new PaginationDto()))[0][0].imageUrl).toBe(imageUrl);
  const replacement = imageUrl + '?v=2';
  await service.update(created.id, { imageUrl: replacement });
  expect((await service.findAllActive())[0].imageUrl).toBe(replacement);
  expect((await service.update(created.id, { imageUrl: '' })).imageUrl).toBeNull();
});
