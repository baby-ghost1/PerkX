import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { marketplaceQuerySchema, type MarketplaceQuery } from '@perkx/contracts';
import { OptionalAuth, Public } from '../../common/auth/auth.decorators';
import { CurrentAuth } from '../../common/auth/current-user.decorator';
import type { RequestAuth } from '../../common/auth/auth.types';
import { ZodValidationPipe } from '../../common/http/zod-validation.pipe';
import { MarketplaceService } from './marketplace.service';

@ApiTags('Marketplace')
@Controller('marketplace')
export class MarketplaceController {
  constructor(private readonly marketplace: MarketplaceService) {}

  @Public()
  @Get('coupons')
  @ApiOperation({ summary: 'Search published, transferable listings' })
  async search(@Query(new ZodValidationPipe(marketplaceQuerySchema)) query: MarketplaceQuery) {
    return this.marketplace.search(query);
  }

  @Public()
  @OptionalAuth()
  @Get('coupons/:identifier')
  @ApiOperation({ summary: 'View a published listing (never exposes the coupon code)' })
  async detail(
    @Param('identifier') identifier: string,
    @CurrentAuth() auth: RequestAuth | undefined,
  ) {
    return { data: await this.marketplace.detail(identifier, auth?.user.id ?? null) };
  }
}
