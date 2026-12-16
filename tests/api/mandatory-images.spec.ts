import { BadRequestException } from '@nestjs/common';
import type { AuthenticatedIdentity } from '@org/types';
import {
  createCatalogItemSchema,
  createStoreSchema,
  customerOnboardingSchema,
  merchantOnboardingSchema,
  partnerOnboardingSchema,
} from '@org/validation';
import { describe, expect, it } from 'vitest';
import { CatalogService } from '../../apps/api/src/catalog/catalog.service';
import { MerchantsService } from '../../apps/api/src/merchants/merchants.service';
import { createParcelSchema } from '../../apps/api/src/orders/parcels/parcel.schema';
import { ParcelService } from '../../apps/api/src/orders/parcels/parcel.service';
import { PartnersService } from '../../apps/api/src/partners/partners.service';
import { UsersService } from '../../apps/api/src/users/users.service';

function makeIdentity(): AuthenticatedIdentity {
  return {
    userId: 'user-1',
    sessionId: 'sess-1',
    sessionAppId: 'customer',
    email: 'user@example.com',
    isPlaceholderEmail: false,
    name: 'User',
    phoneNumber: '9876543210',
    phoneNumberVerified: true,
    role: 'customer',
    banned: false,
    appAccess: [],
    platformStaff: null,
    customerProfile: {
      id: 'cust-1',
      displayName: 'User',
      contactEmail: null,
      defaultLatitude: null,
      defaultLongitude: null,
      status: 'active',
    },
    merchantMemberships: [],
    mobilityPartner: null,
  };
}

