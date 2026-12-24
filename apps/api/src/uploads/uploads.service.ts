import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { APP_IDS } from '@org/constants';
import { customerProfiles, deliveryJobs, eq, getDb, user } from '@org/database';
import { assertPartnerOwnership } from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { randomUUID } from 'node:crypto';
import { StorageService } from './storage.service.js';

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'heif']);
const AVIF_BRANDS = new Set(['avif', 'avis']);

export const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
const UPLOAD_WINDOW_MS = 60_000;
const MAX_UPLOADS_PER_WINDOW = 10;

export interface UploadedAvatarImage {
  mimetype: string;
  buffer: Buffer;
}

interface DetectedImageFormat {
  ext: 'png' | 'jpg' | 'webp' | 'heic' | 'avif' | 'gif' | 'bmp' | 'tiff' | 'jxl' | 'jp2' | 'ico';
  contentType: string;
}

const MIME_TO_FALLBACK_FORMAT: Record<string, DetectedImageFormat> = {
  'image/jpeg': { ext: 'jpg', contentType: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', contentType: 'image/jpeg' },
  'image/pjpeg': { ext: 'jpg', contentType: 'image/jpeg' },
  'image/png': { ext: 'png', contentType: 'image/png' },
  'image/webp': { ext: 'webp', contentType: 'image/webp' },
  'image/heic': { ext: 'heic', contentType: 'image/heic' },
  'image/heif': { ext: 'heic', contentType: 'image/heif' },
  'image/avif': { ext: 'avif', contentType: 'image/avif' },
  'image/gif': { ext: 'gif', contentType: 'image/gif' },
  'image/bmp': { ext: 'bmp', contentType: 'image/bmp' },
  'image/x-ms-bmp': { ext: 'bmp', contentType: 'image/bmp' },
  'image/tiff': { ext: 'tiff', contentType: 'image/tiff' },
  'image/jxl': { ext: 'jxl', contentType: 'image/jxl' },
  'image/jp2': { ext: 'jp2', contentType: 'image/jp2' },
  'image/x-icon': { ext: 'ico', contentType: 'image/x-icon' },
  'image/vnd.microsoft.icon': { ext: 'ico', contentType: 'image/x-icon' },
};

function detectImageFormat(buffer: Buffer): DetectedImageFormat | null {
  if (buffer.length < 4) return null;

  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { ext: 'png', contentType: 'image/png' };
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }

  if (buffer.length >= 6) {
    const gifHeader = buffer.subarray(0, 6).toString('ascii');
    if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
      return { ext: 'gif', contentType: 'image/gif' };
    }
  }

  if (buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { ext: 'bmp', contentType: 'image/bmp' };
  }

  if (
    (buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
    (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a)
  ) {
    return { ext: 'tiff', contentType: 'image/tiff' };
  }

  // JPEG XL (naked codestream or ISOBMFF container)
  if (
    (buffer[0] === 0xff && buffer[1] === 0x0a) ||
    (buffer.length >= 12 &&
      buffer[0] === 0x00 &&
      buffer[1] === 0x00 &&
      buffer[2] === 0x00 &&
      buffer[3] === 0x0c &&
      buffer.subarray(4, 8).toString('ascii') === 'JXL ')
  ) {
    return { ext: 'jxl', contentType: 'image/jxl' };
  }

  // JPEG 2000
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x00 &&
    buffer[1] === 0x00 &&
    buffer[2] === 0x00 &&
    buffer[3] === 0x0c &&
    buffer.subarray(4, 8).toString('ascii') === 'jP  '
  ) {
    return { ext: 'jp2', contentType: 'image/jp2' };
  }

  // ICO
  if (buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) {
    return { ext: 'ico', contentType: 'image/x-icon' };
  }

  // ISO BMFF (iOS / Android HEIC, HEIF, AVIF, Motion Photos — check major + compatible brands)
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brands: string[] = [buffer.subarray(8, 12).toString('ascii').toLowerCase()];
    const scanEnd = Math.min(buffer.length, 64);
    for (let offset = 16; offset + 4 <= scanEnd; offset += 4) {
      brands.push(buffer.subarray(offset, offset + 4).toString('ascii').toLowerCase());
    }
    if (brands.some((b) => AVIF_BRANDS.has(b))) {
      return { ext: 'avif', contentType: 'image/avif' };
    }
    if (brands.some((b) => HEIF_BRANDS.has(b))) {
      return { ext: 'heic', contentType: 'image/heic' };
    }
  }

  return null;
}

