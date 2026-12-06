-- Option A Free-Tier AI Quota Protection:
-- Reduce background autonomous enterprise cron from every 15 minutes (96 runs/day)
-- to once per hour (24 runs/day) so free Gemini quota is preserved for live CEO commands.
DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  SELECT jobid INTO v_job_id
  FROM cron.job
  WHERE jobname = 'dumri-autonomous-enterprise-24x7'
  LIMIT 1;

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.alter_job(
      job_id => v_job_id,
      schedule => '0 * * * *'
    );
  END IF;
END $$;
