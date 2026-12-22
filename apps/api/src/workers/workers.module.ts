import { Module } from '@nestjs/common';
import { BackgroundWorkersService } from './background-workers.service.js';

@Module({
  providers: [BackgroundWorkersService],
  exports: [BackgroundWorkersService],
})
export class WorkersModule {}
