import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  couponListQuerySchema,
  createCouponSchema,
  proofKindSchema,
  submitCouponSchema,
  updateCouponSchema,
  type CreateCouponInput,
  type UpdateCouponInput,
} from '@perkx/contracts';
import { CurrentAuth } from '../../common/auth/current-user.decorator';
import type { RequestAuth } from '../../common/auth/auth.types';
import { DomainError } from '../../common/errors/domain-error';
import { ZodValidationPipe } from '../../common/http/zod-validation.pipe';
import { CouponsService } from './coupons.service';

const proofBodySchema = z.object({ kind: proofKindSchema });

/** Minimal upload shape produced by the multipart interceptor. */
interface UploadedProofFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
}

@ApiTags('Seller listings')
@Controller('coupons')
export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Post()
  @ApiOperation({ summary: 'Create a draft listing' })
  async create(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodValidationPipe(createCouponSchema)) body: CreateCouponInput,
  ) {
    return { data: await this.coupons.create(auth.user.id, body) };
  }

  @Get('mine')
  @ApiOperation({ summary: 'List the signed-in seller listings' })
  async mine(
    @CurrentAuth() auth: RequestAuth,
    @Query(new ZodValidationPipe(couponListQuerySchema))
    query: { status?: string; cursor?: string; limit: number },
  ) {
    return this.coupons.listMine(auth.user.id, query);
  }

  @Get(':id/manage')
  async manage(@CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return { data: await this.coupons.manage(auth.user.id, id) };
  }

  @Patch(':id')
  async update(
    @CurrentAuth() auth: RequestAuth,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCouponSchema)) body: UpdateCouponInput,
  ) {
    return { data: await this.coupons.update(auth.user.id, id, body) };
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  async submit(
    @CurrentAuth() auth: RequestAuth,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitCouponSchema)) _body: { attestation: true },
  ) {
    return { data: await this.coupons.submit(auth.user.id, id) };
  }

  @Post(':id/withdraw')
  @HttpCode(HttpStatus.OK)
  async withdraw(@CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return { data: await this.coupons.withdraw(auth.user.id, id) };
  }

  @Post(':id/proofs')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 6 * 1024 * 1024, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  async uploadProof(
    @CurrentAuth() auth: RequestAuth,
    @Param('id') id: string,
    @UploadedFile() file: UploadedProofFile | undefined,
    @Body(new ZodValidationPipe(proofBodySchema)) body: { kind: 'SCREENSHOT' | 'PDF' | 'EMAIL' | 'OTHER' },
  ) {
    if (!file) throw new DomainError('UPLOAD_REJECTED', 'A proof file is required', 422);
    return {
      data: await this.coupons.addProof(auth.user.id, id, body.kind, {
        buffer: file.buffer,
        originalname: file.originalname,
        mimetype: file.mimetype,
      }),
    };
  }

  @Delete(':id/proofs/:proofId')
  async deleteProof(
    @CurrentAuth() auth: RequestAuth,
    @Param('id') id: string,
    @Param('proofId') proofId: string,
  ) {
    return { data: await this.coupons.deleteProof(auth.user.id, id, proofId) };
  }

  @Get(':id/proofs/:proofId/file')
  async proofFile(
    @CurrentAuth() auth: RequestAuth,
    @Param('id') id: string,
    @Param('proofId') proofId: string,
    @Res() response: Response,
  ) {
    const file = await this.coupons.readProof(auth.user.id, auth.user.roles, id, proofId);
    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(file.fileName)}"`);
    response.setHeader('Cache-Control', 'private, no-store, max-age=0');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(file.buffer);
  }
}
