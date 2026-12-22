export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type AppRole = 'customer' | 'merchant' | 'rider' | 'admin';
export type UserStatus = 'pending' | 'active' | 'suspended' | 'banned' | 'rejected' | 'needs_revision' | 'disqualified';
export type OrderStatus =
  | 'pending_payment'
  | 'placed'
  | 'merchant_accepted'
  | 'merchant_rejected'
  | 'preparing'
  | 'ready_for_pickup'
  | 'rider_assigned'
  | 'picked_up'
  | 'delivering'
  | 'arriving'
  | 'delivered'
  | 'cancelled';
export type PaymentMethod = 'cash' | 'transfer' | 'promptpay' | 'card';
export type PaymentStatus = 'unpaid' | 'pending_verify' | 'paid' | 'refunded' | 'failed';

export type UserProfile = {
  id: number;
  auth_uid: string | null;
  phone: string;
  full_name: string;
  email: string | null;
  role: AppRole;
  status: UserStatus;
  avatar_url: string | null;
  created_at: string;
  rejection_reason?: string | null;
};

export type MerchantProfile = {
  user_id: number;
  shop_name: string;
  shop_slug: string;
  category: string | null;
  description: string | null;
  phone: string;
  address_text: string;
  lat: number;
  lng: number;
  zone_id: number | null;
  gp_tier_id: number | null;
  cover_url: string | null;
  banner_url?: string | null;
  is_open: boolean;
  is_verified: boolean;
  prep_time_min: number;
  rating_avg: number;
  rating_count: number;
  bank_name: string | null;
  bank_account: string | null;
  bank_account_name?: string | null;
  business_type?: 'food' | 'laundry';
  storefront_image_url?: string | null;
  id_card_photo_url?: string | null;
  passbook_photo_url?: string | null;
  national_id?: string | null;
  vat_enabled?: boolean;
  vat_rate?: number;
  vat_mode?: 'exclusive' | 'inclusive';
  tax_id?: string | null;
  tax_registered_name?: string | null;
  tax_branch_code?: string | null;
  report_email?: string | null;
  daily_email_enabled?: boolean;
};

export type MerchantProfileChangeRequest = {
  id: string;
  merchant_id: number;
  shop_name: string;
  zone_id?: number | null;
  address_text?: string | null;
  province_name?: string | null;
  district_name?: string | null;
  current_data: {
    owner_name: string;
    phone: string;
    bank_name: string;
    bank_account: string;
    bank_account_name?: string;
    address_text?: string;
    lat?: number;
    lng?: number;
    location_landmark?: string;
  };
  requested_data: {
    owner_name: string;
    phone: string;
    bank_name: string;
    bank_account: string;
    bank_account_name?: string;
    address_text?: string;
    lat?: number;
    lng?: number;
    location_landmark?: string;
    reason?: string;
    supporting_photo_url?: string | null;
    storefront_photo_url?: string | null;
  };
  status: 'pending' | 'approved' | 'rejected';
  rejection_reason?: string;
  created_at: string;
  reviewed_at?: string;
  reviewed_by?: string;
};

export type RiderProfile = {
  user_id: number;
  national_id: string;
  license_no: string | null;
  vehicle_plate: string;
  vehicle_type: string;
  vehicle_model?: string | null;
  active_vehicle_type?: 'motorcycle' | 'car';
  motorcycle_plate?: string | null;
  motorcycle_model?: string | null;
  motorcycle_photo_url?: string | null;
  motorcycle_license_no?: string | null;
  motorcycle_license_photo_url?: string | null;
  car_plate?: string | null;
  car_model?: string | null;
  car_photo_url?: string | null;
  car_license_no?: string | null;
  car_license_photo_url?: string | null;
  bank_name: string | null;
  bank_account: string | null;
  bank_account_name?: string | null;
  zone_id: number | null;
  zone?: string | null;
  is_online: boolean;
  is_verified: boolean;
  rating_avg: number;
  rating_count: number;
  completed_jobs: number;
  total_earned: number;
  vehicle_photo_url?: string | null;
  id_card_photo_url?: string | null;
  driver_license_photo_url?: string | null;
  passbook_photo_url?: string | null;
  id_card_token?: string | null;
  driver_license_token?: string | null;
  license_expiry_date?: string | null;
  id_card_expiry_date?: string | null;
  report_email?: string | null;
  daily_email_enabled?: boolean;
};

