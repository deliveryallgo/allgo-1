import { BadRequestException, NotFoundException, Injectable } from '@nestjs/common';
import { APP_IDS } from '@org/constants';
import {
  and,
  catalogItems,
  customerAddresses,
  customerFavorites,
  customerProfiles,
  desc,
  eq,
  getDb,
  isNull,
  session,
  stores,
  userAppAccess,
} from '@org/database';
import type { AuthenticatedIdentity } from '@org/types';
import { customerOnboardingSchema, toggleFavoriteSchema } from '@org/validation';
import { z } from 'zod';
import type {
  CreateAddressPayload,
  UpdateAddressPayload,
  UpdateCustomerProfilePayload,
} from './users.controller.js';

@Injectable()
export class UsersService {
  getMe(identity: AuthenticatedIdentity) {
    return identity;
  }

  async onboardCustomer(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof customerOnboardingSchema>,
  ) {
    if (!body.avatarUrl?.trim()) {
      throw new BadRequestException('Customer profile photo (avatarUrl) is required');
    }
    const avatarUrl = body.avatarUrl.trim();
    const db = getDb();
    return db.transaction(async (tx) => {
      const [profile] = await tx
        .insert(customerProfiles)
        .values({
          userId: identity.userId,
          displayName: body.displayName,
          avatarUrl,
          contactEmail: body.contactEmail || null,
          defaultLatitude: body.defaultAddress?.latitude ?? null,
          defaultLongitude: body.defaultAddress?.longitude ?? null,
          status: 'active',
        })
        .onConflictDoUpdate({
          target: customerProfiles.userId,
          set: {
            displayName: body.displayName,
            avatarUrl,
            contactEmail: body.contactEmail || null,
            ...(body.defaultAddress
              ? {
                  defaultLatitude: body.defaultAddress.latitude,
                  defaultLongitude: body.defaultAddress.longitude,
                }
              : {}),
          },
        })
        .returning();

      let createdAddress = null;
      if (body.defaultAddress) {
        await tx
          .update(customerAddresses)
          .set({ isDefault: false })
          .where(
            and(
              eq(customerAddresses.customerId, profile.id),
              eq(customerAddresses.isDefault, true),
            ),
          );
        const [addr] = await tx
          .insert(customerAddresses)
          .values({
            customerId: profile.id,
            label: body.defaultAddress.label,
            addressLine1: body.defaultAddress.addressLine1,
            addressLine2: body.defaultAddress.addressLine2 ?? null,
            city: body.defaultAddress.city,
            state: body.defaultAddress.state,
            postalCode: body.defaultAddress.postalCode,
            latitude: body.defaultAddress.latitude,
            longitude: body.defaultAddress.longitude,
            isDefault: true,
          })
          .returning();
        createdAddress = addr;
      }

      await tx
        .insert(userAppAccess)
        .values({
          userId: identity.userId,
          appId: APP_IDS.CUSTOMER,
          status: 'active',
          onboardingCompleted: true,
        })
        .onConflictDoUpdate({
          target: [userAppAccess.userId, userAppAccess.appId],
          set: {
            onboardingCompleted: true,
          },
        });

      return { profile, defaultAddress: createdAddress };
    });
  }

