# AllGo Database ER Diagram

Generated directly from the Drizzle schemas in `libs/database/src/schema/` (**128 tables** across **14 modules**).

## Schema Summary

| # | Domain / Module | Schema File | Tables |
|---|---|---|---|
| 1 | Auth (Better Auth) | `auth/auth-schema.ts` | 9 |
| 2 | Users & Profiles | `users/index.ts` | 4 |
| 3 | Devices & Notifications | `devices/index.ts` | 5 |
| 4 | Admin & Audit | `admin/index.ts` | 5 |
| 5 | Platform, Wallet & Support | `platform/index.ts` | 10 |
| 6 | Merchants, Stores & Verticals | `merchants/index.ts` | 13 |
| 7 | Catalog, Inventory & Offers | `catalog/index.ts` | 14 |
| 8 | Subscriptions, Channels & Pass | `subscriptions/index.ts` | 12 |
| 9 | Carts, Orders & Payments | `orders/index.ts` | 13 |
| 10 | Mobility Partners (Drivers) | `partners/index.ts` | 10 |
| 11 | Deliveries & Parcels | `deliveries/index.ts` | 5 |
| 12 | Rides | `rides/index.ts` | 12 |
| 13 | Laundry | `laundry/index.ts` | 4 |
| 14 | Compliance, Activity & Settlements | `compliance/index.ts` | 12 |
| | **Total** | | **128** |

> [!NOTE]
> Dotted/labeled relationships marked `(poly)` indicate logical polymorphic IDs that are **not** enforced by a PostgreSQL foreign key (e.g., `customer_subscriptions.target_id`, `partner_earnings.source_id`, `wallet_ledger.reference_id`).

---

## 0. High-Level Cross-Domain Overview

```mermaid
erDiagram
    user ||--o| customer_profiles : "has customer"
    user ||--o| mobility_partner_profiles : "has driver"
    user ||--o| platform_staff_profiles : "has staff"
    user ||--o{ merchant_accounts : "owns"
    user ||--o{ user_app_access : "access"
    user ||--o| wallets : "wallet"

    merchant_accounts ||--o{ brands : "brands"
    merchant_accounts ||--o{ stores : "stores"
    stores ||--o{ store_verticals : "verticals"
    stores ||--o{ catalog_items : "catalog"
    stores ||--o{ laundry_services : "laundry"

    customer_profiles ||--o{ customer_addresses : "addresses"
    customer_profiles ||--o{ customer_subscriptions : "follows"
    customer_profiles ||--o{ customer_pass_subscriptions : "pass"
    customer_profiles ||--o{ shopping_carts : "carts"
    customer_profiles ||--o{ order_bundles : "bundles"
    customer_profiles ||--o{ orders : "orders"
    customer_profiles ||--o{ ride_requests : "rides"
    customer_profiles ||--o{ laundry_bookings : "laundry"

    order_bundles ||--o{ orders : "groups"
    orders ||--o| delivery_jobs : "fulfilled by"
    order_bundles ||--o| delivery_jobs : "bundle job"
    mobility_partner_profiles ||--o{ delivery_jobs : "delivers"
    mobility_partner_profiles ||--o{ ride_trips : "drives"
    mobility_partner_profiles ||--o{ laundry_bookings : "pickup/drop"
    ride_requests ||--o| ride_trips : "becomes"
```

---

## 1. Auth (`auth/auth-schema.ts` — 9 tables)

```mermaid
erDiagram
    user {
        text id PK
        text name
        text email UK
        boolean email_verified
        text image
        text phone_number UK
        boolean phone_number_verified
        text role
        boolean banned
        text ban_reason
        timestamp ban_expires
        timestamp created_at
        timestamp updated_at
    }
    session {
        text id PK
        text token UK
        text user_id FK
        timestamp expires_at
        text ip_address
        text user_agent
        text impersonated_by
        text active_organization_id
    }
    account {
        text id PK
        text account_id
        text provider_id
        text user_id FK
        text access_token
        text refresh_token
        text id_token
        text password
    }
    verification {
        text id PK
        text identifier
        text value
        timestamp expires_at
    }
    jwks {
        text id PK
        text public_key
        text private_key
        text alg
        text crv
        timestamp expires_at
    }
    organization {
        text id PK
        text name
        text slug UK
        text logo
        text metadata
    }
    member {
        text id PK
        text organization_id FK
        text user_id FK
        text role
    }
    invitation {
        text id PK
        text organization_id FK
        text inviter_id FK
        text email
        text role
        text status
        timestamp expires_at
    }
    rate_limit {
        text id PK
        text key UK
        integer count
        bigint last_request
    }

    user ||--o{ session : "user_id"
    user ||--o{ account : "user_id"
    user ||--o{ member : "user_id"
    user ||--o{ invitation : "inviter_id"
    organization ||--o{ member : "organization_id"
    organization ||--o{ invitation : "organization_id"
```

---

## 2. Users & Profiles (`users/index.ts` — 4 tables)

