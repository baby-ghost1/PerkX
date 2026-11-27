import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  createDisputeSchema,
  createOrderSchema,
  createReviewSchema,
  orderListQuerySchema,
  checkoutQuoteSchema,
  type CreateDisputeInput,
  type CreateOrderInput,
  type CreateReviewInput,
} from '@perkx/contracts';
import { CurrentAuth } from '../../common/auth/current-user.decorator';
import type { RequestAuth } from '../../common/auth/auth.types';
import { ZodValidationPipe } from '../../common/http/zod-validation.pipe';
import { OrdersService } from './orders.service';

@ApiTags('Orders')
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post('quote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Explainable fee quote for a listing' })
  async quote(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodValidationPipe(checkoutQuoteSchema)) body: { couponId: string },
  ) {
    return { data: await this.orders.quote(auth.user.id, body) };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Reserve a listing and start a sandbox payment' })
  async create(
    @CurrentAuth() auth: RequestAuth,
    @Body(new ZodValidationPipe(createOrderSchema)) body: CreateOrderInput,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ) {
    const key = idempotencyKey && idempotencyKey.length <= 120 ? idempotencyKey : null;
    return { data: await this.orders.create(auth.user.id, body, key) };
  }

  @Get()
  async purchases(
    @CurrentAuth() auth: RequestAuth,
    @Query(new ZodValidationPipe(orderListQuerySchema))
    query: { status?: string; cursor?: string; limit: number },
  ) {
    return this.orders.listPurchases(auth.user.id, query);
  }

  @Get('sales')
  async sales(
    @CurrentAuth() auth: RequestAuth,
    @Query(new ZodValidationPipe(orderListQuerySchema))
    query: { status?: string; cursor?: string; limit: number },
  ) {
    return this.orders.listSales(auth.user.id, query);
  }

  @Get(':id')
  async detail(@CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return { data: await this.orders.detail(auth.user.id, auth.user.roles, id) };
  }

  @Get(':id/code')
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({ summary: 'Reveal the coupon code for a paid order (buyer only)' })
  async revealCode(@CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return { data: await this.orders.revealCode(auth.user.id, auth.user.roles, id) };
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  async complete(@CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return { data: await this.orders.complete(auth.user.id, id) };
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.CREATED)
  async review(
    @CurrentAuth() auth: RequestAuth,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createReviewSchema)) body: CreateReviewInput,
  ) {
    return await this.orders.review(auth.user.id, id, body);
  }

  @Post(':id/dispute')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Raise a buyer-protection dispute' })
  async dispute(
    @CurrentAuth() auth: RequestAuth,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(createDisputeSchema)) body: CreateDisputeInput,
  ) {
    return { data: await this.orders.openDispute(auth.user.id, id, body) };
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancel(@CurrentAuth() auth: RequestAuth, @Param('id') id: string) {
    return await this.orders.cancel(auth.user.id, id);
  }
}
