import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { Blob } from 'buffer';

type CloudinaryResourceType = 'image' | 'raw' | 'video' | 'auto';

@Injectable()
export class CloudinaryService {
  private readonly cloudName: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;

  constructor(config: ConfigService) {
    this.cloudName = (config.get<string>('CLOUDINARY_CLOUD_NAME') || config.get<string>('CLOUD_NAME') || '').trim();
    this.apiKey = (config.get<string>('CLOUDINARY_API_KEY') || config.get<string>('API_KEY') || '').trim();
    this.apiSecret = (config.get<string>('CLOUDINARY_API_SECRET') || config.get<string>('API_SECRET') || '').trim();
  }

  get isConfigured(): boolean {
    return Boolean(this.cloudName && this.apiKey && this.apiSecret);
  }

  async uploadFile(
    file: Express.Multer.File | undefined,
    folder: string,
    resourceType: CloudinaryResourceType = 'auto',
  ): Promise<string | undefined> {
    return this.upload(file, folder, resourceType, 'upload');
  }

  async uploadAuthenticatedFile(
    file: Express.Multer.File | undefined,
    folder: string,
    resourceType: CloudinaryResourceType = 'auto',
  ): Promise<string | undefined> {
    return this.upload(file, folder, resourceType, 'authenticated');
  }

  private async upload(
    file: Express.Multer.File | undefined,
    folder: string,
    resourceType: CloudinaryResourceType,
    deliveryType: 'upload' | 'authenticated',
  ): Promise<string | undefined> {
    if (!file) return undefined;
    if (!file.buffer) {
      throw new BadRequestException('Upload file is missing in-memory data.');
    }
    if (!this.isConfigured) {
      throw new ServiceUnavailableException(
        'Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.',
      );
    }

    const uploadResourceType = this.resourceTypeForFile(file, resourceType);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const params = { folder, timestamp, ...(deliveryType === 'authenticated' && { type: deliveryType }) };
    const signature = this.sign(params);
    const form = new (globalThis as any).FormData();
    form.append('file', new Blob([file.buffer], { type: file.mimetype }), file.originalname);
    for (const [key, value] of Object.entries(params)) form.append(key, value);
    form.append('api_key', this.apiKey);
    form.append('signature', signature);

    const response = await (globalThis as any).fetch(
      `https://api.cloudinary.com/v1_1/${this.cloudName}/${uploadResourceType}/upload`,
      { method: 'POST', body: form },
    );

    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.secure_url) {
      throw new ServiceUnavailableException(
        body.error?.message || 'Cloudinary upload failed. Please try again.',
      );
    }

