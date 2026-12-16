import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
const sharp: typeof import('sharp').default = require('sharp');

export type ActivityPhoto = { originalName: string; contentHash: string; preview: string };

export async function activityPhotoBatch(files: Express.Multer.File[]): Promise<ActivityPhoto[]> {
  if (!files?.length) throw new BadRequestException('Please select at least one image');
  const batch: ActivityPhoto[] = [];
  for (const file of files) {
    const photo = await activityPhoto(file.buffer, file.originalname);
    if (batch.some(saved => sameActivityPhoto(photo, saved))) {
      throw new BadRequestException('Upload different image.');
    }
    batch.push(photo);
  }
  return batch;
}

export async function activityPhoto(bytes: Buffer, originalName = ''): Promise<ActivityPhoto> {
  const contentHash = createHash('sha256').update(bytes).digest('hex');
  try {
    const pixels = await sharp(bytes, { limitInputPixels: 64_000_000 })
      .rotate().resize(16, 16, { fit: 'fill' }).flatten({ background: 'white' })
      .toColourspace('srgb').raw().toBuffer();
    return { originalName, contentHash, preview: pixels.toString('base64') };
  } catch {
    throw new BadRequestException('Unable to read this photo. Please select a valid image.');
  }
}

export function sameActivityPhoto(a: ActivityPhoto, b: Record<string, unknown>): boolean {
  if (a.contentHash === b.contentHash) return true;
  if (typeof b.preview !== 'string') return false;
  const left = Buffer.from(a.preview, 'base64');
  const right = Buffer.from(b.preview, 'base64');
  if (left.length !== right.length || !left.length) return false;
  // Allow JPEG compression noise of up to six levels RMS per colour channel.
  let squaredError = 0;
  for (let i = 0; i < left.length; i++) {
    squaredError += (left[i] - right[i]) ** 2;
    if (squaredError > 6 ** 2 * left.length) return false;
  }
  return true;
}
