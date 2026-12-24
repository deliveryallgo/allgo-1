import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthenticatedIdentity } from '@org/types';
import {
  and,
  deliveryJobs,
  deliveryProofs,
  eq,
  getDb,
  like,
  or,
  orderBundles,
  orders,
} from '@org/database';
import { hasPlatformPermission } from '@org/permissions';
import type { PlatformRole } from '@org/constants';
import type { Response as ExpressResponse } from 'express';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { StorageService } from './storage.service.js';

const SAFE_USER_ID = /^[a-zA-Z0-9_-]{4,64}$/;
const SAFE_FILENAME =
  /^[a-f0-9-]{8,64}\.(png|jpg|jpeg|webp|heic|heif|avif|gif|bmp|tiff|jxl|jp2|ico)$/;

@ApiTags('Media')
@Controller('media')
export class MediaController {
  constructor(private readonly storageService: StorageService) {}

  @Get('avatars/:userId/:filename')
  async getAvatar(
    @Param('userId') userId: string,
    @Param('filename') filename: string,
    @Res() res: ExpressResponse,
  ) {
    return this.serveMediaObject('avatars', userId, filename, res);
  }

  @Get('delivery-proofs/:userId/:filename')
  @UseGuards(AuthGuard)
  async getDeliveryProof(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('userId') userId: string,
    @Param('filename') filename: string,
    @Res() res: ExpressResponse,
  ) {
    if (!identity?.userId) {
      throw new ForbiddenException('Authentication required');
    }
    if (identity.banned) {
      throw new ForbiddenException('Account is suspended');
    }

    const blockedStatuses = new Set(['suspended', 'revoked', 'deleted', 'deactivated']);
    const isUploader = identity.userId === userId;

    const staffStatus = identity.platformStaff?.status;
    const isActiveStaffWithPermission =
      Boolean(identity.platformStaff) &&
      staffStatus === 'active' &&
      !blockedStatuses.has(staffStatus) &&
      hasPlatformPermission(
        (identity.platformStaff?.role ?? identity.role) as PlatformRole,
        'orders:read',
      );

    let isCustomerOwner = false;
    const customerId = identity.customerProfile?.id;
    const isActiveCustomer =
      Boolean(customerId) &&
      (!identity.customerProfile?.status || !blockedStatuses.has(identity.customerProfile.status));

    if (
      !isUploader &&
      !isActiveStaffWithPermission &&
      customerId &&
      isActiveCustomer &&
      SAFE_USER_ID.test(userId) &&
      SAFE_FILENAME.test(filename)
    ) {
      const proofSuffix = `/delivery-proofs/${userId}/${filename}`;
      const db = getDb();
      const matchingProofs = await db
        .select({ photoUrl: deliveryProofs.photoUrl })
        .from(deliveryProofs)
        .innerJoin(deliveryJobs, eq(deliveryProofs.deliveryJobId, deliveryJobs.id))
        .leftJoin(orders, eq(deliveryJobs.orderId, orders.id))
        .leftJoin(orderBundles, eq(deliveryJobs.bundleId, orderBundles.id))
        .where(
          and(
            or(
              eq(deliveryJobs.customerId, customerId),
              eq(orders.customerId, customerId),
              eq(orderBundles.customerId, customerId),
            ),
            like(deliveryProofs.photoUrl, `%${proofSuffix}`),
          ),
        )
        .limit(5);

      isCustomerOwner = matchingProofs.some((row) => row.photoUrl?.endsWith(proofSuffix));
    }

    if (!isUploader && !isActiveStaffWithPermission && !isCustomerOwner) {
      throw new ForbiddenException('You do not have access to this delivery proof');
    }

    return this.serveMediaObject('delivery-proofs', userId, filename, res, 'private, max-age=3600');
  }

  @Get('partner-documents/:userId/:filename')
  @UseGuards(AuthGuard)
  async getPartnerDocument(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('userId') userId: string,
    @Param('filename') filename: string,
    @Res() res: ExpressResponse,
  ) {
    if (!identity?.userId) {
      throw new ForbiddenException('Authentication required');
    }
    if (identity.banned) {
      throw new ForbiddenException('Account is suspended');
    }

    const blockedStatuses = new Set(['suspended', 'revoked', 'deleted', 'deactivated']);
    const isActiveAdminWithPermission =
      identity.platformStaff?.status === 'active' &&
      hasPlatformPermission(identity.platformStaff.role as PlatformRole, 'partners:verify');

    const isOwner = identity.userId === userId;
    const isOwnerSuspended =
      (identity.mobilityPartner?.status !== undefined &&
        blockedStatuses.has(identity.mobilityPartner.status)) ||
      identity.appAccess.some(
        (access) => access.appId === 'driver' && blockedStatuses.has(access.status),
      );

    if (!isActiveAdminWithPermission && (!isOwner || isOwnerSuspended)) {
      throw new ForbiddenException('You do not have access to this partner document');
    }

    return this.serveMediaObject('partner-documents', userId, filename, res, 'private, no-store');
  }

  @Get('catalog-images/:userId/:filename')
  async getCatalogImage(
    @Param('userId') userId: string,
    @Param('filename') filename: string,
    @Res() res: ExpressResponse,
  ) {
    return this.serveMediaObject('catalog-images', userId, filename, res);
  }

  private async serveMediaObject(
    folder: 'avatars' | 'delivery-proofs' | 'partner-documents' | 'catalog-images',
    userId: string,
    filename: string,
    res: ExpressResponse,
    cacheControl = 'public, max-age=86400, immutable',
  ) {
    if (!SAFE_USER_ID.test(userId) || !SAFE_FILENAME.test(filename)) {
      throw new BadRequestException('Invalid media path');
    }

    const key = `${folder}/${userId}/${filename}`;
    const hasStream = typeof this.storageService.readObjectStream === 'function';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', cacheControl);

    if (hasStream) {
      const { stream, contentType, contentLength } =
        await this.storageService.readObjectStream(key);
      res.setHeader('Content-Type', contentType);
      if (contentLength !== undefined) {
        res.setHeader('Content-Length', String(contentLength));
      }
      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(404).end();
        } else {
          res.destroy();
        }
      });
      res.on?.('close', () => {
        if (!stream.destroyed) {
          stream.destroy();
        }
      });
      stream.pipe(res);
      return;
    }

    const { buffer, contentType } = await this.storageService.readObject(key);
    res.setHeader('Content-Type', contentType);
    res.send(buffer);
  }
}
