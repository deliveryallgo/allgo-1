import {
  catalogItems,
  closeDb,
  eq,
  getDb,
  merchantBusinessTypes,
  merchantPlans,
  merchants,
  productImages,
  productVariants,
  rideCategories,
  serviceCategories,
  storeLocations,
  stores,
} from '@org/database';
import {
  MERVHAT_FOOD_SEED_ITEMS,
  MERVHAT_GROCERY_SEED_ITEMS,
} from './mervhat-catalog.seed';

export async function runSeed(): Promise<void> {
  const db = getDb();

  // Development-only starter service taxonomy. Production service records are owned by admin CRUD.
  await db
    .insert(serviceCategories)
    .values([
      { slug: 'food', name: 'Food', serviceType: 'food', sortOrder: 10, status: 'active', showOnHome: true },
      { slug: 'grocery', name: 'Grocery', serviceType: 'grocery', sortOrder: 20, status: 'active', showOnHome: true },
      { slug: 'parcel', name: 'Delivery', serviceType: 'parcel', sortOrder: 30, status: 'active', showOnHome: true },
      { slug: 'mobility', name: 'Ride', serviceType: 'mobility', sortOrder: 40, status: 'active', showOnHome: true },
      { slug: 'laundry', name: 'Laundry', serviceType: 'laundry', sortOrder: 50, status: 'active', showOnHome: true },
    ])
    .onConflictDoNothing();

  await db
    .insert(merchantBusinessTypes)
    .values([
      {
        code: 'brand',
        name: 'Brand',
        description: 'Multi-store retail or food brand',
        requiresFoodSafetyDoc: false,
      },
      {
        code: 'multi_branch',
        name: 'Multi-Branch Business',
        description: 'Business operating multiple local branches',
        requiresFoodSafetyDoc: false,
      },
      {
        code: 'independent_store',
        name: 'Independent Store',
        description: 'Local grocery or retail store',
        requiresFoodSafetyDoc: false,
      },
      {
        code: 'restaurant',
        name: 'Restaurant',
        description: 'Commercial kitchen or dining establishment',
        requiresFoodSafetyDoc: true,
      },
      {
        code: 'home_kitchen',
        name: 'Home-Based Food Business',
        description: 'Independent home chef or cloud home kitchen',
        requiresFoodSafetyDoc: true,
      },
      {
        code: 'individual_seller',
        name: 'Individual Seller',
        description: 'Independent product seller',
        requiresFoodSafetyDoc: false,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(merchantPlans)
    .values([
      {
        tier: 'free',
        name: 'Free',
        description: 'Starter plan for individual sellers and home chefs',
        monthlyPrice: '0.00',
        annualPrice: '0.00',
        maxStores: 1,
        maxStaff: 2,
        maxProducts: 25,
        maxMonthlyOrders: 100,
      },
      {
        tier: 'starter',
        name: 'Starter',
        description: 'For growing local stores and restaurants',
        monthlyPrice: '999.00',
        annualPrice: '9990.00',
        maxStores: 3,
        maxStaff: 10,
        maxProducts: 250,
        maxMonthlyOrders: 1500,
      },
      {
        tier: 'professional',
        name: 'Professional',
        description: 'For multi-branch businesses and regional brands',
        monthlyPrice: '2999.00',
        annualPrice: '29990.00',
        maxStores: 15,
        maxStaff: 50,
        maxProducts: 2500,
        maxMonthlyOrders: 15000,
      },
      {
        tier: 'enterprise',
        name: 'Enterprise',
        description: 'Custom scale for national brands',
        monthlyPrice: '9999.00',
        annualPrice: '99990.00',
        maxStores: 500,
        maxStaff: 1000,
        maxProducts: 50000,
        maxMonthlyOrders: 500000,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(rideCategories)
    .values([
      {
        code: 'bike_taxi',
        name: 'Bike Taxi',
        vehicleType: 'motorcycle',
        baseFare: '15.00',
        perKmRate: '6.00',
        perMinuteRate: '1.00',
        minimumFare: '25.00',
        waitingChargePerMinute: '1.00',
        cancellationFee: '15.00',
        platformCommissionPercent: '15.00',
      },
      {
        code: 'auto',
        name: 'Auto Rickshaw',
        vehicleType: 'scooter',
        baseFare: '25.00',
        perKmRate: '10.00',
        perMinuteRate: '1.50',
        minimumFare: '35.00',
        waitingChargePerMinute: '1.50',
        cancellationFee: '20.00',
        platformCommissionPercent: '15.00',
      },
      {
        code: 'mini_cab',
        name: 'Mini Cab',
        vehicleType: 'car',
        baseFare: '40.00',
        perKmRate: '14.00',
        perMinuteRate: '2.00',
        minimumFare: '60.00',
        waitingChargePerMinute: '2.00',
        cancellationFee: '30.00',
        platformCommissionPercent: '18.00',
      },
    ])
    .onConflictDoNothing();

  // Remove any legacy coming_soon service categories
  await db.delete(serviceCategories).where(eq(serviceCategories.status, 'coming_soon'));

  // Seed sample Food & Grocery merchants, stores, and 50 catalog items (idempotent)
  const sampleMerchants = [
    {
      id: '11111111-1111-4111-8111-111111111101',
      businessName: 'MERVHAT Kitchen (Sample)',
      slug: 'mervhat-kitchen-sample',
      status: 'active',
    },
    {
      id: '11111111-1111-4111-8111-111111111102',
      businessName: 'MERVHAT Fresh Mart (Sample)',
      slug: 'mervhat-fresh-mart-sample',
      status: 'active',
    },
  ];
  await db.insert(merchants).values(sampleMerchants).onConflictDoNothing();

  const foodStoreId = '22222222-2222-4222-8222-222222222201';
  const groceryStoreId = '22222222-2222-4222-8222-222222222202';

  await db
    .insert(stores)
    .values([
      {
        id: foodStoreId,
        merchantId: sampleMerchants[0].id,
        name: 'MERVHAT Kitchen (Sample)',
        slug: 'mervhat-kitchen',
        serviceType: 'food',
        coverImageUrl: 'https://images.unsplash.com/photo-1504674900247-0877df9cc836?w=800',
        isActive: true,
        isAcceptingOrders: true,
      },
      {
        id: groceryStoreId,
        merchantId: sampleMerchants[1].id,
        name: 'MERVHAT Fresh Mart (Sample)',
        slug: 'mervhat-fresh-mart',
        serviceType: 'grocery',
        coverImageUrl: 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=800',
        isActive: true,
        isAcceptingOrders: true,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(storeLocations)
    .values([
      {
        id: '33333333-3333-4333-8333-333333333301',
        storeId: foodStoreId,
        addressLine1: '12 Anna Salai, Chennai',
        city: 'Chennai',
        state: 'TN',
        postalCode: '600002',
        latitude: '13.0827',
        longitude: '80.2707',
      },
      {
        id: '33333333-3333-4333-8333-333333333302',
        storeId: groceryStoreId,
        addressLine1: '45 T Nagar, Chennai',
        city: 'Chennai',
        state: 'TN',
        postalCode: '600017',
        latitude: '13.0418',
        longitude: '80.2341',
      },
    ])
    .onConflictDoNothing();

  const seedItems = [
    ...MERVHAT_FOOD_SEED_ITEMS.map((item, idx) => ({
      id: `44444444-4444-4444-8444-${String(idx + 1).padStart(12, '0')}`,
      storeId: foodStoreId,
      name: item.name,
      slug: `food-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      description: `Freshly prepared ${item.name} (${item.category})`,
      price: item.price,
      imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=600',
    })),
    ...MERVHAT_GROCERY_SEED_ITEMS.map((item, idx) => ({
      id: `55555555-5555-4555-8555-${String(idx + 1).padStart(12, '0')}`,
      storeId: groceryStoreId,
      name: item.name,
      slug: `grocery-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      description: `${item.name} (${item.unit}) - ${item.category}`,
      price: item.price,
      imageUrl: 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=600',
    })),
  ];

  for (const item of seedItems) {
    await db
      .insert(catalogItems)
      .values({
        id: item.id,
        storeId: item.storeId,
        name: item.name,
        slug: item.slug,
        description: item.description,
        isAvailable: true,
      })
      .onConflictDoNothing();

    await db
      .insert(productVariants)
      .values({
        id: item.id,
        catalogItemId: item.id,
        name: 'Standard',
        sku: item.slug.toUpperCase().slice(0, 32),
        price: item.price,
        quantityOnHand: 50,
        isDefault: true,
      })
      .onConflictDoNothing();

    await db
      .insert(productImages)
      .values({
        id: item.id,
        catalogItemId: item.id,
        url: item.imageUrl,
        sortOrder: 0,
      })
      .onConflictDoNothing();
  }
}

if (require.main === module) {
  runSeed()
    .then(async () => {
      await closeDb();
      console.warn('Database seed completed');
    })
    .catch(async (err) => {
      console.error('Database seed failed', err);
      await closeDb();
      process.exit(1);
    });
}