export type RiderProfileChangeRequest = {
  id: string;
  rider_id: number;
  rider_name: string;
  zone_id?: number | null;
  zone?: string | null;
  current_data: {
    full_name: string;
    phone: string;
    national_id?: string | null;
    license_no?: string | null;
    vehicle_plate: string;
    vehicle_type: string;
    vehicle_model?: string | null;
    motorcycle_plate?: string | null;
    motorcycle_model?: string | null;
    motorcycle_license_no?: string | null;
    car_plate?: string | null;
    car_model?: string | null;
    car_license_no?: string | null;
    bank_name: string;
    bank_account: string;
    bank_account_name?: string | null;
    driver_license_photo_url?: string | null;
    vehicle_photo_url?: string | null;
  };
  requested_data: {
    full_name: string;
    phone: string;
    national_id?: string | null;
    license_no?: string | null;
    vehicle_plate: string;
    vehicle_type: string;
    vehicle_model?: string | null;
    motorcycle_plate?: string | null;
    motorcycle_model?: string | null;
    motorcycle_license_no?: string | null;
    motorcycle_photo_url?: string | null;
    car_plate?: string | null;
    car_model?: string | null;
    car_license_no?: string | null;
    car_photo_url?: string | null;
    bank_name: string;
    bank_account: string;
    bank_account_name?: string | null;
    reason?: string;
    driver_license_photo_url?: string | null;
    vehicle_photo_url?: string | null;
    supporting_photo_url?: string | null;
  };
  status: 'pending' | 'approved' | 'rejected';
  rejection_reason?: string;
  created_at: string;
  reviewed_at?: string;
  reviewed_by?: string;
};

export type MenuItemOption = {
  id: number;
  name: string;
  extra_price: number;
};

export type MenuItemOptionGroup = {
  id: number;
  name: string;
  is_required: boolean;
  min_select: number;
  max_select: number;
  options: MenuItemOption[];
};

export type StoreOptionGroup = {
  id: number;
  merchant_id: number;
  name: string;
  is_required: boolean;
  min_select: number;
  max_select: number;
  options: MenuItemOption[];
};

export type MenuItem = {
  id: number;
  merchant_id: number;
  category_id: number | null;
  category_name?: string | null;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  is_available: boolean;
  track_stock?: boolean;
  stock_quantity?: number | null;
  sort_order: number;
  option_group_ids?: number[];
  option_groups?: MenuItemOptionGroup[];
  options?: MenuItemOption[];
  original_price?: number;
  discounted_price?: number;
  promotion_label?: string;
};

export type PromoDiscountUnit = 'baht' | 'percent';

export type PromotionType =
  | 'min_spend_discount'
  | 'item_special_price'
  | 'percent_discount'
  | 'fixed_discount'
  | 'buy_x_get_free';

export type StorePromotion = {
  id: number;
  merchant_id: number;
  title: string;
  description: string;
  promo_type: PromotionType;
  discount_value: number;
  discount_unit?: PromoDiscountUnit;
  min_order_amount: number;
  promo_code?: string;
  target_menu_ids?: number[];
  free_item_name?: string;
  is_active: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  view_count?: number;
  unique_viewer_count?: number;
  order_used_count?: number;
  created_at: string;
  updated_at?: string;
};

export type OptionGroup = {
  id: number;
  item_id: number;
  name: string;
  is_required: boolean;
  min_select: number;
  max_select: number;
};

export type OptionItem = {
  id: number;
  group_id: number;
  name: string;
  extra_price: number;
};

export type CartItem = {
  item: MenuItem;
  quantity: number;
  selectedOptions: OptionItem[];
  note?: string;
  lineTotal: number;
};

export type Order = {
  id: number;
  order_no: string | null;
  customer_id: number;
  merchant_id: number;
  rider_id: number | null;
  status: OrderStatus;
  pickup_lat: number;
  pickup_lng: number;
  pickup_address: string;
  drop_lat: number;
  drop_lng: number;
  drop_address: string;
  drop_detail: string | null;
  contact_phone: string | null;
  distance_km: number;
  delivery_fee: number;
  subtotal: number;
  platform_fee: number;
  total_amount: number;
  gp_percent: number;
  gp_amount: number;
  merchant_payout: number;
  rider_payout: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  placed_at: string;
  note: string | null;
  delivery_mode?: 'delivery' | 'pickup' | null;
  pickup_photo_url?: string | null;
  delivery_photo_url?: string | null;
};

export type AdminSubRole = 'super_admin' | 'area_supervisor' | 'verifier' | 'support' | 'investor';

export type AdminScopeMode = 'all' | 'province' | 'districts';

