CREATE OR REPLACE FUNCTION public.fn_create_rider_profile(p_national_id text, p_license_no text, p_vehicle_type text, p_vehicle_plate text, p_bank_name text, p_bank_account text, p_zone text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_uid bigint; v_role public.user_role; v_status public.user_status;
begin
  if auth.uid() is null then raise exception 'กรุณาเข้าสู่ระบบก่อน'; end if;
  v_uid := public.fn_my_user_id();
  select role,status into v_role,v_status from public.users where id=v_uid and auth_uid=auth.uid();
  if v_uid is null or v_role is distinct from 'rider'::public.user_role then raise exception 'ฟังก์ชันนี้ใช้ได้เฉพาะบัญชีไรเดอร์'; end if;
  if v_status in ('suspended'::public.user_status,'banned'::public.user_status) then raise exception 'บัญชีนี้ถูกระงับการใช้งาน'; end if;
  if exists(select 1 from public.rider_profiles where user_id=v_uid) then raise exception 'บัญชีนี้ส่งข้อมูลไรเดอร์แล้ว'; end if;
  if coalesce(p_national_id,'') !~ '^[0-9]{13}$' then raise exception 'กรุณากรอกเลขบัตรประชาชน 13 หลัก'; end if;
  if coalesce(length(trim(p_vehicle_type)),0)<2 or coalesce(length(trim(p_vehicle_plate)),0)<2 then raise exception 'กรุณากรอกประเภทรถและทะเบียนรถ'; end if;
  if coalesce(length(trim(p_bank_name)),0)<2 or coalesce(length(trim(p_bank_account)),0)<4 then raise exception 'กรุณากรอกธนาคารและเลขบัญชีรับเงิน'; end if;
  insert into public.rider_profiles(user_id,national_id,license_no,vehicle_type,vehicle_plate,bank_name,bank_account,zone,is_online,is_verified)
  values(v_uid,p_national_id,nullif(trim(p_license_no),''),trim(p_vehicle_type),trim(p_vehicle_plate),trim(p_bank_name),trim(p_bank_account),nullif(trim(p_zone),''),false,false);
end; $function$
;
