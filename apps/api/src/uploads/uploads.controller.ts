import {
  Body,
  Controller,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedIdentity } from '@org/types';
import type { Request as ExpressRequest } from 'express';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard.js';
import { Throttle } from '../common/rate-limit.guard.js';
import { MAX_AVATAR_BYTES, UploadsService, type UploadedAvatarImage } from './uploads.service.js';

@ApiTags('Uploads')
@Controller('uploads')
@UseGuards(AuthGuard)
@Throttle({ limit: 30, ttlMs: 60_000 })
@ApiBearerAuth()
@ApiCookieAuth('allgo.session_token')
export class UploadsController {
  constructor(private readonly uploadsService: UploadsService) {}

  @Post('avatar')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_AVATAR_BYTES } }))
  async uploadAvatar(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Req() req: ExpressRequest,
    @UploadedFile() file?: UploadedAvatarImage,
  ) {
    const originUrl = this.resolveOriginUrl(req);
    return this.uploadsService.uploadAvatar(identity, file, originUrl);
  }

  @Post('delivery-proof')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'deliveryId'],
      properties: {
        file: { type: 'string', format: 'binary' },
        deliveryId: { type: 'string' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_AVATAR_BYTES } }))
  async uploadDeliveryProof(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Req() req: ExpressRequest,
    @UploadedFile() file?: UploadedAvatarImage,
    @Body('deliveryId') deliveryId?: string,
  ) {
    const originUrl = this.resolveOriginUrl(req);
    return this.uploadsService.uploadDeliveryProof(identity, file, originUrl, deliveryId);
  }

  @Post('partner-document')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_AVATAR_BYTES } }))
  async uploadPartnerDocument(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Req() req: ExpressRequest,
    @UploadedFile() file?: UploadedAvatarImage,
  ) {
    const originUrl = this.resolveOriginUrl(req);
    return this.uploadsService.uploadPartnerDocument(identity, file, originUrl);
  }

  @Post('catalog-image')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_AVATAR_BYTES } }))
  async uploadCatalogImage(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Req() req: ExpressRequest,
    @UploadedFile() file?: UploadedAvatarImage,
  ) {
    const originUrl = this.resolveOriginUrl(req);
    return this.uploadsService.uploadCatalogImage(identity, file, originUrl);
  }

  private resolveOriginUrl(req: ExpressRequest): string | undefined {
    const configuredOrigin = (
      process.env['PUBLIC_API_URL']?.trim() ||
      process.env['API_URL']?.trim() ||
      process.env['BETTER_AUTH_URL']?.trim()
    )?.replace(/\/+$/, '');
    if (configuredOrigin) {
      try {
        const parsedOrigin = new URL(configuredOrigin).origin;
        if (parsedOrigin && parsedOrigin !== 'null') {
          return parsedOrigin;
        }
      } catch {
        // Fall through to suffix strip when configured origin is not a full URL.
      }
      return configuredOrigin.replace(/\/api\/auth$/, '');
    }
    const host = req.get('host');
    return host ? `${req.protocol}://${host}` : undefined;
  }
}
