CREATE OR REPLACE FUNCTION public.fn_review_sync_rating()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_target review_target;
  v_id     BIGINT;
  v_avg    NUMERIC(3,2);
  v_cnt    INT;
BEGIN
  v_target := COALESCE(NEW.target_type, OLD.target_type);
  v_id     := COALESCE(NEW.target_id,   OLD.target_id);

  SELECT ROUND(AVG(rating)::NUMERIC, 2), COUNT(*)
    INTO v_avg, v_cnt
  FROM reviews
  WHERE target_type = v_target AND target_id = v_id AND is_hidden = false;

  IF v_target = 'rider' THEN
    UPDATE rider_profiles
       SET rating_avg = COALESCE(v_avg, 5.00), rating_count = COALESCE(v_cnt, 0)
     WHERE user_id = v_id;
  ELSE
    UPDATE merchant_profiles
       SET rating_avg = COALESCE(v_avg, 5.00), rating_count = COALESCE(v_cnt, 0)
     WHERE user_id = v_id;
  END IF;

  RETURN NULL;
END; $function$
;
