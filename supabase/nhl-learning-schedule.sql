select cron.schedule('gamewire-settle-nhl-simulations', '10 * * * *', $job$
  select net.http_post(
    url := replace((select decrypted_secret from vault.decrypted_secrets where name = 'gamewire-poll-url'), '/poll-live-games', '/nhl-preview'),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-gamewire-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'gamewire-poll-secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000
  );
$job$);