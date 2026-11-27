import { Module } from '@nestjs/common';
import { FeeService } from './fee.service';
import { PricingController } from './pricing.controller';
import { PricingService } from './pricing.service';

@Module({
  controllers: [PricingController],
  providers: [FeeService, PricingService],
  exports: [FeeService, PricingService],
})
export class PricingModule {}
