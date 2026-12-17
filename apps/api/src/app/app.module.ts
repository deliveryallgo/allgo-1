import { Module, type OnApplicationShutdown } from '@nestjs/common';
import { closeDb } from '@org/database';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from '../admin/admin.module';
import { CatalogModule } from '../catalog/catalog.module';
import { DevicesModule } from '../devices/devices.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { EventsModule } from '../events/events.module';
import { MerchantsModule } from '../merchants/merchants.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrdersModule } from '../orders/orders.module';
import { PartnersModule } from '../partners/partners.module';
import { RidesModule } from '../rides/rides.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { UploadsModule } from '../uploads/uploads.module';
import { UsersModule } from '../users/users.module';
import { PlatformModule } from '../platform/platform.module';
import { WalletModule } from '../wallet/wallet.module';
import { SupportModule } from '../support/support.module';
import { LocationsModule } from '../locations/locations.module';
import { LaundryModule } from '../laundry/laundry.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }]),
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
  ],
  controllers: [AppController],
  providers: [AppService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await closeDb();
  }
}