```mermaid
erDiagram
    user ||--o{ user_app_access : "user_id"
    user ||--o{ user_app_access : "approved_by"
    user ||--o| platform_staff_profiles : "user_id"
    user ||--o{ platform_staff_profiles : "invited_by"
    user ||--o| customer_profiles : "user_id"
    customer_profiles ||--o{ customer_addresses : "customer_id"

    user_app_access {
        uuid id PK
        text user_id FK
        text app_id "admin|customer|merchant|driver"
        text status
        boolean onboarding_completed
        text approved_by FK
        timestamp approved_at
        text suspended_reason
    }
    platform_staff_profiles {
        uuid id PK
        text user_id FK "UK"
        text role
        text department
        text status
        text invited_by FK
    }
    customer_profiles {
        uuid id PK
        text user_id FK "UK"
        text display_name
        text contact_email
        text avatar_url
        double default_latitude
        double default_longitude
        text status
        timestamp deleted_at
    }
    customer_addresses {
        uuid id PK
        uuid customer_id FK
        text label
        text recipient_name
        text recipient_phone
        text address_line1
        text address_line2
        text landmark
        text city
        text state
        text postal_code
        text country
        double latitude
        double longitude
        boolean is_default
        timestamp deleted_at
    }
```

---

## 3. Devices & Notifications (`devices/index.ts` — 5 tables)

```mermaid
erDiagram
    user ||--o{ user_devices : "user_id"
    user_devices ||--o{ device_sessions : "device_id"
    session ||--o| device_sessions : "session_id"
    user ||--o{ device_security_events : "user_id"
    user_devices ||--o{ device_security_events : "device_id"
    user_devices ||--o{ push_device_tokens : "device_id"
    user ||--o{ push_device_tokens : "user_id"
    user ||--o| user_notification_preferences : "user_id"

    user_devices {
        uuid id PK
        text user_id FK
        text installation_id
        text device_name
        text device_type "web|ios|android"
        text os
        text browser
        text app_id
        text app_version
        boolean is_trusted
        timestamp last_active_at
    }
    device_sessions {
        uuid id PK
        uuid device_id FK
        text session_id FK "UK"
        text app_id
        text ip_address
        timestamp last_seen_at
    }
    device_security_events {
        uuid id PK
        text user_id FK
        uuid device_id FK
        text event_type
        text ip_address
        text user_agent
        text metadata
    }
    push_device_tokens {
        uuid id PK
        uuid device_id FK
        text user_id FK
        text platform "web|expo|fcm|apns"
        text token UK
        boolean is_active
    }
    user_notification_preferences {
        uuid id PK
        text user_id FK "UK"
        boolean push_enabled
        boolean order_updates
        boolean promotions
        boolean security_alerts
    }
```

---

## 4. Admin & Audit (`admin/index.ts` — 5 tables)

```mermaid
erDiagram
    user ||--o{ platform_settings : "updated_by"
    user ||--o{ audit_logs : "actor_user_id"
    user ||--o{ notification_outbox : "user_id"
    user ||--o{ in_app_notifications : "user_id"
    user ||--o{ admin_invitations : "invited_by"

    platform_settings {
        uuid id PK
        text key UK
        text category
        jsonb value
        text updated_by FK
    }
    audit_logs {
        uuid id PK
        text actor_user_id FK
        text action
        text resource_type
        text resource_id
        text ip_address
        jsonb metadata
    }
    notification_outbox {
        uuid id PK
        text user_id FK
        text channel "in_app|push|sms|email"
        text template_key
        text recipient
        text title
        text body
        jsonb payload
        text status
        text attempts
        timestamp processed_at
    }
    in_app_notifications {
        uuid id PK
        text user_id FK
        text app_id
        text title
        text body
        text event_type
        boolean is_read
    }
    admin_invitations {
        uuid id PK
        text email
        text name
        text phone_number
        text role
        text department
        text token_hash UK
        text invited_by FK
        text status
        timestamp expires_at
        timestamp accepted_at
    }
```

---

## 5. Platform, Wallet & Support (`platform/index.ts` — 10 tables)

```mermaid
erDiagram
    user ||--o| wallets : "user_id"
    wallets ||--o{ wallet_ledger : "wallet_id"
    user ||--o{ support_tickets : "user_id"
    support_tickets ||--o{ support_messages : "ticket_id"

    service_categories {
        uuid id PK
        text slug UK
        text name
        text icon_url
        integer sort_order
        text service_type
        text status
        boolean show_on_home
        jsonb city_areas
    }
    platform_banners {
        uuid id PK
        text title
        text subtitle
        text image_url
        text deep_link
        text placement
        integer sort_order
        boolean is_active
        timestamp starts_at
        timestamp ends_at
        jsonb target_cities
    }
    app_config {
        uuid id PK
        text key UK
        jsonb value
    }
    pricing_rules {
        uuid id PK
        text service_type UK
        integer base_delivery_fee_paise
        integer per_km_fee_paise
        integer extra_stop_fee_paise
        integer platform_fee_paise
        integer tax_rate_bps
        integer partner_payout_bps
        jsonb size_multipliers
        boolean is_active
    }
    wallets {
        uuid id PK
        text user_id FK "UK"
        integer balance_paise
        text currency
    }
    wallet_ledger {
        uuid id PK
        uuid wallet_id FK
        text type
        integer amount_paise
        integer balance_after_paise
        text idempotency_key UK
        text reference_type "poly"
        text reference_id "poly"
        text description
    }
    support_tickets {
        uuid id PK
        text user_id FK
        text subject
        text category
        text order_id "poly"
        text status
    }
    support_messages {
        uuid id PK
        uuid ticket_id FK
        text sender_id
        text sender_role
        text body
    }
    faqs {
        uuid id PK
        text category
        text question
        text answer
        integer sort_order
        boolean is_active
    }
    content_pages {
        uuid id PK
        text slug UK
        text title
        text body_markdown
    }
```

