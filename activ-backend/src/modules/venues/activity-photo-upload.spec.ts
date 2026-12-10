import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { VenuesController } from './venues.controller';
import { VenuesService } from './venues.service';

describe('activity photo review uploads', () => {
  const findManagedActivity = jest.fn();
  const venuesService = Object.assign(Object.create(VenuesService.prototype), {
    uploadActivityImages: jest.fn(), findManagedActivity,
  });
  const cloudinaryService = { uploadFiles: jest.fn(), downloadDocument: jest.fn() };
  const controller = Object.assign(Object.create(VenuesController.prototype), {
    venuesService, cloudinaryService,
  }) as VenuesController;

  beforeEach(() => {
    jest.clearAllMocks();
    findManagedActivity.mockResolvedValue({ partner_venue_images: [] });
    cloudinaryService.uploadFiles.mockResolvedValue(['photo-url']);
    venuesService.uploadActivityImages.mockResolvedValue({ id: 'activity', imageUrls: ['photo-url'] });
  });

  it('replaces the reviewed batch on retry', async () => {
    const files = [{ buffer: Buffer.from('photo') }] as Express.Multer.File[];
    await controller.uploadActivityImages('activity', { id: 'partner' }, files, 'true');
    expect(venuesService.uploadActivityImages).toHaveBeenCalledWith(
      'activity', ['photo-url'], 'partner', true, false, expect.any(Array),
    );
  });

  it('preserves append behavior for other callers', async () => {
    await controller.uploadActivityImages('activity', { id: 'partner' }, [{ buffer: Buffer.from('photo') }] as Express.Multer.File[]);
    expect(venuesService.uploadActivityImages).toHaveBeenCalledWith(
      'activity', ['photo-url'], 'partner', false, false, expect.any(Array),
    );
  });

  it('allows an admin to append to the selected activity', async () => {
    const files = [{ buffer: Buffer.from('photo') }] as Express.Multer.File[];
    await controller.uploadActivityImages('activity', { id: 'admin', role: 'admin' }, files);
    expect(venuesService.uploadActivityImages).toHaveBeenCalledWith(
      'activity', ['photo-url'], 'admin', false, true, expect.any(Array),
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
      .rejects.toThrow('Upload different image.');
    expect(cloudinaryService.uploadFiles).not.toHaveBeenCalled();
    expect(venuesService.uploadActivityImages).not.toHaveBeenCalled();
  });

  it('rejects a renamed copy of a legacy photo and allows it after removal', async () => {
    const bytes = Buffer.from('same photo');
    const url = 'https://res.cloudinary.com/example/image/upload/legacy.jpg';
    findManagedActivity.mockResolvedValueOnce({ partner_venue_images: [{ url, metadata: null }] });
    cloudinaryService.downloadDocument.mockResolvedValueOnce({ bytes });
    const files = [{ originalname: 'renamed.jpg', buffer: bytes }] as Express.Multer.File[];
    await expect(controller.uploadActivityImages('activity', { id: 'admin', role: 'admin' }, files))
      .rejects.toThrow('Upload different image.');
    expect(cloudinaryService.downloadDocument).toHaveBeenCalledWith(url);
    expect(cloudinaryService.uploadFiles).not.toHaveBeenCalled();

    await controller.uploadActivityImages('activity', { id: 'admin', role: 'admin' }, files);
    expect(venuesService.uploadActivityImages).toHaveBeenCalledWith(
      'activity', ['photo-url'], 'admin', false, true,
      [{ originalName: 'renamed.jpg', contentHash: createHash('sha256').update(bytes).digest('hex') }],
    );
  });
});
