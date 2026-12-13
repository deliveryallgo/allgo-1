import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { getDb, sql } from '@org/database';

@Injectable()
export class AppService {
  getData(): { message: string } {
    return { message: 'Hello API' };
  }

  async getHealth() {
    try {
      await getDb().execute(sql`select 1`);
      return {
        status: 'ok',
        database: 'connected',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
      };
    } catch {
      throw new ServiceUnavailableException('Database connectivity check failed');
    }
  }
}