---

## 6. Merchants, Stores & Verticals (`merchants/index.ts` — 13 tables)

```mermaid
erDiagram
    user ||--o{ merchant_accounts : "owner_user_id"
    user ||--o{ merchant_accounts : "verified_by"
    merchant_accounts ||--o{ brands : "merchant_account_id"
    merchant_accounts ||--o{ stores : "merchant_account_id"
    brands ||--o{ stores : "brand_id"
    stores ||--o| store_locations : "store_id"
    stores ||--o{ store_verticals : "store_id"
    stores ||--o{ business_hours : "store_id"
    stores ||--o{ service_areas : "store_id"
    merchant_accounts ||--o{ merchant_members : "merchant_account_id"
    user ||--o{ merchant_members : "user_id"
    brands ||--o{ merchant_members : "brand_id"
    stores ||--o{ merchant_members : "store_id"
    merchant_accounts ||--o{ merchant_invitations : "merchant_account_id"
    user ||--o{ merchant_invitations : "invited_by"
    merchant_accounts ||--o{ merchant_verification_documents : "merchant_account_id"
    store_verticals ||--o{ merchant_verification_documents : "store_vertical_id"
    merchant_accounts ||--o| home_kitchen_profiles : "merchant_account_id"
    stores ||--o| home_kitchen_profiles : "store_id"

    merchant_business_types {
        uuid id PK
        text code UK
        text name
        boolean requires_food_safety_doc
        boolean is_active
    }
    merchant_roles {
        uuid id PK
        text code UK
        text name
        jsonb permissions
    }
    merchant_accounts {
        uuid id PK
        text owner_user_id FK
        text business_name
        text slug UK
        text business_type
        text verification_status
        text status
        text verified_by FK
        timestamp verified_at
        text rejection_reason
    }
    brands {
        uuid id PK
        uuid merchant_account_id FK
        text name
        text slug UK
        text logo_url
        text cover_image_url
        boolean is_verified
        integer follower_count
    }
    stores {
        uuid id PK
        uuid merchant_account_id FK
        uuid brand_id FK
        text name
        text slug UK
        text cover_image_url
        boolean is_open
        boolean is_discoverable
        text verification_status
        double service_radius_km
        integer preparation_time_minutes
        jsonb cuisines
        boolean is_pure_veg
        text fssai_license_number
        decimal packaging_fee
        double rating_average
        integer follower_count
    }
    store_locations {
        uuid id PK
        uuid store_id FK "UK"
        text address_line1
        text city
        text state
        text postal_code
        double latitude
        double longitude
        boolean hide_exact_address
    }
    store_verticals {
        uuid id PK
        uuid store_id FK
        text vertical_type "food|grocery|laundry|parcel"
        text vertical_sub_type
        text kyc_status
        text operational_status
        jsonb operating_hours
        jsonb capabilities
        integer schema_version
        timestamp expires_at
    }
    merchant_members {
        uuid id PK
        uuid merchant_account_id FK
        text user_id FK
        text role
        uuid brand_id FK
        uuid store_id FK
        jsonb vertical_scopes
        text status
    }
    merchant_invitations {
        uuid id PK
        uuid merchant_account_id FK
        text phone_number
        text name
        text role
        uuid brand_id FK
        uuid store_id FK
        jsonb vertical_scopes
        text invited_by FK
        text status
    }
    merchant_verification_documents {
        uuid id PK
        uuid merchant_account_id FK
        uuid store_vertical_id FK
        text document_type "gst|fssai|pan|trade_license|hygiene_cert|bank_proof"
        text document_number
        text document_url
        text status
        text reviewed_by FK
        timestamp expires_at
    }
    business_hours {
        uuid id PK
        uuid store_id FK
        integer day_of_week
        text open_time
        text close_time
        boolean is_closed
    }
    service_areas {
        uuid id PK
        uuid store_id FK
        text name
        text city
        double center_latitude
        double center_longitude
        double radius_km
        boolean is_active
    }
    home_kitchen_profiles {
        uuid id PK
        uuid merchant_account_id FK "UK"
        uuid store_id FK "UK"
        text chef_display_name
        jsonb cuisine_specialties
        text fssai_registration_number
        integer max_daily_orders
        integer orders_accepted_today
    }
```

---

## 7. Catalog, Inventory & Offers (`catalog/index.ts` — 14 tables)

