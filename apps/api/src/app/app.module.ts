import { Module, type OnApplicationShutdown } from '@nestjs/common';
import { closeDb } from '@org/database';
import { APP_GUARD } from '@nestjs/core';
import { RateLimitGuard } from '../common/rate-limit.guard.js';
import { MetricsController } from '../common/metrics.controller.js';
import { WorkersModule } from '../workers/workers.module.js';
import { AdminModule } from '../admin/admin.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { DevicesModule } from '../devices/devices.module.js';
import { DiscoveryModule } from '../discovery/discovery.module.js';
import { EventsModule } from '../events/events.module.js';
import { MerchantsModule } from '../merchants/merchants.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PartnersModule } from '../partners/partners.module.js';
import { RidesModule } from '../rides/rides.module.js';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { UsersModule } from '../users/users.module.js';
import { PlatformModule } from '../platform/platform.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { SupportModule } from '../support/support.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { LaundryModule } from '../laundry/laundry.module.js';
import { ComplianceModule } from '../compliance/compliance.module.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

@Module({
  imports: [
    UsersModule,
    DevicesModule,
    MerchantsModule,
    CatalogModule,
    DiscoveryModule,
    SubscriptionsModule,
    OrdersModule,
    PartnersModule,
    RidesModule,
    NotificationsModule,
    EventsModule,
    AdminModule,
    UploadsModule,
    PlatformModule,
    WalletModule,
    SupportModule,
    LocationsModule,
    LaundryModule,
    ComplianceModule,
    WorkersModule,
  ],
  controllers: [AppController, MetricsController],
  providers: [AppService, { provide: APP_GUARD, useClass: RateLimitGuard }],
})
export class AppModule implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await closeDb();
  }
}
