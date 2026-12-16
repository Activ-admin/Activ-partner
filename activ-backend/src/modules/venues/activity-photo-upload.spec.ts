const sharp: typeof import('sharp').default = require('sharp');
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

  let photo: Buffer;
  beforeAll(async () => {
    photo = await sharp({ create: { width: 128, height: 128, channels: 3, background: '#6945ae' } }).png().toBuffer();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    findManagedActivity.mockResolvedValue({ partner_venue_images: [] });
    cloudinaryService.uploadFiles.mockResolvedValue(['photo-url']);
    venuesService.uploadActivityImages.mockResolvedValue({ id: 'activity', imageUrls: ['photo-url'] });
  });

  it('replaces the reviewed batch on retry', async () => {
    const files = [{ buffer: photo }] as Express.Multer.File[];
    await controller.uploadActivityImages('activity', { id: 'partner' }, files, 'true');
    expect(venuesService.uploadActivityImages).toHaveBeenCalledWith(
      'activity', ['photo-url'], 'partner', true, false, expect.any(Array),
    );
  });

  it('preserves append behavior for other callers', async () => {
    await controller.uploadActivityImages('activity', { id: 'partner' }, [{ buffer: photo }] as Express.Multer.File[]);
    expect(venuesService.uploadActivityImages).toHaveBeenCalledWith(
      'activity', ['photo-url'], 'partner', false, false, expect.any(Array),
    );
  });

  it('allows an admin to append to the selected activity', async () => {
    const files = [{ buffer: photo }] as Express.Multer.File[];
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
      originalname, buffer: photo,
    })) as Express.Multer.File[];
    await expect(controller.uploadActivityImages('activity', { id: 'partner' }, files))
      .rejects.toThrow('Upload different image.');
    expect(cloudinaryService.uploadFiles).not.toHaveBeenCalled();
    expect(venuesService.uploadActivityImages).not.toHaveBeenCalled();
  });

  it('rejects a recompressed photo even when an older entry has a different byte hash', async () => {
    const url = 'https://res.cloudinary.com/example/image/upload/old.jpg';
    findManagedActivity.mockResolvedValueOnce({ partner_venue_images: [{ url, metadata: { contentHash: 'older' } }] });
    cloudinaryService.downloadDocument.mockResolvedValueOnce({ bytes: photo });
    const buffer = await sharp(photo).resize(64).jpeg({ quality: 40 }).toBuffer();
    await expect(controller.uploadActivityImages('activity', { id: 'partner' },
      [{ originalname: 'copy.jpg', buffer }] as Express.Multer.File[])).rejects.toThrow('Upload different image.');
    expect(cloudinaryService.uploadFiles).not.toHaveBeenCalled();
  });

  it('uses saved previews to reject a later JPEG without fetching the original', async () => {
    const source = sharp(Buffer.from('<svg width="120" height="120"><rect width="120" height="120" fill="white"/><circle cx="60" cy="60" r="48" fill="purple"/></svg>'));
    const first = await source.clone().jpeg({ quality: 40 }).toBuffer();
    await controller.uploadActivityImages('activity', { id: 'partner' }, [{ buffer: first }] as Express.Multer.File[]);
    const metadata = venuesService.uploadActivityImages.mock.calls[0][5][0];
    findManagedActivity.mockResolvedValueOnce({ partner_venue_images: [{ metadata }] });
    const copy = await source.clone().jpeg({ quality: 85 }).toBuffer();
    await expect(controller.uploadActivityImages('activity', { id: 'partner' },
      [{ buffer: copy }] as Express.Multer.File[])).rejects.toThrow('Upload different image.');
    expect(cloudinaryService.downloadDocument).not.toHaveBeenCalled();
    expect(cloudinaryService.uploadFiles).toHaveBeenCalledTimes(1);
  });

  it('allows distinct photos with the same filename', async () => {
    const other = await sharp(photo).negate().png().toBuffer();
    const files = [photo, other].map(buffer => ({ originalname: 'photo.png', buffer })) as Express.Multer.File[];
    await controller.uploadActivityImages('activity', { id: 'partner' }, files);
    expect(cloudinaryService.uploadFiles).toHaveBeenCalledTimes(1);
  });

  it('blocks differently encoded duplicates during venue onboarding before storage', async () => {
    const copy = await sharp(photo).jpeg({ quality: 85 }).toBuffer();
    const files = [photo, copy].map(buffer => ({ buffer })) as Express.Multer.File[];
    await expect(controller.uploadServiceImages('venue', { id: 'partner' }, files,
      { serviceName: 'Gym', replaceImages: 'true' })).rejects.toThrow('Upload different image.');
    expect(cloudinaryService.uploadFiles).not.toHaveBeenCalled();
  });

  it('rejects a renamed copy of a legacy photo and allows it after removal', async () => {
    const bytes = photo;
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
      [{ originalName: 'renamed.jpg', contentHash: createHash('sha256').update(bytes).digest('hex'), preview: expect.any(String) }],
    );
  });
});