export type AdminCapability =
  | 'view_overview'
  | 'verify_entities'
  | 'verify_payments'
  | 'handle_complaints'
  | 'approve_withdrawals'
  | 'view_ledger'
  | 'manage_admins'
  | 'manage_area_admins'
  | 'view_investor_portal'
  | 'view_app_usage';

export type AdminAreaScope = {
  mode: AdminScopeMode;
  province_code: string | null;
  province_name: string | null;
  province_codes: string[];
  province_names: string[];
  district_codes: string[];
  district_names: string[];
  zone_ids: number[];
};

export type SuperAdminZoneFilter =
  | {
      mode: 'all';
      label: string;
    }
  | {
      mode: 'province';
      province_code: string;
      province_name: string;
      label: string;
    }
  | {
      mode: 'district';
      province_code: string;
      province_name: string;
      district_code: string;
      district_name: string;
      zone_id?: number | null;
      label: string;
    };

export type AdminPermissionFlags = {
  all?: boolean;
  'users.verify'?: boolean;
  'payments.verify'?: boolean;
  'complaints.manage'?: boolean;
  'orders.view'?: boolean;
  'orders.cancel'?: boolean;
  'refunds.view'?: boolean;
  'refunds.resolve'?: boolean;
  'finance.read'?: boolean;
  'withdrawals.approve'?: boolean;
  'admins.manage'?: boolean;
  'admins.manage_area'?: boolean;
  'investor.read'?: boolean;
  'usage.read'?: boolean;
};

export type AdminAccountRecord = {
  user_id: number;
  full_name: string;
  phone: string;
  email: string;
  password?: string;
  sub_role: AdminSubRole;
  admin_level: 'owner' | 'staff';
  permissions: AdminPermissionFlags;
  area_scope: AdminAreaScope;
  is_active: boolean;
  account_status: UserStatus;
  created_by_id?: number;
  created_by_name?: string;
  created_at: string;
  updated_at: string;
};

export type AdminAccessAuditAction =
  | 'ADMIN_GRANTED'
  | 'ADMIN_PERMISSIONS_UPDATED'
  | 'ADMIN_REVOKED'
  | 'ADMIN_DELETED'
  | 'PAYOUT_BANK_UPDATED';

export type AdminAccessAuditEntry = {
  id: string;
  actor_id: number;
  actor_name: string;
  target_user_id: number;
  target_name: string;
  action: AdminAccessAuditAction;
  old_summary?: string | null;
  new_summary?: string | null;
  old_permissions?: Record<string, any> | null;
  new_permissions?: Record<string, any> | null;
  created_at: string;
};

export type OwnerPersonalBankConfig = {
  bank_name: string;
  account_number: string;
  account_holder_name: string;
  promptpay_id?: string;
  note?: string;
  updated_at: string;
  updated_by_name: string;
};

export type ComplaintCategory =
  | 'food_quality'
  | 'late_delivery'
  | 'wrong_order'
  | 'rider_behavior'
  | 'merchant_behavior'
  | 'payment'
  | 'app_bug'
  | 'other';

export type ComplaintStatus =
  | 'open'
  | 'in_progress'
  | 'resolved'
  | 'rejected'
  | 'closed';

export type ComplaintMessage = {
  id: string;
  complaint_id: number;
  sender_id: number;
  sender_name: string;
  sender_role: 'customer' | 'merchant' | 'rider' | 'admin';
  message: string;
  images?: string[];
  is_internal: boolean;
  created_at: string;
};

export type ComplaintTicket = {
  id: number;
  ticket_code: string;
  order_id?: number | null;
  order_no?: string | null;
  reporter_id: number;
  reporter_name: string;
  reporter_phone: string;
  reporter_role: 'customer' | 'merchant' | 'rider';
  against_id?: number | null;
  against_name?: string | null;
  against_phone?: string | null;
  against_role?: 'merchant' | 'rider' | 'customer' | null;
  merchant_id?: number | null;
  merchant_name?: string | null;
  merchant_phone?: string | null;
  rider_id?: number | null;
  rider_name?: string | null;
  rider_phone?: string | null;
  zone_id?: number | null;
  zone_name?: string | null;
  province_name?: string | null;
  district_name?: string | null;
  category: ComplaintCategory;
  subject: string;
  detail: string;
  images: string[];
  status: ComplaintStatus;
  priority: 1 | 2 | 3;
  assigned_to?: number | null;
  assigned_to_name?: string | null;
  resolution?: string | null;
  refund_amount: number;
  resolved_at?: string | null;
  created_at: string;
  updated_at: string;
  messages: ComplaintMessage[];
};
