-- v7.28: Fast customer order-scoped rider GPS lookup index + daily 3-day retention prune (zero DB bloat)

CREATE INDEX IF NOT EXISTS idx_rider_locations_order_recorded
  ON public.rider_locations (order_id, recorded_at DESC)
  WHERE order_id IS NOT NULL;

DO $outer$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'dumri-prune-rider-locations-daily') THEN
    PERFORM cron.unschedule('dumri-prune-rider-locations-daily');
  END IF;

  PERFORM cron.schedule(
    'dumri-prune-rider-locations-daily',
    '15 20 * * *',
    $job$DELETE FROM public.rider_locations WHERE recorded_at < now() - interval '3 days';$job$
  );
END $outer$;