  async listAddresses(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      return [];
    }
    const db = getDb();
    return db
      .select()
      .from(customerAddresses)
      .where(
        and(
          eq(customerAddresses.customerId, identity.customerProfile.id),
          isNull(customerAddresses.deletedAt),
        ),
      );
  }

  async createAddress(identity: AuthenticatedIdentity, body: CreateAddressPayload) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();
    return db.transaction(async (tx) => {
      if (body.isDefault) {
        await tx
          .update(customerAddresses)
          .set({ isDefault: false })
          .where(
            and(
              eq(customerAddresses.customerId, customerId),
              eq(customerAddresses.isDefault, true),
            ),
          );
      }
      const [addr] = await tx
        .insert(customerAddresses)
        .values({
          customerId,
          label: body.label,
          addressLine1: body.addressLine1,
          addressLine2: body.addressLine2 ?? null,
          city: body.city,
          state: body.state,
          postalCode: body.postalCode,
          latitude: body.latitude,
          longitude: body.longitude,
          isDefault: body.isDefault,
        })
        .returning();
      if (body.isDefault) {
        await tx
          .update(customerProfiles)
          .set({
            defaultLatitude: addr.latitude,
            defaultLongitude: addr.longitude,
          })
          .where(eq(customerProfiles.id, customerId));
      }
      return addr;
    });
  }

  async updateAddress(
    identity: AuthenticatedIdentity,
    addressId: string,
    body: UpdateAddressPayload,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();

    return db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(customerAddresses)
        .where(
          and(
            eq(customerAddresses.id, addressId),
            eq(customerAddresses.customerId, customerId),
            isNull(customerAddresses.deletedAt),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundException('Address not found');
      }

      if (body.isDefault) {
        await tx
          .update(customerAddresses)
          .set({ isDefault: false })
          .where(
            and(
              eq(customerAddresses.customerId, customerId),
              eq(customerAddresses.isDefault, true),
            ),
          );
      }

      const [updated] = await tx
        .update(customerAddresses)
        .set({
          ...(body.label !== undefined ? { label: body.label } : {}),
          ...(body.addressLine1 !== undefined ? { addressLine1: body.addressLine1 } : {}),
          ...(body.addressLine2 !== undefined ? { addressLine2: body.addressLine2 ?? null } : {}),
          ...(body.city !== undefined ? { city: body.city } : {}),
          ...(body.state !== undefined ? { state: body.state } : {}),
          ...(body.postalCode !== undefined ? { postalCode: body.postalCode } : {}),
          ...(body.latitude !== undefined ? { latitude: body.latitude } : {}),
          ...(body.longitude !== undefined ? { longitude: body.longitude } : {}),
          ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {}),
        })
        .where(eq(customerAddresses.id, existing.id))
        .returning();

      if (updated && updated.isDefault) {
        await tx
          .update(customerProfiles)
          .set({
            defaultLatitude: updated.latitude,
            defaultLongitude: updated.longitude,
          })
          .where(eq(customerProfiles.id, customerId));
      }

      return updated;
    });
  }

  async deleteAddress(identity: AuthenticatedIdentity, addressId: string) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    const [deleted] = await db
      .update(customerAddresses)
      .set({ deletedAt: new Date(), isDefault: false })
      .where(
        and(
          eq(customerAddresses.id, addressId),
          eq(customerAddresses.customerId, identity.customerProfile.id),
          isNull(customerAddresses.deletedAt),
        ),
      )
      .returning();

    if (!deleted) {
      throw new NotFoundException('Address not found');
    }

    return { deleted: true, id: deleted.id };
  }

  async updateProfile(identity: AuthenticatedIdentity, body: UpdateCustomerProfilePayload) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    const [updated] = await db
      .update(customerProfiles)
      .set({
        displayName: body.displayName,
        contactEmail: body.contactEmail ? body.contactEmail : null,
      })
      .where(eq(customerProfiles.id, identity.customerProfile.id))
      .returning();

    return updated;
  }

  async deleteCustomerAccount(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Customer profile not found');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();
    const now = new Date();

    await db.transaction(async (tx) => {
      await tx
        .update(customerAddresses)
        .set({ deletedAt: now, isDefault: false })
        .where(eq(customerAddresses.customerId, customerId));

      await tx
        .update(customerProfiles)
        .set({
          displayName: 'Deleted Customer',
          contactEmail: null,
          status: 'deleted',
          deletedAt: now,
        })
        .where(eq(customerProfiles.id, customerId));

      await tx
        .update(userAppAccess)
        .set({ status: 'revoked' })
        .where(
          and(eq(userAppAccess.userId, identity.userId), eq(userAppAccess.appId, APP_IDS.CUSTOMER)),
        );

      await tx.delete(session).where(eq(session.userId, identity.userId));
    });

    return { deleted: true };
  }

  async listFavorites(identity: AuthenticatedIdentity) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const db = getDb();
    return db
      .select({
        id: customerFavorites.id,
        storeId: customerFavorites.storeId,
        catalogItemId: customerFavorites.catalogItemId,
        createdAt: customerFavorites.createdAt,
        storeName: stores.name,
        storeCoverImageUrl: stores.coverImageUrl,
        storeRatingAverage: stores.ratingAverage,
        storeIsOpen: stores.isOpen,
        storeCuisines: stores.cuisines,
        itemName: catalogItems.name,
        itemBasePrice: catalogItems.basePrice,
      })
      .from(customerFavorites)
      .innerJoin(stores, eq(customerFavorites.storeId, stores.id))
      .leftJoin(catalogItems, eq(customerFavorites.catalogItemId, catalogItems.id))
      .where(eq(customerFavorites.customerId, identity.customerProfile.id))
      .orderBy(desc(customerFavorites.createdAt));
  }

  async toggleFavorite(
    identity: AuthenticatedIdentity,
    body: z.infer<typeof toggleFavoriteSchema>,
  ) {
    if (!identity.customerProfile) {
      throw new BadRequestException('Complete customer onboarding first');
    }
    const customerId = identity.customerProfile.id;
    const db = getDb();
    const matchCondition = body.catalogItemId
      ? and(
          eq(customerFavorites.customerId, customerId),
          eq(customerFavorites.storeId, body.storeId),
          eq(customerFavorites.catalogItemId, body.catalogItemId),
        )
      : and(
          eq(customerFavorites.customerId, customerId),
          eq(customerFavorites.storeId, body.storeId),
          isNull(customerFavorites.catalogItemId),
        );

    const [existing] = await db
      .select({ id: customerFavorites.id })
      .from(customerFavorites)
      .where(matchCondition)
      .limit(1);

    if (existing) {
      await db.delete(customerFavorites).where(eq(customerFavorites.id, existing.id));
      return {
        favorited: false,
        storeId: body.storeId,
        catalogItemId: body.catalogItemId ?? null,
      };
    }

    await db.insert(customerFavorites).values({
      customerId,
      storeId: body.storeId,
      catalogItemId: body.catalogItemId ?? null,
    });

    return {
      favorited: true,
      storeId: body.storeId,
      catalogItemId: body.catalogItemId ?? null,
    };
  }
}
