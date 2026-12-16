export const MERVHAT_FOOD_SEED_ITEMS = [
  { name: 'Chicken Biryani', price: '220.00', category: 'Biryani' },
  { name: 'Veg Biryani', price: '170.00', category: 'Biryani' },
  { name: 'Mutton Biryani', price: '290.00', category: 'Biryani' },
  { name: 'Chicken Fried Rice', price: '180.00', category: 'Rice & Noodles' },
  { name: 'Egg Fried Rice', price: '150.00', category: 'Rice & Noodles' },
  { name: 'Paneer Butter Masala', price: '210.00', category: 'Curries' },
  { name: 'Butter Naan', price: '45.00', category: 'Breads' },
  { name: 'Masala Dosa', price: '90.00', category: 'South Indian' },
  { name: 'Idli', price: '60.00', category: 'South Indian' },
  { name: 'Poori', price: '80.00', category: 'South Indian' },
  { name: 'Chicken 65', price: '190.00', category: 'Starters' },
  { name: 'Chicken Shawarma', price: '140.00', category: 'Wraps' },
  { name: 'Veg Meals', price: '130.00', category: 'Meals' },
  { name: 'South Indian Meals', price: '150.00', category: 'Meals' },
  { name: 'Parotta', price: '50.00', category: 'Breads' },
  { name: 'Grilled Chicken', price: '260.00', category: 'Grills' },
  { name: 'Chicken Burger', price: '160.00', category: 'Fast Food' },
  { name: 'Veg Pizza', price: '240.00', category: 'Fast Food' },
  { name: 'French Fries', price: '99.00', category: 'Fast Food' },
  { name: 'Fresh Lime Juice', price: '55.00', category: 'Beverages' },
] as const;

export const MERVHAT_GROCERY_SEED_ITEMS = [
  // 1. Fresh Vegetables
  { name: 'Tomatoes (1 kg)', price: '40.00', category: 'Fresh Vegetables' },
  { name: 'Onions (1 kg)', price: '45.00', category: 'Fresh Vegetables' },
  { name: 'Potatoes (1 kg)', price: '38.00', category: 'Fresh Vegetables' },
  // 2. Fresh Fruits
  { name: 'Bananas (1 dozen)', price: '60.00', category: 'Fresh Fruits' },
  { name: 'Apples (1 kg)', price: '160.00', category: 'Fresh Fruits' },
  { name: 'Oranges (1 kg)', price: '90.00', category: 'Fresh Fruits' },
  // 3. Dairy & Eggs
  { name: 'Full Cream Milk (1 L)', price: '68.00', category: 'Dairy & Eggs' },
  { name: 'Farm Fresh Eggs (12 pcs)', price: '85.00', category: 'Dairy & Eggs' },
  { name: 'Fresh Paneer (200 g)', price: '95.00', category: 'Dairy & Eggs' },
  // 4. Staples & Grains
  { name: 'Basmati Rice (5 kg)', price: '480.00', category: 'Staples & Grains' },
  { name: 'Whole Wheat Atta (5 kg)', price: '240.00', category: 'Staples & Grains' },
  { name: 'Toor Dal (1 kg)', price: '155.00', category: 'Staples & Grains' },
  // 5. Cooking Oil & Ghee
  { name: 'Sunflower Oil (1 L)', price: '145.00', category: 'Cooking Oil & Ghee' },
  { name: 'Pure Cow Ghee (500 ml)', price: '340.00', category: 'Cooking Oil & Ghee' },
  { name: 'Groundnut Oil (1 L)', price: '185.00', category: 'Cooking Oil & Ghee' },
  // 6. Spices & Masalas
  { name: 'Turmeric Powder (200 g)', price: '55.00', category: 'Spices & Masalas' },
  { name: 'Red Chilli Powder (200 g)', price: '65.00', category: 'Spices & Masalas' },
  { name: 'Garam Masala (100 g)', price: '75.00', category: 'Spices & Masalas' },
  // 7. Snacks & Biscuits
  { name: 'Classic Salted Chips (90 g)', price: '30.00', category: 'Snacks & Biscuits' },
  { name: 'Butter Cookies (200 g)', price: '60.00', category: 'Snacks & Biscuits' },
  { name: 'Roasted Peanuts (200 g)', price: '50.00', category: 'Snacks & Biscuits' },
  // 8. Beverages
  { name: 'Filter Coffee Powder (250 g)', price: '165.00', category: 'Beverages' },
  { name: 'Assam Tea Leaves (250 g)', price: '125.00', category: 'Beverages' },
  { name: 'Mango Juice (1 L)', price: '110.00', category: 'Beverages' },
  // 9. Bakery & Breakfast
  { name: 'Whole Wheat Bread (400 g)', price: '48.00', category: 'Bakery & Breakfast' },
  { name: 'Rolled Oats (500 g)', price: '115.00', category: 'Bakery & Breakfast' },
  { name: 'Peanut Butter (340 g)', price: '140.00', category: 'Bakery & Breakfast' },
  // 10. Household & Personal Care
  { name: 'Dishwash Liquid (500 ml)', price: '99.00', category: 'Household & Personal Care' },
  { name: 'Laundry Detergent (1 kg)', price: '135.00', category: 'Household & Personal Care' },
  { name: 'Herbal Bath Soap (4 pack)', price: '120.00', category: 'Household & Personal Care' },
] as const;

export const MERVHAT_LAUNDRY_SEED_SERVICES = [
  { name: 'Wash & Fold (per kg)', category: 'wash_fold', unitType: 'kg', price: '79.00', estimatedHours: 24 },
  { name: 'Wash & Iron (per kg)', category: 'wash_iron', unitType: 'kg', price: '109.00', estimatedHours: 24 },
  { name: 'Shirt / Kurta Steam Iron', category: 'steam_iron', unitType: 'piece', price: '25.00', estimatedHours: 12 },
  { name: 'Suit / Blazer Dry Clean', category: 'dry_clean', unitType: 'piece', price: '299.00', estimatedHours: 48 },
  { name: 'Sneaker / Shoe Clean', category: 'shoe_clean', unitType: 'pair', price: '199.00', estimatedHours: 48 },
] as const;

export const MERVHAT_SAMPLE_ACCOUNTS = [
  { role: 'customer', email: 'customer@mervhat.test', name: 'MERVHAT Demo Customer' },
  { role: 'food_merchant', email: 'food.merchant@mervhat.test', name: 'MERVHAT Spice Kitchen' },
  { role: 'grocery_merchant', email: 'grocery.merchant@mervhat.test', name: 'MERVHAT Fresh Mart' },
  { role: 'laundry_merchant', email: 'laundry.merchant@mervhat.test', name: 'MERVHAT Sparkle Laundry' },
  { role: 'driver', email: 'driver@mervhat.test', name: 'MERVHAT Demo Driver' },
  { role: 'admin', email: 'admin@mervhat.test', name: 'MERVHAT Admin' },
] as const;