```mermaid
erDiagram
    stores ||--o{ catalog_categories : "store_id"
    stores ||--o{ catalog_items : "store_id"
    catalog_categories ||--o{ catalog_items : "category_id"
    catalog_items ||--o{ product_variants : "catalog_item_id"
    catalog_items ||--o| food_item_details : "catalog_item_id"
    catalog_items ||--o{ product_images : "catalog_item_id"
    catalog_items ||--o{ modifier_groups : "catalog_item_id"
    modifier_groups ||--o{ modifier_options : "group_id"
    stores ||--o{ menus : "store_id"
    menus ||--o{ menu_items : "menu_id"
    catalog_items ||--o{ menu_items : "catalog_item_id"
    stores ||--o{ inventory : "store_id"
    catalog_items ||--o{ inventory : "catalog_item_id"
    product_variants ||--o{ inventory : "variant_id"
    inventory ||--o{ inventory_movements : "inventory_id"
    stores ||--o{ offers : "store_id"
    stores ||--o{ promotions : "store_id"
    user ||--o{ stock_alerts : "user_id"
    catalog_items ||--o{ stock_alerts : "catalog_item_id"
    stores ||--o{ stock_alerts : "store_id"

    catalog_categories {
        uuid id PK
        uuid store_id FK
        uuid parent_id "self-ref"
        text name
        text slug
        text category_type
        integer sort_order
        boolean is_active
    }
    catalog_items {
        uuid id PK
        uuid store_id FK
        uuid category_id FK
        text name
        text slug
        text item_type
        decimal base_price
        decimal mrp
        text sku
        boolean is_available
        boolean is_featured
        boolean is_combo
        jsonb combo_items
        double rating_average
    }
    product_variants {
        uuid id PK
        uuid catalog_item_id FK
        text name
        text sku
        decimal price
        decimal mrp
        jsonb attributes
        boolean is_available
    }
    food_item_details {
        uuid id PK
        uuid catalog_item_id FK "UK"
        integer preparation_time_minutes
        jsonb ingredients
        jsonb allergens
        boolean is_vegetarian
        boolean is_vegan
        text spice_level
        integer calories
    }
    inventory {
        uuid id PK
        uuid store_id FK
        uuid catalog_item_id FK
        uuid variant_id FK
        integer quantity_on_hand
        integer reserved_quantity
        integer low_stock_threshold
    }
    inventory_movements {
        uuid id PK
        uuid inventory_id FK
        integer delta
        text reason
        text reference_id
    }
    menus {
        uuid id PK
        uuid store_id FK
        text name
        text available_from
        text available_to
        boolean is_active
    }
    menu_items {
        uuid id PK
        uuid menu_id FK
        uuid catalog_item_id FK
        text section_name
        integer sort_order
    }
    modifier_groups {
        uuid id PK
        uuid catalog_item_id FK
        text name
        text selection_type "single|multiple"
        boolean is_required
        integer min_select
        integer max_select
    }
    modifier_options {
        uuid id PK
        uuid group_id FK
        text name
        decimal price_delta
        boolean is_vegetarian
        boolean is_available
        boolean is_default
    }
    product_images {
        uuid id PK
        uuid catalog_item_id FK
        text url
        text alt_text
        integer sort_order
    }
    offers {
        uuid id PK
        uuid store_id FK
        text scope "store|platform"
        text title
        text code
        text discount_type "percentage|flat"
        decimal discount_value
        decimal min_order_amount
        timestamp starts_at
        timestamp ends_at
        boolean is_active
    }
    promotions {
        uuid id PK
        uuid store_id FK
        text headline
        text body
        text banner_image_url
        boolean is_active
    }
    stock_alerts {
        uuid id PK
        text user_id FK
        uuid catalog_item_id FK
        uuid store_id FK
        timestamp notified_at
    }
```

---

## 8. Subscriptions, Channels & AllGo Pass (`subscriptions/index.ts` — 12 tables)

```mermaid
erDiagram
    customer_profiles ||--o{ customer_subscriptions : "customer_id"
    customer_subscriptions ||--o| subscription_preferences : "subscription_id"
    customer_subscriptions ||--o{ subscription_notifications : "subscription_id"
    customer_profiles ||--o{ customer_pass_subscriptions : "customer_id"
    merchant_accounts ||--o{ merchant_followers : "merchant_account_id"
    customer_profiles ||--o{ merchant_followers : "customer_id"
    merchant_accounts ||--o{ merchant_content : "merchant_account_id"
    merchant_accounts ||--o{ merchant_announcements : "merchant_account_id"
    merchant_plans ||--o{ merchant_plan_features : "plan_id"
    merchant_accounts ||--o{ merchant_plan_subscriptions : "merchant_account_id"
    merchant_plans ||--o{ merchant_plan_subscriptions : "plan_id"
    merchant_plan_subscriptions ||--o{ merchant_subscription_invoices : "subscription_id"
    merchant_subscription_invoices ||--o{ merchant_subscription_payments : "invoice_id"

    customer_subscriptions {
        uuid id PK
        uuid customer_id FK
        text target_type "brand|store|home_kitchen|seller"
        uuid target_id "poly"
        boolean is_active
    }
    subscription_preferences {
        uuid id PK
        uuid subscription_id FK "UK"
        boolean notify_new_products
        boolean notify_offers
        boolean notify_announcements
    }
    subscription_notifications {
        uuid id PK
        uuid subscription_id FK
        text title
        text body
        text event_type
        boolean is_read
    }
    customer_pass_subscriptions {
        uuid id PK
        uuid customer_id FK
        text plan_tier "allgo_plus|allgo_ultra"
        text billing_cycle "monthly|annual"
        decimal price_amount
        text currency
        text status
        timestamp current_period_start
        timestamp current_period_end
        boolean cancel_at_period_end
    }
    merchant_followers {
        uuid id PK
        uuid merchant_account_id FK
        uuid customer_id FK
    }
    merchant_content {
        uuid id PK
        uuid merchant_account_id FK
        text title
        text body
        jsonb media_urls
        boolean is_published
    }
    merchant_announcements {
        uuid id PK
        uuid merchant_account_id FK
        text headline
        text message
    }
    merchant_plans {
        uuid id PK
        text tier UK
        text name
        decimal monthly_price
        decimal annual_price
        integer max_stores
        integer max_staff
        integer max_products
        integer max_monthly_orders
    }
    merchant_plan_features {
        uuid id PK
        uuid plan_id FK
        text feature_key
        text feature_label
        boolean enabled
    }
    merchant_plan_subscriptions {
        uuid id PK
        uuid merchant_account_id FK
        uuid plan_id FK
        text billing_cycle
        text status
        timestamp current_period_start
        timestamp current_period_end
        boolean cancel_at_period_end
    }
    merchant_subscription_invoices {
        uuid id PK
        uuid subscription_id FK
        text invoice_number UK
        decimal amount
        text status
        timestamp due_date
        timestamp paid_at
    }
    merchant_subscription_payments {
        uuid id PK
        uuid invoice_id FK
        text provider
        text provider_transaction_id
        decimal amount
        text status
    }
```

