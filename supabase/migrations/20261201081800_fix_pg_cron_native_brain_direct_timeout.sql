-- Route hourly 24/7 autonomous cycle directly to dumri-autonomous-hq (Supabase Native Brain)
-- and increase pg_net timeout from 5000ms default to 30000ms across all 3 cron jobs so cold starts never time out.
DO $$
DECLARE
  v_jobid bigint;
BEGIN
  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'dumri-autonomous-enterprise-24x7' LIMIT 1;
  IF v_jobid IS NOT NULL THEN
    PERFORM cron.alter_job(
      job_id := v_jobid,
      schedule := '0 * * * *',
      command := $cmd$
        SELECT net.http_post(
          url := 'https://yenzejmpdxbocgqpvogu.supabase.co/functions/v1/dumri-autonomous-hq',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-dumri-cron-key', COALESCE((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dumri_cron_key' LIMIT 1), '')
          ),
          body := jsonb_build_object('action', 'autonomous_cycle', 'trigger', 'pg_cron_hourly_native'),
          timeout_milliseconds := 30000
        );
      $cmd$
    );
  END IF;

  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'dumri-cfo-daily-earnings-0600-bkk' LIMIT 1;
  IF v_jobid IS NOT NULL THEN
    PERFORM cron.alter_job(
      job_id := v_jobid,
      command := $cmd$
        SELECT net.http_post(
          url := 'https://yenzejmpdxbocgqpvogu.supabase.co/functions/v1/dumri-cfo-daily-email',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-dumri-cron-key', COALESCE((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dumri_cron_key' LIMIT 1), '')
          ),
          body := jsonb_build_object('action', 'run_daily_earnings_dispatch', 'trigger', 'pg_cron_0600_bkk'),
          timeout_milliseconds := 30000
        );
      $cmd$
    );
  END IF;

  SELECT jobid INTO v_jobid FROM cron.job WHERE jobname = 'dumri-ceo-morning-kpi-0700-bkk' LIMIT 1;
  IF v_jobid IS NOT NULL THEN
    PERFORM cron.alter_job(
      job_id := v_jobid,
      command := $cmd$
        SELECT net.http_post(
          url := 'https://yenzejmpdxbocgqpvogu.supabase.co/functions/v1/dumri-cfo-daily-email',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-dumri-cron-key', COALESCE((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dumri_cron_key' LIMIT 1), '')
          ),
          body := jsonb_build_object('action', 'run_ceo_morning_brief', 'trigger', 'pg_cron_0700_bkk'),
          timeout_milliseconds := 30000
        );
      $cmd$
    );
  END IF;
END $$;
