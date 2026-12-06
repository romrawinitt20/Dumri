CREATE OR REPLACE FUNCTION public.fn_admin_pending()
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, role user_role, created_at timestamp with time zone, title text, info text, bank text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('users.verify');
  RETURN QUERY
  SELECT u.id, u.full_name, u.phone, u.role, u.created_at,
    COALESCE(m.shop_name, u.full_name)::text,
    CASE WHEN u.role='merchant'
      THEN 'หมวด: ' || COALESCE(m.category,'-') || ' · ' || COALESCE(m.address_text,'-')
      ELSE 'บัตร ' || COALESCE(r.id_card,'-') || ' · ' || COALESCE(r.vehicle_type,'-')
           || ' ' || COALESCE(r.vehicle_plate,'-') || ' · โซน ' || COALESCE(r.zone,'-')
    END::text,
    (COALESCE(m.bank_name, r.bank_name,'-') || ' ' ||
     COALESCE(m.bank_account, r.bank_account,'-'))::text
  FROM public.users u
  LEFT JOIN public.merchant_profiles m ON m.user_id = u.id
  LEFT JOIN public.rider_profiles r ON r.user_id = u.id
  WHERE u.status = 'pending' AND u.role IN ('merchant','rider')
  ORDER BY u.created_at ASC;
END;
$function$
;