---

## 9. Carts, Orders & Payments (`orders/index.ts` — 13 tables)

```mermaid
erDiagram
    customer_profiles ||--o{ shopping_carts : "customer_id"
    stores ||--o{ shopping_carts : "store_id"
    shopping_carts ||--o{ cart_items : "cart_id"
    catalog_items ||--o{ cart_items : "catalog_item_id"
    product_variants ||--o{ cart_items : "variant_id"

    customer_profiles ||--o{ order_bundles : "customer_id"
    customer_addresses ||--o{ order_bundles : "delivery_address_id"
    order_bundles ||--o{ orders : "bundle_id"
    customer_profiles ||--o{ orders : "customer_id"
    merchant_accounts ||--o{ orders : "merchant_account_id"
    stores ||--o{ orders : "store_id"
    customer_addresses ||--o{ orders : "delivery_address_id"

    orders ||--o{ order_items : "order_id"
    orders ||--o{ order_status_history : "order_id"
    orders ||--o{ order_payments : "order_id"
    order_payments ||--o{ payment_transactions : "order_payment_id"
    orders ||--o{ refunds : "order_id"
    order_payments ||--o{ refunds : "order_payment_id"
    offers ||--o{ offer_redemptions : "offer_id"
    orders ||--o{ offer_redemptions : "order_id"
    customer_profiles ||--o{ customer_reviews : "customer_id"
    stores ||--o{ customer_reviews : "store_id"
    orders ||--o| customer_reviews : "order_id"
    orders ||--o{ dish_ratings : "order_id"
    catalog_items ||--o{ dish_ratings : "catalog_item_id"
    customer_profiles ||--o{ customer_favorites : "customer_id"
    stores ||--o{ customer_favorites : "store_id"
    catalog_items ||--o{ customer_favorites : "catalog_item_id"

    shopping_carts {
        uuid id PK
        uuid customer_id FK
        uuid store_id FK
    }
    cart_items {
        uuid id PK
        uuid cart_id FK
        uuid catalog_item_id FK
        uuid variant_id FK
        integer quantity
        decimal unit_price
        jsonb selected_modifiers
        integer version
    }
    order_bundles {
        uuid id PK
        text bundle_number UK
        text idempotency_key UK
        uuid customer_id FK
        uuid delivery_address_id FK
        decimal subtotal
        decimal delivery_fee
        decimal platform_fee
        decimal tax_amount
        decimal discount_amount
        decimal total_amount
        text payment_method
        text payment_status
        text status
    }
    orders {
        uuid id PK
        text order_number UK
        text idempotency_key UK
        uuid customer_id FK
        uuid bundle_id FK
        uuid merchant_account_id FK
        uuid store_id FK
        uuid delivery_address_id FK
        text order_type "food|grocery|product|home_food"
        text status
        integer version
        text payment_status
        text payment_method
        decimal subtotal
        decimal delivery_fee
        decimal tax_amount
        decimal discount_amount
        decimal platform_commission
        decimal total_amount
    }
    order_items {
        uuid id PK
        uuid order_id FK
        uuid catalog_item_id FK
        uuid variant_id FK
        text item_name_snapshot
        integer quantity
        decimal unit_price
        decimal line_total
        jsonb selected_modifiers
    }
    order_status_history {
        uuid id PK
        uuid order_id FK
        text from_status
        text to_status
        text changed_by_user_id FK
        text reason
    }
    order_payments {
        uuid id PK
        uuid order_id FK
        text provider
        text payment_method
        decimal amount
        text status
        text idempotency_key UK
    }
    payment_transactions {
        uuid id PK
        uuid order_payment_id FK
        text provider
        text provider_transaction_id UK
        text transaction_type
        decimal amount
        text status
    }
    refunds {
        uuid id PK
        uuid order_id FK
        uuid order_payment_id FK
        decimal amount
        text reason
        text status
        text processed_by_user_id FK
    }
    offer_redemptions {
        uuid id PK
        uuid offer_id FK
        uuid customer_id FK
        uuid order_id FK
        decimal discount_amount
    }
    customer_reviews {
        uuid id PK
        uuid customer_id FK
        uuid store_id FK
        uuid order_id FK "UK"
        integer rating
        integer packaging_rating
        integer delivery_rating
        jsonb feedback_tags
        text comment
    }
    dish_ratings {
        uuid id PK
        uuid order_id FK
        uuid catalog_item_id FK
        uuid customer_id FK
        integer rating
        text comment
    }
    customer_favorites {
        uuid id PK
        uuid customer_id FK
        uuid store_id FK
        uuid catalog_item_id FK
    }
```