function looksLikeNonImagePayload(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(buffer.length, 64));
  const ascii = sample.toString('utf8').trimStart();
  // Reject HTML/XML/SVG, PDF, scripts, JSON, plain ASCII text, or Windows/Linux executables
  if (
    ascii.startsWith('<') ||
    ascii.startsWith('%PDF') ||
    ascii.startsWith('#!') ||
    ascii.startsWith('{') ||
    ascii.startsWith('[') ||
    (buffer[0] === 0x4d && buffer[1] === 0x5a) || // MZ (PE/EXE)
    (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) // ELF
  ) {
    return true;
  }
  // Pure printable ASCII text is not a binary photo
  return sample.every((b) => (b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d);
}

@Injectable()
export class UploadsService implements OnModuleDestroy {
  private readonly logger = new Logger(UploadsService.name);
  private readonly uploadRateBuckets = new Map<string, number[]>();
  private static readonly MAX_BUCKETS = 2000;

  constructor(private readonly storageService: StorageService) {}

  onModuleDestroy(): void {
    this.uploadRateBuckets.clear();
  }

  async uploadAvatar(
    identity: AuthenticatedIdentity,
    file: UploadedAvatarImage | undefined,
    originUrl: string | undefined,
  ) {
    const uploaded = await this.uploadImageObject(identity, file, originUrl, {
      folder: 'avatars',
      mediaPrefix: '/api/media/avatars',
    });

    const relativeUrl = `/api/media/${uploaded.key}`;
    const db = getDb();
    await db
      .update(user)
      .set({ image: relativeUrl })
      .where(eq(user.id, identity.userId));

    if (identity.customerProfile) {
      await db
        .update(customerProfiles)
        .set({ avatarUrl: relativeUrl })
        .where(eq(customerProfiles.userId, identity.userId));
    }

    return { ...uploaded, url: relativeUrl };
  }

  async uploadDeliveryProof(
    identity: AuthenticatedIdentity,
    file: UploadedAvatarImage | undefined,
    originUrl: string | undefined,
    deliveryId?: string,
  ) {
    if (!deliveryId || !deliveryId.trim()) {
      throw new BadRequestException('deliveryId is required');
    }
    if (!identity.mobilityPartner) {
      throw new BadRequestException('Partner profile required');
    }
    const db = getDb();
    const [job] = await db
      .select({ id: deliveryJobs.id, partnerId: deliveryJobs.partnerId })
      .from(deliveryJobs)
      .where(eq(deliveryJobs.id, deliveryId.trim()))
      .limit(1);
    if (!job || !job.partnerId) {
      throw new NotFoundException('Delivery job not found');
    }
    assertPartnerOwnership(identity, job.partnerId);

    const uploaded = await this.uploadImageObject(identity, file, originUrl, {
      folder: 'delivery-proofs',
      mediaPrefix: '/api/media/delivery-proofs',
      isPrivate: true,
    });
    return {
      ...uploaded,
      deliveryId: job.id,
    };
  }

  async uploadPartnerDocument(
    identity: AuthenticatedIdentity,
    file: UploadedAvatarImage | undefined,
    originUrl: string | undefined,
  ) {
    const isPartnerOrMerchantContext =
      identity.sessionAppId === APP_IDS.DRIVER ||
      identity.sessionAppId === APP_IDS.MERCHANT ||
      identity.sessionAppId === APP_IDS.ADMIN ||
      Boolean(identity.mobilityPartner) ||
      identity.merchantMemberships.length > 0 ||
      identity.platformStaff?.status === 'active';
    if (!isPartnerOrMerchantContext) {
      throw new ForbiddenException(
        'Partner, merchant, or admin access is required to upload verification documents',
      );
    }
    return this.uploadImageObject(identity, file, originUrl, {
      folder: 'partner-documents',
      mediaPrefix: '/api/media/partner-documents',
      isPrivate: true,
    });
  }

