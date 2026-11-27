import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/auth/auth.decorators';
import { PrismaService } from '../../common/prisma/prisma.module';
import { AppConfig } from '../../config/app-config.service';

@ApiTags('Operations')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  @Public()
  @Get()
  async health() {
    const database = await this.prisma.healthCheck();
    return {
      data: {
        status: database ? 'ok' : 'degraded',
        database: database ? 'up' : 'down',
        queue: this.config.redisUrl ? 'configured' : 'not_configured',
        environment: this.config.nodeEnv,
        timestamp: new Date().toISOString(),
      },
    };
  }
}