---

## 10. Mobility Partners / Drivers (`partners/index.ts` — 10 tables)

```mermaid
erDiagram
    user ||--o| mobility_partner_profiles : "user_id"
    user ||--o{ mobility_partner_profiles : "verified_by"
    mobility_partner_profiles ||--o{ partner_service_capabilities : "partner_id"
    mobility_partner_profiles ||--o{ partner_documents : "partner_id"
    mobility_partner_profiles ||--o{ partner_vehicles : "partner_id"
    partner_vehicles ||--o{ partner_vehicle_documents : "vehicle_id"
    mobility_partner_profiles ||--o| partner_availability : "partner_id"
    mobility_partner_profiles ||--o{ partner_location_updates : "partner_id"
    mobility_partner_profiles ||--o{ partner_earnings : "partner_id"
    mobility_partner_profiles ||--o{ partner_payouts : "partner_id"
    mobility_partner_profiles ||--o{ partner_ratings : "partner_id"

    mobility_partner_profiles {
        uuid id PK
        text user_id FK "UK"
        text full_name
        text profile_image_url
        text city
        double service_latitude
        double service_longitude
        double service_radius_km
        text verification_status
        text status
        integer max_concurrent_deliveries
        double rating_average
        text verified_by FK
    }
    partner_service_capabilities {
        uuid id PK
        uuid partner_id FK
        text capability "delivery|ride|parcel|laundry"
        boolean is_approved
        boolean is_enabled
    }
    partner_documents {
        uuid id PK
        uuid partner_id FK
        text document_type "driving_license|national_id|police_clearance"
        text document_number
        text document_url
        text status
        text reviewed_by FK
    }
    partner_vehicles {
        uuid id PK
        uuid partner_id FK
        text vehicle_type
        text make
        text model
        text registration_number UK
        text color
        text verification_status
        boolean is_active
    }
    partner_vehicle_documents {
        uuid id PK
        uuid vehicle_id FK
        text document_type "rc|insurance|permit|vehicle_photo"
        text document_url
        text status
    }
    partner_availability {
        uuid id PK
        uuid partner_id FK "UK"
        boolean is_online
        text active_capability
        double current_latitude
        double current_longitude
        timestamp last_heartbeat_at
    }
    partner_location_updates {
        uuid id PK
        uuid partner_id FK
        double latitude
        double longitude
        double heading
        double speed_kmh
        text active_job_type "poly"
        uuid active_job_id "poly"
        timestamp recorded_at
    }
    partner_earnings {
        uuid id PK
        uuid partner_id FK
        text source_type "delivery|ride|bonus"
        uuid source_id "poly"
        decimal gross_amount
        decimal platform_commission
        decimal net_amount
        text status
    }
    partner_payouts {
        uuid id PK
        uuid partner_id FK
        decimal amount
        text status
        text reference_number
        text processed_by FK
        timestamp processed_at
    }
    partner_ratings {
        uuid id PK
        uuid partner_id FK
        text source_type "delivery|ride"
        uuid source_id "poly"
        integer rating
        text feedback
    }
```

---

## 11. Deliveries & Parcels (`deliveries/index.ts` — 5 tables)

```mermaid
erDiagram
    orders ||--o| delivery_jobs : "order_id"
    order_bundles ||--o| delivery_jobs : "bundle_id"
    mobility_partner_profiles ||--o{ delivery_jobs : "partner_id"
    customer_profiles ||--o{ delivery_jobs : "customer_id"
    delivery_jobs ||--o{ delivery_assignments : "delivery_job_id"
    mobility_partner_profiles ||--o{ delivery_assignments : "partner_id"
    delivery_jobs ||--o{ delivery_tracking_events : "delivery_job_id"
    delivery_jobs ||--o| delivery_proofs : "delivery_job_id"
    delivery_jobs ||--o{ delivery_stops : "delivery_job_id"
    orders ||--o{ delivery_stops : "order_id"
    stores ||--o{ delivery_stops : "store_id"

    delivery_jobs {
        uuid id PK
        uuid order_id FK "UK"
        uuid bundle_id FK "UK"
        uuid partner_id FK
        uuid customer_id FK
        text status
        double pickup_latitude
        double pickup_longitude
        double dropoff_latitude
        double dropoff_longitude
        double estimated_distance_km
        decimal fee_amount
        decimal payout_amount
        text payment_method
        text payment_status
        text idempotency_key UK
        text public_tracking_token UK
        boolean ride_handoff_eligible
        decimal weight_kg
        text goods_category
        decimal declared_value
        text rto_status
    }
    delivery_assignments {
        uuid id PK
        uuid delivery_job_id FK
        uuid partner_id FK
        text status "offered|accepted|declined|expired"
        timestamp responded_at
    }
    delivery_tracking_events {
        uuid id PK
        uuid delivery_job_id FK
        text status
        double latitude
        double longitude
        text note
    }
    delivery_proofs {
        uuid id PK
        uuid delivery_job_id FK "UK"
        text photo_url
        text recipient_name
        text otp_verified
        text notes
    }
    delivery_stops {
        uuid id PK
        uuid delivery_job_id FK
        uuid order_id FK
        uuid store_id FK
        text stop_type "pickup|dropoff"
        integer sequence
        text address_label
        double latitude
        double longitude
        text status
    }
```

