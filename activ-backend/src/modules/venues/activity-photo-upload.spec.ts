import { BadRequestException } from '@nestjs/common';
import { VenuesController } from './venues.controller';

describe('activity photo review uploads', () => {
  const venuesService = { uploadActivityImages: jest.fn() };
  const cloudinaryService = { uploadFiles: jest.fn() };
  const controller = Object.assign(Object.create(VenuesController.prototype), {
    venuesService, cloudinaryService,
  }) as VenuesController;

  beforeEach(() => {
    jest.clearAllMocks();
    cloudinaryService.uploadFiles.mockResolvedValue(['photo-url']);
    venuesService.uploadActivityImages.mockResolvedValue({ id: 'activity', imageUrls: ['photo-url'] });
  });

  it('replaces the reviewed batch on retry', async () => {
    const files = [{ buffer: Buffer.from('photo') }] as Express.Multer.File[];
    await controller.uploadActivityImages('activity', { id: 'partner' }, files, 'true');
    expect(venuesService.uploadActivityImages).toHaveBeenCalledWith(
      'activity', ['photo-url'], 'partner', true, false,
    );
  });

  it('preserves append behavior for other callers', async () => {
    await controller.uploadActivityImages('activity', { id: 'partner' }, [{ buffer: Buffer.from('photo') }] as Express.Multer.File[]);
    expect(venuesService.uploadActivityImages).toHaveBeenCalledWith(
      'activity', ['photo-url'], 'partner', false, false,
    );
  });

  it('allows an admin to append to the selected activity', async () => {
    const files = [{ buffer: Buffer.from('photo') }] as Express.Multer.File[];
    await controller.uploadActivityImages('activity', { id: 'admin', role: 'admin' }, files);
    expect(venuesService.uploadActivityImages).toHaveBeenCalledWith(
      'activity', ['photo-url'], 'admin', false, true,
    );
  });

  it('rejects an empty replacement without deleting saved photos', async () => {
    await expect(controller.uploadActivityImages('activity', { id: 'partner' }, [], 'true'))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(cloudinaryService.uploadFiles).not.toHaveBeenCalled();
    expect(venuesService.uploadActivityImages).not.toHaveBeenCalled();
  });

  it('rejects duplicate bytes even with different filenames before uploading', async () => {
    const files = ['original.jpg', 'copy.jpg'].map(originalname => ({
      originalname, buffer: Buffer.from('same photo'),
    })) as Express.Multer.File[];
    await expect(controller.uploadActivityImages('activity', { id: 'partner' }, files))
      .rejects.toThrow('Photo already added');
    expect(cloudinaryService.uploadFiles).not.toHaveBeenCalled();
    expect(venuesService.uploadActivityImages).not.toHaveBeenCalled();
  });

  it('allows different photos with the same filename', async () => {
    const files = ['first photo', 'second photo'].map(content => ({
      originalname: 'photo.jpg', buffer: Buffer.from(content),
    })) as Express.Multer.File[];
    await controller.uploadActivityImages('activity', { id: 'partner' }, files);
    expect(cloudinaryService.uploadFiles).toHaveBeenCalledWith(files, 'activ/services', 'image');
  });
});
