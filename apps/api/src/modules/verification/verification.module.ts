import { Module } from '@nestjs/common';
import { AutomatedVerificationService } from './automated-verification.service';
import { PolicyService } from './policy.service';

@Module({
  providers: [PolicyService, AutomatedVerificationService],
  exports: [PolicyService, AutomatedVerificationService],
})
export class VerificationModule {}