---

## 12. Rides (`rides/index.ts` — 12 tables)

```mermaid
erDiagram
    customer_profiles ||--o{ ride_requests : "customer_id"
    ride_categories ||--o{ ride_requests : "category_id"
    delivery_jobs ||--o{ ride_requests : "source_delivery_job_id"
    mobility_partner_profiles ||--o{ ride_requests : "preferred_partner_id"
    ride_categories ||--o{ ride_quotes : "category_id"
    customer_profiles ||--o{ ride_quotes : "customer_id"
    ride_requests ||--o{ ride_assignments : "ride_request_id"
    mobility_partner_profiles ||--o{ ride_assignments : "partner_id"
    ride_requests ||--o{ ride_waypoints : "ride_request_id"
    ride_requests ||--o{ ride_cancellations : "ride_request_id"
    ride_requests ||--o| ride_trips : "ride_request_id"
    ride_trips ||--o{ ride_status_history : "ride_trip_id"
    ride_trips ||--o| ride_fares : "ride_trip_id"
    ride_trips ||--o{ ride_payments : "ride_trip_id"
    ride_trips ||--o{ ride_safety_events : "ride_trip_id"
    ride_trips ||--o{ ride_lost_items : "trip_id"
    customer_profiles ||--o{ ride_lost_items : "customer_id"

    ride_categories {
        uuid id PK
        text code UK
        text name
        text vehicle_type
        decimal base_fare
        decimal per_km_rate
        decimal per_minute_rate
        decimal minimum_fare
        decimal platform_commission_percent
        boolean is_active
    }
    ride_requests {
        uuid id PK
        text idempotency_key UK
        uuid customer_id FK
        uuid category_id FK
        uuid source_delivery_job_id FK
        uuid preferred_partner_id FK
        text pickup_address
        text dropoff_address
        double estimated_distance_km
        decimal estimated_fare
        decimal surge_multiplier
        text payment_method
        text status
    }
    ride_quotes {
        uuid id PK
        uuid customer_id FK
        uuid category_id FK
        double distance_km
        integer estimated_duration_min
        decimal total_fare
        timestamp expires_at
    }
    ride_assignments {
        uuid id PK
        uuid ride_request_id FK
        uuid partner_id FK
        text status
        timestamp responded_at
    }
    ride_waypoints {
        uuid id PK
        uuid ride_request_id FK
        integer sequence
        text address
        double latitude
        double longitude
        timestamp arrived_at
    }
    ride_cancellations {
        uuid id PK
        uuid ride_request_id FK
        text cancelled_by_role
        text reason
        decimal cancellation_fee
    }
    ride_trips {
        uuid id PK
        uuid ride_request_id FK "UK"
        uuid customer_id FK
        uuid partner_id FK
        uuid category_id FK
        text status
        text start_pin
        text share_token UK
        decimal final_fare
        integer rating
        jsonb feedback_tags
    }
    ride_status_history {
        uuid id PK
        uuid ride_trip_id FK
        text from_status
        text to_status
        text changed_by_user_id FK
    }
    ride_fares {
        uuid id PK
        uuid ride_trip_id FK "UK"
        decimal base_fare
        decimal distance_fare
        decimal time_fare
        decimal surge_fare
        decimal toll_fee
        decimal tip_amount
        decimal platform_commission
        decimal partner_earnings
        decimal total_fare
    }
    ride_payments {
        uuid id PK
        uuid ride_trip_id FK
        text payment_method
        decimal amount
        text status
        text provider_transaction_id
    }
    ride_safety_events {
        uuid id PK
        uuid ride_trip_id FK
        text reported_by_user_id FK
        text event_type "sos|route_deviation|support_alert"
        double latitude
        double longitude
        text status
    }
    ride_lost_items {
        uuid id PK
        uuid trip_id FK
        uuid customer_id FK
        text category
        text description
        jsonb photo_urls
        text status
    }
```

---

## 13. Laundry (`laundry/index.ts` — 4 tables)

