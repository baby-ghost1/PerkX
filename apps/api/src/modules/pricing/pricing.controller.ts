import { Body, Controller, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { priceSuggestionQuerySchema, type PriceSuggestionQuery } from '@perkx/contracts';
import { CurrentAuth } from '../../common/auth/current-user.decorator';
import type { RequestAuth } from '../../common/auth/auth.types';
import { ZodValidationPipe } from '../../common/http/zod-validation.pipe';
import { PricingService } from './pricing.service';

@ApiTags('Pricing')
@Controller('pricing')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Post('suggest')
  @ApiOperation({ summary: 'Get an explainable suggested listing price' })
  async suggest(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodValidationPipe(priceSuggestionQuerySchema)) body: PriceSuggestionQuery,
  ) {
    return { data: await this.pricing.suggest(body, auth.user.id) };
  }
}
