import { Module } from '@nestjs/common';
import { FinancialPoliciesController } from './financial-policies.controller';
import { FinancialPoliciesService } from './financial-policies.service';

@Module({
  controllers: [FinancialPoliciesController],
  providers: [FinancialPoliciesService],
  exports: [FinancialPoliciesService],
})
export class FinancialPoliciesModule {}