```mermaid
erDiagram
    stores ||--o{ laundry_services : "store_id"
    customer_profiles ||--o{ laundry_bookings : "customer_id"
    stores ||--o{ laundry_bookings : "store_id"
    mobility_partner_profiles ||--o{ laundry_bookings : "pickup_partner_id"
    mobility_partner_profiles ||--o{ laundry_bookings : "delivery_partner_id"
    laundry_bookings ||--o{ laundry_booking_items : "booking_id"
    laundry_services ||--o{ laundry_booking_items : "service_id"
    laundry_bookings ||--o{ laundry_claims : "booking_id"
    customer_profiles ||--o{ laundry_claims : "customer_id"

    laundry_services {
        uuid id PK
        uuid store_id FK
        text name
        text category
        text unit_type "piece|kg|pair"
        numeric price
        text image_url
        integer estimated_hours
        boolean is_available
    }
    laundry_bookings {
        uuid id PK
        uuid customer_id FK
        uuid store_id FK
        uuid pickup_partner_id FK
        uuid delivery_partner_id FK
        text status
        text processing_stage "washing|ironing|ready"
        text pickup_date
        text pickup_slot
        text delivery_date
        text delivery_slot
        numeric subtotal_amount
        numeric delivery_fee
        numeric total_amount
        numeric actual_weight_kg
        numeric adjusted_total_amount
        text intake_approval_status
        text payment_method
        text payment_status
        integer rating
    }
    laundry_booking_items {
        uuid id PK
        uuid booking_id FK
        uuid service_id FK
        text service_name
        integer quantity
        numeric unit_price
        numeric line_total
    }
    laundry_claims {
        uuid id PK
        uuid booking_id FK
        uuid customer_id FK
        jsonb reasons
        text note
        jsonb photo_urls
        text status
    }
```

---

## 14. Compliance, Unified Activity & Settlements (`compliance/index.ts` — 12 tables)

```mermaid
erDiagram
    customer_profiles ||--o{ customer_activity : "activity"
    orders ||--o{ stock_reservations : "reserves"
    inventory ||--o{ stock_reservations : "held_stock"
    customer_profiles ||--o{ payments : "payments"
    mobility_partner_profiles ||--o| partner_personal : "personal_kyc"
    merchant_accounts ||--o| merchant_legal : "legal_kyc"
    mobility_partner_profiles ||--o{ partner_active_jobs : "active_work"
    merchant_accounts ||--o{ merchant_payouts : "payouts"
    orders ||--o| merchant_earnings : "earnings"
    merchant_accounts ||--o{ merchant_earnings : "earns"
    merchant_payouts ||--o{ merchant_earnings : "settled_in"

    customer_activity {
        uuid customer_id FK
        text activity_type "PK order|ride|parcel|laundry"
        uuid source_id PK
        text status
        text title
        bigint amount_paise
        timestamptz created_at
    }
    stock_reservations {
        uuid order_id PK "FK"
        uuid inventory_id PK "FK"
        integer quantity
        text status "held|used|released"
        timestamptz expires_at
    }
    payments {
        uuid id PK
        uuid customer_id FK
        text purpose_type "laundry|pass|wallet_topup"
        uuid purpose_id "poly"
        text provider
        text provider_txn_id
        bigint amount_paise
        text status
        text idempotency_key UK
    }
    partner_personal {
        uuid partner_id PK "FK"
        date date_of_birth
        text gender
        text alternate_phone
        jsonb current_address
        jsonb permanent_address
        text emergency_name
        text emergency_phone
        text blood_group
        text nominee_name
        text eshram_uan UK
        timestamptz joined_at
        timestamptz exited_at
    }
    merchant_legal {
        uuid merchant_account_id PK "FK"
        text legal_name
        text constitution
        jsonb registered_address
        text owner_name
        text owner_phone
        text owner_email
        integer commission_bps
        text agreement_version
        timestamptz agreement_accepted_at
    }
    payout_accounts {
        uuid id PK
        text owner_type "merchant|partner"
        uuid owner_id "poly"
        text holder_name
        text ifsc
        text account_last4
        text upi_id
        text provider_account_ref
        timestamptz verified_at
        boolean is_active
    }
    kyc_documents {
        uuid id PK
        text subject_type "merchant|store|partner|vehicle"
        uuid subject_id "poly"
        text doc_type "aadhaar_result_only CHECK"
        bytea number_encrypted
        text number_last4
        text file_key
        text verify_method
        text verify_ref
        text status "uploaded|verified|rejected|expired"
        date valid_until
        text verified_by
        timestamptz verified_at
    }
    kyc_requirements {
        text subject_type PK
        text service PK
        text doc_type PK
        boolean motor_only
    }
    consents {
        uuid id PK
        text user_id
        text purpose
        text notice_version
        timestamptz given_at
        timestamptz withdrawn_at
    }
    partner_active_jobs {
        text job_type PK "delivery|parcel|laundry|ride"
        uuid job_id PK
        uuid partner_id FK
        timestamptz claimed_at
    }
    merchant_payouts {
        uuid id PK
        uuid merchant_account_id FK
        bigint amount_paise
        text status
        text reference_number UK
    }
    merchant_earnings {
        uuid order_id PK "FK"
        uuid merchant_account_id FK
        bigint gross_paise
        bigint commission_paise
        bigint tax_paise
        bigint net_paise
        uuid payout_id FK
    }
```
