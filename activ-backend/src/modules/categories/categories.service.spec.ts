import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { CategoriesService } from './categories.service';
import { CategoryType } from '../../common/enums/category-type.enum';
import { PaginationDto } from '../../common/dto/pagination.dto';

describe('category deletion', () => {
  const remove = jest.fn();
  const invalidateTags = jest.fn();
  const service = new CategoriesService(
    { partner_service_categories: { delete: remove } } as any,
    { invalidateTags } as any,
  );

  beforeEach(() => jest.clearAllMocks());

  it('deletes an unused category and refreshes the catalogue', async () => {
    await service.remove('unused');
    expect(remove).toHaveBeenCalledWith({ where: { id: 'unused' } });
    expect(invalidateTags).toHaveBeenCalledWith('categories');
  });

  it.each([
    ['P2003', ConflictException],
    ['P2025', NotFoundException],
  ] as const)('handles %s without invalidating the catalogue', async (code, expected) => {
    remove.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('Rejected', {
      code, clientVersion: 'test',
    }));
    await expect(service.remove('category')).rejects.toBeInstanceOf(expected);
    expect(invalidateTags).not.toHaveBeenCalled();
  });

  it('propagates unrelated database failures', async () => {
    const failure = new Error('Unavailable');
    remove.mockRejectedValueOnce(failure);
    await expect(service.remove('category')).rejects.toBe(failure);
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
