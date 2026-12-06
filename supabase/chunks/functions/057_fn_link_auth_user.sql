CREATE OR REPLACE FUNCTION public.fn_link_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.users
     SET auth_uid = NEW.id
   WHERE auth_uid IS NULL
     AND lower(email) = lower(NEW.email);
  RETURN NEW;
END; $function$
;
