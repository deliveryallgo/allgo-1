import { Controller, Post, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiCookieAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedIdentity } from '@org/types';
import type { Request as ExpressRequest } from 'express';
import { AuthGuard, CurrentIdentity } from '../common/auth.guard';
import { MAX_AVATAR_BYTES, UploadsService, type UploadedAvatarImage } from './uploads.service';

@ApiTags('Uploads')
@Controller('uploads')
@UseGuards(AuthGuard)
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
    const configuredOrigin = process.env['BETTER_AUTH_URL']?.replace(/\/$/, '');
    const host = req.get('host');
    const originUrl = host ? `${req.protocol}://${host}` : configuredOrigin;
    return this.uploadsService.uploadAvatar(identity, file, originUrl);
  }
}
