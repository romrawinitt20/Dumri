CREATE OR REPLACE FUNCTION public.fn_merchant_set_open(p_is_open boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id bigint;
  v_verified boolean;
begin
  if auth.uid() is null then
    raise exception 'กรุณาเข้าสู่ระบบ';
  end if;
  if public.fn_my_role() <> 'merchant'::public.user_role then
    raise exception 'เฉพาะบัญชีร้านค้าเท่านั้นที่เปลี่ยนสถานะร้านได้';
  end if;
  v_user_id := public.fn_my_user_id();
  if v_user_id is null then
    raise exception 'ไม่พบบัญชีผู้ใช้';
  end if;
  if not exists (
    select 1 from public.users u
    where u.id = v_user_id and u.status = 'active'::public.user_status
  ) then
    raise exception 'บัญชีร้านค้ายังไม่ได้รับอนุมัติหรือไม่ได้เปิดใช้งาน';
  end if;
  select m.is_verified into v_verified
  from public.merchant_profiles m where m.user_id = v_user_id;
  if coalesce(v_verified, false) = false then
    raise exception 'ร้านค้ายังไม่ได้รับการอนุมัติ';
  end if;
  update public.merchant_profiles
  set is_open = p_is_open
  where user_id = v_user_id;
  if not found then
    raise exception 'ไม่พบข้อมูลร้านค้า';
  end if;
  return p_is_open;
end;
$function$
;