  async uploadCatalogImage(
    identity: AuthenticatedIdentity,
    file: UploadedAvatarImage | undefined,
    originUrl: string | undefined,
  ) {
    const isMerchantOrAdminContext =
      identity.sessionAppId === APP_IDS.MERCHANT ||
      identity.sessionAppId === APP_IDS.ADMIN ||
      identity.merchantMemberships.length > 0 ||
      identity.platformStaff?.status === 'active';
    if (!isMerchantOrAdminContext) {
      throw new ForbiddenException(
        'Merchant or admin access is required to upload catalog images',
      );
    }
    return this.uploadImageObject(identity, file, originUrl, {
      folder: 'catalog-images',
      mediaPrefix: '/api/media/catalog-images',
    });
  }

  private async uploadImageObject(
    identity: AuthenticatedIdentity,
    file: UploadedAvatarImage | undefined,
    originUrl: string | undefined,
    options: {
      folder: 'avatars' | 'delivery-proofs' | 'partner-documents' | 'catalog-images';
      mediaPrefix: string;
      isPrivate?: boolean;
    },
  ) {
    if (identity.banned) {
      throw new ForbiddenException('Suspended accounts cannot upload files');
    }

    this.enforceUploadRateLimit(identity.userId);

    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Please select an image file to upload');
    }

    const normalizedMime = (file.mimetype || '').split(';')[0].toLowerCase().trim();
    const isSafeImageMime =
      !normalizedMime ||
      normalizedMime === 'application/octet-stream' ||
      (normalizedMime.startsWith('image/') && normalizedMime !== 'image/svg+xml');
    let detected = detectImageFormat(file.buffer);
    if (!detected && normalizedMime.startsWith('image/') && normalizedMime !== 'image/svg+xml') {
      if (!looksLikeNonImagePayload(file.buffer)) {
        detected = MIME_TO_FALLBACK_FORMAT[normalizedMime] ?? {
          ext: 'jpg',
          contentType: normalizedMime,
        };
      }
    }
    if (!isSafeImageMime || !detected) {
      this.logger.warn(
        `Rejected image upload: mimetype=${file.mimetype} size=${file.buffer.length} headerHex=${file.buffer.subarray(0, 16).toString('hex')}`,
      );
      throw new BadRequestException(
        'Invalid image file. Please upload a valid photo.',
      );
    }

    if (!originUrl) {
      throw new BadRequestException('Unable to determine public upload origin URL');
    }

    const filename = `${randomUUID()}.${detected.ext}`;
    const key = `${options.folder}/${identity.userId}/${filename}`;
    return this.storageService.uploadObject({
      key,
      body: file.buffer,
      contentType: detected.contentType,
      viewPath: `${options.mediaPrefix}/${encodeURIComponent(identity.userId)}/${encodeURIComponent(filename)}`,
      originUrl,
      isPrivate: options.isPrivate,
    });
  }

  private enforceUploadRateLimit(userId: string): void {
    const now = Date.now();
    if (this.uploadRateBuckets.size > 500) {
      for (const [key, timestamps] of this.uploadRateBuckets.entries()) {
        const active = timestamps.filter((ts) => now - ts < UPLOAD_WINDOW_MS);
        if (active.length === 0) {
          this.uploadRateBuckets.delete(key);
        } else {
          this.uploadRateBuckets.set(key, active);
        }
      }
      while (this.uploadRateBuckets.size >= UploadsService.MAX_BUCKETS) {
        const oldestKey = this.uploadRateBuckets.keys().next().value;
        if (oldestKey === undefined) break;
        this.uploadRateBuckets.delete(oldestKey);
      }
    }
    const recent = (this.uploadRateBuckets.get(userId) ?? []).filter(
      (ts) => now - ts < UPLOAD_WINDOW_MS,
    );
    if (recent.length >= MAX_UPLOADS_PER_WINDOW) {
      throw new HttpException(
        'Too many uploads. Please wait a minute before trying again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.uploadRateBuckets.set(userId, recent);
  }
}
