import { Module } from '@nestjs/common';
import { PricingModule } from '../pricing/pricing.module';
import { VerificationModule } from '../verification/verification.module';
import { CouponsController } from './coupons.controller';
import { CouponsService } from './coupons.service';

@Module({
  imports: [PricingModule, VerificationModule],
  controllers: [CouponsController],
  providers: [CouponsService],
  exports: [CouponsService],
})
export class CouponsModule {}
