import { Body, Controller, Get, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  sellerApplicationSchema,
  sellerProfileUpdateSchema,
  type SellerApplicationInput,
} from '@perkx/contracts';
import { CurrentAuth } from '../../common/auth/current-user.decorator';
import type { RequestAuth } from '../../common/auth/auth.types';
import { ZodValidationPipe } from '../../common/http/zod-validation.pipe';
import { SellersService } from './sellers.service';

@ApiTags('Sellers')
@Controller('sellers')
export class SellersController {
  constructor(private readonly sellers: SellersService) {}

  @Post('apply')
  async apply(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodValidationPipe(sellerApplicationSchema)) body: SellerApplicationInput,
  ) {
    return { data: await this.sellers.apply(auth.user.id, body) };
  }

  @Get('me')
  async me(@CurrentAuth() auth: RequestAuth) {
    return { data: await this.sellers.me(auth.user.id) };
  }

  @Patch('me')
  async update(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodValidationPipe(sellerProfileUpdateSchema)) body: { displayName?: string; bio?: string },
  ) {
    return { data: await this.sellers.update(auth.user.id, body) };
  }

  @Get('dashboard')
  async dashboard(@CurrentAuth() auth: RequestAuth) {
    return { data: await this.sellers.dashboard(auth.user.id) };
  }
}