describe('MERVHAT Wave 1: Mandatory Image Upload Enforcement', () => {
  it('1. Customer onboarding requires non-empty valid avatarUrl in schema and service', async () => {
    expect(customerOnboardingSchema.safeParse({ displayName: 'Alice' }).success).toBe(false);
    expect(
      customerOnboardingSchema.safeParse({ displayName: 'Alice', avatarUrl: 'not-a-url' }).success,
    ).toBe(false);
    expect(
      customerOnboardingSchema.safeParse({
        displayName: 'Alice',
        avatarUrl: '/media/avatars/alice.jpg',
      }).success,
    ).toBe(true);

    const usersService = new UsersService();
    await expect(
      usersService.onboardCustomer(makeIdentity(), {
        displayName: 'Alice',
        avatarUrl: '',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('2. Merchant onboarding and store creation require imageUrl and coverImageUrl', async () => {
    expect(
      merchantOnboardingSchema.safeParse({
        ownerName: 'Bob',
        businessName: 'Bob Mart',
        businessType: 'independent_store',
        storeName: 'Bob Mart Main',
        addressLine1: '123 Main St',
        city: 'Chennai',
        state: 'TN',
        postalCode: '600001',
        latitude: 13.08,
        longitude: 80.27,
      }).success,
    ).toBe(false);

    expect(
      createStoreSchema.safeParse({
        name: 'Branch 2',
        addressLine1: '456 Second St',
        city: 'Chennai',
        state: 'TN',
        postalCode: '600002',
        latitude: 13.09,
        longitude: 80.28,
      }).success,
    ).toBe(false);

    const merchantsService = new MerchantsService();
    await expect(
      merchantsService.onboardMerchant(makeIdentity(), {
        ownerName: 'Bob',
        businessName: 'Bob Mart',
        businessType: 'independent_store',
        imageUrl: '',
        coverImageUrl: 'https://cdn.example.com/cover.jpg',
        storeName: 'Bob Mart Main',
        addressLine1: '123 Main St',
        city: 'Chennai',
        state: 'TN',
        postalCode: '600001',
        latitude: 13.08,
        longitude: 80.27,
        serviceRadiusKm: 5,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('3. Catalog item creation requires imageUrl in schema and service', async () => {
    expect(
      createCatalogItemSchema.safeParse({
        storeId: '11111111-1111-4111-8111-111111111111',
        name: 'Chicken Biryani',
        itemType: 'food',
        basePrice: 249,
      }).success,
    ).toBe(false);

    expect(
      createCatalogItemSchema.safeParse({
        storeId: '11111111-1111-4111-8111-111111111111',
        name: 'Chicken Biryani',
        itemType: 'food',
        imageUrl: 'https://cdn.example.com/biryani.jpg',
        basePrice: 249,
      }).success,
    ).toBe(true);

    const catalogService = new CatalogService();
    await expect(
      catalogService.createItem(makeIdentity(), {
        storeId: '11111111-1111-4111-8111-111111111111',
        name: 'Chicken Biryani',
        itemType: 'food',
        imageUrl: '   ',
        basePrice: 249,
        stockQuantity: 10,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('4. Driver onboarding requires avatarUrl, vehicleImageUrl, and verification documents', async () => {
    expect(
      partnerOnboardingSchema.safeParse({
        fullName: 'Ravi Kumar',
        city: 'Chennai',
        serviceLatitude: 13.08,
        serviceLongitude: 80.27,
        capabilities: ['delivery'],
        vehicle: {
          vehicleType: 'motorcycle',
          make: 'Honda',
          model: 'Activa',
          registrationNumber: 'TN01AB1234',
        },
      }).success,
    ).toBe(false);

    expect(
      partnerOnboardingSchema.safeParse({
        fullName: 'Ravi Kumar',
        avatarUrl: 'https://cdn.example.com/driver.jpg',
        vehicleImageUrl: 'https://cdn.example.com/bike.jpg',
        city: 'Chennai',
        serviceLatitude: 13.08,
        serviceLongitude: 80.27,
        capabilities: ['delivery'],
        vehicle: {
          vehicleType: 'motorcycle',
          make: 'Honda',
          model: 'Activa',
          registrationNumber: 'TN01AB1234',
        },
        documents: [
          {
            documentType: 'driving_license',
            documentUrl: 'https://cdn.example.com/dl.jpg',
          },
        ],
      }).success,
    ).toBe(true);

    const partnersService = new PartnersService({} as any, {} as any);
    await expect(
      partnersService.onboardPartner(makeIdentity(), {
        fullName: 'Ravi Kumar',
        avatarUrl: 'https://cdn.example.com/driver.jpg',
        vehicleImageUrl: '',
        city: 'Chennai',
        serviceLatitude: 13.08,
        serviceLongitude: 80.27,
        capabilities: ['delivery'],
        vehicle: {
          vehicleType: 'motorcycle',
          make: 'Honda',
          model: 'Activa',
          registrationNumber: 'TN01AB1234',
        },
        documents: [],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('5. Parcel creation requires imageUrl in schema and service', async () => {
    expect(
      createParcelSchema.safeParse({
        pickupLatitude: 13.08,
        pickupLongitude: 80.27,
        dropoffLatitude: 13.09,
        dropoffLongitude: 80.28,
        packageSize: 'small',
        pickupAddress: 'Anna Nagar',
        dropoffAddress: 'T Nagar',
        recipientName: 'Sita',
        recipientPhone: '9876543210',
      }).success,
    ).toBe(false);

    expect(
      createParcelSchema.safeParse({
        pickupLatitude: 13.08,
        pickupLongitude: 80.27,
        dropoffLatitude: 13.09,
        dropoffLongitude: 80.28,
        packageSize: 'small',
        pickupAddress: 'Anna Nagar',
        dropoffAddress: 'T Nagar',
        recipientName: 'Sita',
        recipientPhone: '9876543210',
        imageUrl: '/media/parcels/box.jpg',
      }).success,
    ).toBe(true);

    const parcelService = new ParcelService({} as any, {} as any);
    await expect(
      parcelService.requestParcelDelivery(makeIdentity(), {
        pickupLatitude: 13.08,
        pickupLongitude: 80.27,
        dropoffLatitude: 13.09,
        dropoffLongitude: 80.28,
        packageSize: 'small',
        pickupAddress: 'Anna Nagar',
        dropoffAddress: 'T Nagar',
        recipientName: 'Sita',
        recipientPhone: '9876543210',
        imageUrl: '',
        paymentMethod: 'online',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
