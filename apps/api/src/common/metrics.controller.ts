import { Controller, ForbiddenException, Get, Headers } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { getDbPool } from '@org/database';
import { SkipThrottle } from './rate-limit.guard.js';
import { getHttpMetricsSnapshot } from './request-context.middleware.js';

@ApiTags('Observability')
@Controller('metrics')
@SkipThrottle()
export class MetricsController {
  @Get()
  getMetrics(@Headers('authorization') authHeader: string | undefined) {
    const token = process.env['METRICS_TOKEN']?.trim();
    if (token) {
      if (authHeader !== `Bearer ${token}`) {
        throw new ForbiddenException('Invalid metrics token');
      }
    } else if (process.env['NODE_ENV'] === 'production') {
      throw new ForbiddenException('METRICS_TOKEN must be configured to access /api/metrics in production');
    }

    const pool = getDbPool();
    const mem = process.memoryUsage();
    return {
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      http: getHttpMetricsSnapshot(),
      dbPool: {
        totalCount: pool.totalCount,
        idleCount: pool.idleCount,
        waitingCount: pool.waitingCount,
      },
      memory: {
        rssMb: Math.round((mem.rss / 1024 / 1024) * 100) / 100,
        heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 100) / 100,
        heapTotalMb: Math.round((mem.heapTotal / 1024 / 1024) * 100) / 100,
      },
    };
  }
}
