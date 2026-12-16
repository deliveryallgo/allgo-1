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
import type { Response as ExpressResponse } from 'express';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard';
import { StorageService } from './storage.service';

const SAFE_USER_ID = /^[a-zA-Z0-9_-]{4,64}$/;
const SAFE_FILENAME = /^[a-f0-9-]{8,64}\.(png|jpg|webp)$/;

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
    const isAdmin = identity.role === 'admin';
    const isUploader = identity.userId === userId;
    if (!isAdmin && !isUploader) {
      throw new ForbiddenException('You do not have access to this delivery proof');
    }
    return this.serveMediaObject('delivery-proofs', userId, filename, res, 'private, max-age=3600');
  }

  @Get('partner-documents/:userId/:filename')
  async getPartnerDocument(
    @Param('userId') userId: string,
    @Param('filename') filename: string,
    @Res() res: ExpressResponse,
  ) {
    return this.serveMediaObject('partner-documents', userId, filename, res);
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
    const { buffer, contentType } = await this.storageService.readObject(key);

    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', cacheControl);
    res.send(buffer);
  }
}
