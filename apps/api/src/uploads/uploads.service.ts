import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { customerProfiles, deliveryJobs, eq, getDb, user } from '@org/database';
import { assertPartnerOwnership } from '@org/permissions';
import type { AuthenticatedIdentity } from '@org/types';
import { randomUUID } from 'node:crypto';
import { StorageService } from './storage.service.js';

const ALLOWED_IMAGE_MIME_TYPES = new Map<string, string>([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
]);

export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const UPLOAD_WINDOW_MS = 60_000;
const MAX_UPLOADS_PER_WINDOW = 10;

export interface UploadedAvatarImage {
  mimetype: string;
  buffer: Buffer;
}

function detectImageExtension(buffer: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (buffer.length < 12) return null;

  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'png';
  }

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpg';
  }

  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }

  return null;
}

@Injectable()
export class UploadsService implements OnModuleDestroy {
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

    const declaredExt = ALLOWED_IMAGE_MIME_TYPES.get(file.mimetype);
    const detectedExt = detectImageExtension(file.buffer);
    if (!declaredExt || !detectedExt || declaredExt !== detectedExt) {
      throw new BadRequestException('Invalid image file. Only PNG, JPG, and WebP are supported');
    }

    if (!originUrl) {
      throw new BadRequestException('Unable to determine public upload origin URL');
    }

    const filename = `${randomUUID()}.${detectedExt}`;
    const key = `${options.folder}/${identity.userId}/${filename}`;
    return this.storageService.uploadObject({
      key,
      body: file.buffer,
      contentType: file.mimetype,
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
