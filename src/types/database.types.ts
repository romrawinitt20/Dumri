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
  | 'delivered'
  | 'cancelled';
export type PaymentMethod = 'cash' | 'transfer' | 'promptpay' | 'card';
export type PaymentStatus = 'unpaid' | 'paid' | 'refunded' | 'failed';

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
  storefront_image_url?: string | null;
};

export type MerchantProfileChangeRequest = {
  id: string;
  merchant_id: number;
  shop_name: string;
  current_data: {
    owner_name: string;
    phone: string;
    bank_name: string;
    bank_account: string;
    bank_account_name?: string;
  };
  requested_data: {
    owner_name: string;
    phone: string;
    bank_name: string;
    bank_account: string;
    bank_account_name?: string;
    reason?: string;
    supporting_photo_url?: string | null;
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
};

export type RiderProfileChangeRequest = {
  id: string;
  rider_id: number;
  rider_name: string;
  current_data: {
    full_name: string;
    phone: string;
    national_id?: string | null;
    license_no?: string | null;
    vehicle_plate: string;
    vehicle_type: string;
    vehicle_model?: string | null;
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
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  is_available: boolean;
  sort_order: number;
  option_group_ids?: number[];
  options?: MenuItemOption[];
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
};