    return body.secure_url;
  }

  async downloadDocument(sourceUrl: string): Promise<{ bytes: Buffer; contentType: string }> {
    const parsed = this.parseOwnedDocumentUrl(sourceUrl);
    const candidates = [sourceUrl];
    if (/\.pdf$/i.test(parsed.pathname)) {
      if (sourceUrl.includes('/image/')) candidates.push(sourceUrl.replace('/image/', '/raw/'));
      else if (sourceUrl.includes('/raw/')) candidates.push(sourceUrl.replace('/raw/', '/image/'));
    }
    const failures: number[] = [];
    for (const candidate of [...new Set(candidates)]) {
      const direct = await this.readDocument(candidate, failures);
      if (direct) return direct;
    }
    for (const candidate of [...new Set(candidates)]) {
      const signedUrl = this.authenticatedDownloadUrl(new URL(candidate));
      if (!signedUrl) continue;
      const signed = await this.readDocument(signedUrl, failures);
      if (signed) return signed;
    }
    if (failures.length && failures.every(status => status === 404)) {
      throw new NotFoundException('This document was not found in Cloudinary. Upload it again.');
    }
    throw new ServiceUnavailableException('The document could not be retrieved from Cloudinary.');
  }

  async uploadFiles(
    files: Express.Multer.File[] | undefined,
    folder: string,
    resourceType: CloudinaryResourceType = 'auto',
  ): Promise<string[]> {
    if (!files?.length) return [];
    return Promise.all(files.map((file) => this.uploadFile(file, folder, resourceType))) as Promise<string[]>;
  }

  async downloadPdf(sourceUrl: string): Promise<Buffer> {
    const parsed = this.parseOwnedDocumentUrl(sourceUrl);

    const candidates = [sourceUrl];
    if (sourceUrl.includes('/image/upload/')) {
      candidates.push(sourceUrl.replace('/image/upload/', '/raw/upload/'));
    } else if (sourceUrl.includes('/raw/upload/')) {
      candidates.push(sourceUrl.replace('/raw/upload/', '/image/upload/'));
    }

    const failures: Array<{ status: number; detail: string }> = [];
    const readPdf = async (candidate: string): Promise<Buffer | null> => {
      const response = await fetch(candidate, {
        headers: { Accept: 'application/pdf' },
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
      }).catch(() => null);
      if (!response) return null;
      if (!response.ok) {
        failures.push({ status: response.status, detail: response.headers.get('x-cld-error') || '' });
        return null;
      }
      const length = Number(response.headers.get('content-length') || 0);
      if (length > 10 * 1024 * 1024) throw new BadRequestException('PDF exceeds the 10 MB viewing limit.');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length <= 10 * 1024 * 1024 && bytes.subarray(0, 5).toString() === '%PDF-') {
        return bytes;
      }
      return null;
    };
    for (const candidate of [...new Set(candidates)]) {
      const bytes = await readPdf(candidate);
      if (bytes) return bytes;
    }

    // The admin endpoint may retrieve an original using account credentials
    // even when anonymous CDN delivery requires authentication.
    if (this.isConfigured && failures.some(({ status }) => status === 401 || status === 403)) {
      for (const candidate of [...new Set(candidates)]) {
        const signedUrl = this.authenticatedDownloadUrl(new URL(candidate));
        if (!signedUrl) continue;
        const bytes = await readPdf(signedUrl);
        if (bytes) return bytes;
      }
    }

    if (failures.some(({ detail }) =>
      /(?:pdf|zip).*(?:block|disallow|not allowed|disabled)|(?:block|disallow|not allowed|disabled).*(?:pdf|zip)/i.test(detail),
    )) {
      throw new ServiceUnavailableException(
        'Cloudinary is blocking PDF delivery. In Cloudinary Console, open Settings > Security, enable "Allow delivery of PDF and ZIP files", save, and retry after the cached error expires.',
      );
    }
    if (failures.some(({ status }) => status === 401 || status === 403)) {
      throw new ServiceUnavailableException(
        'Cloudinary denied access to this PDF. Check the asset access permissions and the PDF/ZIP delivery setting in Cloudinary Security settings.',
      );
    }
    if (failures.length === new Set(candidates).size && failures.every(({ status }) => status === 404)) {
      throw new NotFoundException('This PDF was not found in Cloudinary. Upload the document again.');
    }
    throw new ServiceUnavailableException(
      'The PDF could not be retrieved from Cloudinary. Please retry. If the problem continues, check that the uploaded file is a valid PDF.',
    );
  }

  private authenticatedDownloadUrl(source: URL): string | null {
    const segments = source.pathname.split('/').slice(2);
    const resourceType = segments.shift();
    const deliveryType = segments.shift();
    if (!['image', 'raw'].includes(resourceType ?? '') ||
        !['upload', 'private', 'authenticated'].includes(deliveryType ?? '')) return null;
    if (/^s--[\w-]+--$/.test(segments[0] ?? '')) segments.shift();
    if (/^v\d+$/.test(segments[0] ?? '')) segments.shift();
    let publicId: string;
    try { publicId = decodeURIComponent(segments.join('/')); } catch { return null; }
    if (!publicId) return null;
    const format = publicId.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
    // Raw public IDs include their extension; image IDs exclude the format.
    if (resourceType === 'image' && format) publicId = publicId.slice(0, -(format.length + 1));
    const timestamp = Math.floor(Date.now() / 1000);
    const params: Record<string, string> = {
      public_id: publicId, type: deliveryType!,
      timestamp: String(timestamp), expires_at: String(timestamp + 120),
      ...(resourceType === 'image' && format ? { format } : {}),
    };
    const query = new URLSearchParams({ ...params, api_key: this.apiKey, signature: this.sign(params) });
    return `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.cloudName)}/${resourceType}/download?${query}`;
  }

  private parseOwnedDocumentUrl(sourceUrl: string): URL {
    let parsed: URL;
    try { parsed = new URL(sourceUrl); }
    catch { throw new BadRequestException('Invalid document URL.'); }
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com' ||
        (parsed.port !== '' && parsed.port !== '443') || parsed.username || parsed.password ||
        !parsed.pathname.startsWith(`/${this.cloudName}/`) ||
        !/\/(?:raw|image)\/(?:upload|private|authenticated)\//.test(parsed.pathname)) {
      throw new BadRequestException('Only documents from the configured Cloudinary account can be opened.');
    }
    return parsed;
  }

  private async readDocument(
    url: string,
    failures: number[],
  ): Promise<{ bytes: Buffer; contentType: string } | null> {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: 'error' }).catch(() => null);
    if (!response) return null;
    if (!response.ok) { failures.push(response.status); return null; }
    const length = Number(response.headers.get('content-length') || 0);
    if (length > 10 * 1024 * 1024) throw new BadRequestException('Document exceeds the 10 MB viewing limit.');
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 10 * 1024 * 1024) throw new BadRequestException('Document exceeds the 10 MB viewing limit.');
    const contentType = bytes.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf'
      : bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png'
      : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ? 'image/webp'
      : null;
    return contentType ? { bytes, contentType } : null;
  }

  private resourceTypeForFile(
    file: Express.Multer.File,
    requested: CloudinaryResourceType,
  ): CloudinaryResourceType {
    if (requested !== 'auto') return requested;
    const name = file.originalname?.toLowerCase() ?? '';
    if (file.mimetype === 'application/pdf' || name.endsWith('.pdf')) {
      return 'raw';
    }
    return requested;
  }

  private sign(params: Record<string, string>): string {
    const payload = Object.keys(params)
      .sort()
      .map((key) => `${key}=${params[key]}`)
      .join('&');
    return createHash('sha1').update(`${payload}${this.apiSecret}`).digest('hex');
  }
}
