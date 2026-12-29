import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { array, numeric, object, text } from './gamewaire.ts';
import { archivedProjectionOvertimeEvidence, modelProjectedOvertime, previousNFLSimulationVersion, readableNFLSimulationVersions, nflSimulationRuns, nflSimulationVersion, readNFLGameSimulation, simulationBox, simulationGame } from './nflSimulation.ts';
import type { NFLGameSimulation } from './nflSimulation.ts';
import { advanceSimulation, prepareSimulation } from './nflSimulationSources.ts';
import type { SimulationCache, SimulationJob } from './nflSimulationSources.ts';
import { currentBotWeek, readBotWeek } from './gamewireBot.ts';
import { loadSimulationLearning } from './nflSimulationLearning.ts';
import { buildSimulationAccuracy, nflFireHits, settleTopProjectedTouchdown, type SimulationAccuracyGame } from './nflSimulationAccuracy.ts';
import type { SimulationAccuracyScope } from './nflSimulationAccuracy.ts';
import { applySimulationQBMatchup, confirmedSimulationMatchupChanged, confirmedSimulationQBs, simulationLockLead, simulationQBChoices } from './nflSimulationMatchup.ts';

const site = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const migration = 'NFL simulation storage is unavailable. Apply supabase/nfl-game-simulations.sql before enabling this endpoint.';
async function savedOvertimeFinal(admin: SupabaseClient, saved: NFLGameSimulation, now: number): Promise<NFLGameSimulation> {
  const pending = saved.scenarios.filter(scenario => !scenario.issue && scenario.home && scenario.away && scenario.overtime
    && !scenario.projectedOvertime && Math.round(scenario.home.score.mean) === Math.round(scenario.away.score.mean));
  if (!pending.length || !saved.forecastAt) return saved;
  try {
    const cacheKey = `nfl:simulation:ot-final:v1:${saved.eventId}:${saved.version}:${saved.forecastAt}`;
    const cachedFinal = await admin.from('gamewire_bot_cache').select('payload').eq('cache_key', cacheKey).maybeSingle();
    if (cachedFinal.error) throw new Error('Could not read the saved overtime continuation.');
    if (cachedFinal.data) {
      const cached = readNFLGameSimulation(cachedFinal.data.payload, saved.eventId, saved.kickoff,
        { home: pending[0].home!.id, away: pending[0].away!.id });
      const basis = (forecast: NFLGameSimulation) => JSON.stringify({ ...forecast,
        scenarios: forecast.scenarios.map(({ projectedOvertime: _overtime, ...scenario }) => scenario) });
      if (basis(cached) !== basis(saved)) throw new Error('A cached overtime continuation does not match the original saved forecast.');
      return cached;
    }
    const ids = [...new Set(pending.flatMap(scenario => [...scenario.overtime!.evidenceEvents.home, ...scenario.overtime!.evidenceEvents.away]))];
    const boxes: unknown[] = [];
    for (let start = 0; start < ids.length; start += 200) {
      const cached = await admin.from('gamewire_bot_cache').select('payload')
        .in('cache_key', ids.slice(start, start + 200).map(id => `nfl:simulation:box:v3:${id}`));
      if (cached.error) throw new Error('Could not read the original pregame overtime possessions.');
      boxes.push(...(cached.data ?? []).map(row => row.payload));
    }
    const source = now < Date.parse(saved.kickoff) ? 'pregame' : 'archive-extension';
    const result = { ...saved, scenarios: saved.scenarios.map(scenario => pending.includes(scenario)
      ? modelProjectedOvertime(scenario, archivedProjectionOvertimeEvidence(boxes, scenario, saved.forecastAt!),
        `${saved.version}:${saved.eventId}:${scenario.id}`, source) : scenario) };
    const updated = source === 'pregame'
      ? await admin.from('gamewire_game_forecasts').update({ payload: result })
        .eq('event_id', saved.eventId).eq('model_version', saved.version).eq('payload->>forecastAt', saved.forecastAt)
      : await admin.from('gamewire_bot_cache').upsert({ cache_key: cacheKey, payload: result,
        expires_at: new Date(now + 365 * 86400000).toISOString() });
    if (updated.error) throw new Error('Could not save the modeled overtime continuation.');
    return result;
  } catch (cause) {
    console.error('Saved simulation overtime continuation unavailable', saved.eventId, cause);
    return { ...saved, warnings: [...saved.warnings, `Modeled OT final unavailable: ${cause instanceof Error ? cause.message : 'Original pregame evidence could not be verified.'} No tied final or invented winner is substituted.`] };
  }
}
export async function loadNFLFireHits(admin: SupabaseClient, before: number, now = Date.now()) {
  const games: SimulationAccuracyGame[] = [];
  const seen = new Set<string>();
  const cutoff = new Date(Math.min(before, now)).toISOString();
  const batchSize = 24;
  for (let offset = 0; ; offset += batchSize) {
    const saved = await admin.from('gamewire_game_forecasts').select('event_id,event_start,payload,actuals,settled_at,model_version')
      .in('model_version', readableNFLSimulationVersions).lt('event_start', cutoff).lt('settled_at', cutoff)
      .order('event_start', { ascending: false }).order('event_id').order('model_version', { ascending: false })
      .range(offset, offset + batchSize - 1);
    if (saved.error) throw new Error('Could not load NFL projection history.');
    for (const row of saved.data ?? []) {
      if (seen.has(row.event_id)) continue;
      seen.add(row.event_id);
      const forecast = row.payload as NFLGameSimulation;
      const scenario = forecast.scenarios.find(entry => entry.home && entry.away);
      if (!scenario?.home || !scenario.away) continue;
      const scope = { eventId: row.event_id, kickoff: row.event_start, homeTeamId: scenario.home.id, awayTeamId: scenario.away.id };
      games.push(...buildSimulationAccuracy([scope], [row], now).games);
    }
    if (!saved.data || saved.data.length < batchSize) break;
  }
  return nflFireHits(games, before);
}

export async function loadNFLSimulationAccuracy(admin: SupabaseClient, scopes: SimulationAccuracyScope[], now = Date.now()) {
  const saved = await admin.from('gamewire_game_forecasts').select('event_id,event_start,payload,actuals,settled_at,model_version')
    .in('event_id', scopes.map(row => row.eventId)).in('model_version', readableNFLSimulationVersions)
    .order('model_version', { ascending: false }).limit(160);
  if (saved.error) throw new Error('Could not load verified NFL simulation accuracy results.');
  return buildSimulationAccuracy(scopes, saved.data ?? [], now);
}
export async function savedNFLGameSimulation(admin: SupabaseClient, eventId: string, kickoff: string, now = Date.now()): Promise<NFLGameSimulation | undefined> {
  const saved = await admin.from('gamewire_game_forecasts').select('payload,event_start')
    .eq('event_id', eventId).in('model_version', readableNFLSimulationVersions)
    .order('model_version', { ascending: false }).limit(1).maybeSingle();
  if (saved.error) throw new Error('Could not verify the saved NFL simulation for projection/pick alignment.');
  if (!saved.data || Date.parse(saved.data.event_start) !== Date.parse(kickoff)) return undefined;
  const raw = object(saved.data.payload), scenario = array(raw.scenarios).map(object).find(row => row.issue === null && row.home && row.away);
  if (!scenario) return undefined;
  const forecast = readNFLGameSimulation(raw, eventId, kickoff, { home: text(object(scenario.home).id), away: text(object(scenario.away).id) });
  if (forecast.status !== 'ready' || Date.parse(forecast.forecastAt ?? '') > now) return undefined;
  return savedOvertimeFinal(admin, forecast, now);
}
export async function loadNFLGameSimulation(admin: SupabaseClient, eventId: string, kickoff: string, teams: { home: string; away: string },
  claim: () => Promise<boolean>, now = Date.now()): Promise<NFLGameSimulation> {
  if (!/^\d{1,12}$/.test(eventId) || !Number.isFinite(Date.parse(kickoff)))
    throw new Error('Choose a valid NFL game to view its saved pregame simulation.');
  const snapshot = await admin.from('gamewire_game_forecasts').select('payload,event_start').eq('event_id', eventId)
    .in('model_version', readableNFLSimulationVersions).order('model_version', { ascending: false }).limit(1).maybeSingle();
  if (snapshot.error) throw new Error(migration);
  const saved = snapshot.data && Date.parse(snapshot.data.event_start) === Date.parse(kickoff)
    ? readNFLGameSimulation(snapshot.data.payload, eventId, kickoff, teams) : null;
  if (snapshot.data && !saved) {
    const original = readNFLGameSimulation(snapshot.data.payload, eventId, snapshot.data.event_start, teams);
    const refreshing = now < Math.min(Date.parse(kickoff), Date.parse(original.kickoff));
    if (original.status === 'ready' && Date.parse(original.forecastAt ?? '') < Math.min(now, Date.parse(kickoff), Date.parse(original.kickoff)))
      return { ...original, refreshing };
    if (!refreshing) throw new Error('No valid original pregame forecast is available for this rescheduled game.');
  }
  if (Date.parse(kickoff) <= now || snapshot.data && Date.parse(snapshot.data.event_start) <= now) {
    if (!saved || saved.status !== 'ready' || !Number.isFinite(Date.parse(saved.forecastAt ?? ''))
      || Date.parse(saved.forecastAt ?? '') >= Date.parse(kickoff))
      throw new Error('No saved pregame simulation is available for this game. Forecasts are not generated after kickoff.');
    return { ...await savedOvertimeFinal(admin, saved, now), refreshing: false };
  }
  const waiting = await admin.from('gamewire_simulation_jobs').select('response,next_run_at,last_error,model_version').eq('event_id', eventId).maybeSingle();
  if (waiting.error) throw new Error('Could not read NFL simulation progress.');
  const frozen = saved?.qbMatchup?.lockedAt || now >= Date.parse(kickoff) - simulationLockLead;
  if (saved?.status === 'ready') return { ...await savedOvertimeFinal(admin, saved, now), refreshing: !frozen && (saved.refreshing === true || saved.version !== nflSimulationVersion || Date.parse(saved.forecastAt ?? '') <= now - 10 * 60000),
    warnings: waiting.data?.last_error ? [...saved.warnings, `Background preparation issue: ${waiting.data.last_error}`] : saved.warnings };
  if (!waiting.data || waiting.data.model_version !== nflSimulationVersion) {
    if (!waiting.data && !await claim()) throw new Error('Simulation request limit reached (60 per account per hour). Scheduled background preparation continues.');
    const queued = await admin.rpc('gamewire_request_simulation', { target_event: eventId, requested_start: kickoff, requested_version: nflSimulationVersion });
    if (queued.error) throw new Error('Could not queue NFL simulation preparation. Apply supabase/nfl-game-simulations.sql and retry.');
  }
  const response = waiting.data?.response;
  if (response && object(response).version === nflSimulationVersion && Date.parse(text(object(response).kickoff)) === Date.parse(kickoff))
    return readNFLGameSimulation({ ...object(response), warnings: waiting.data?.last_error
      ? [...array(object(response).warnings), `Background preparation issue: ${waiting.data.last_error}`] : object(response).warnings }, eventId, kickoff, teams);
  return { status: 'collecting', version: nflSimulationVersion, eventId, kickoff, checkedAt: new Date(now).toISOString(),
    forecastAt: null, stage: 'Queued for automatic preparation', progress: { completed: 0, total: 200 }, history: { home: 0, away: 0, target: 100 },
    runs: nflSimulationRuns, calibrated: false, warnings: waiting.data?.last_error ? [`Background preparation issue: ${waiting.data.last_error}`] : [], injuries: [], scenarios: [] };
}
export async function runNFLGameSimulation(admin: SupabaseClient, eventId: string, get: (url: string) => Promise<unknown>, now = Date.now()): Promise<NFLGameSimulation | null> {
  const token = crypto.randomUUID();
  const locked = await admin.rpc('gamewire_claim_simulation', { target_event: eventId, target_token: token });
  if (locked.error) throw new Error(migration);
  if (locked.data !== true) {
    return null;
  }
  try {
    const summary = await get(`${site}/summary?event=${eventId}`);
    const game = simulationGame(summary, eventId, now);
    if (Date.parse(game.date) > now + 14 * 86400000) throw new Error('NFL background preparation only supports games in the next fourteen days.');
    const snapshot = await admin.from('gamewire_game_forecasts').select('event_start').eq('event_id', eventId).order('event_start', { ascending: true }).limit(1).maybeSingle();
    if (snapshot.error) throw new Error(migration);
    if (snapshot.data && Date.parse(snapshot.data.event_start) <= now) throw new Error('This game’s original forecast is locked after kickoff, even if the feed reschedules it.');
    const row = await admin.from('gamewire_simulation_jobs').select('payload,response').eq('event_id', eventId).maybeSingle();
    if (row.error) throw new Error('Could not load the saved NFL simulation work.');
    const latest = await admin.from('gamewire_game_forecasts').select('payload,event_start').eq('event_id', eventId)
      .in('model_version', readableNFLSimulationVersions).order('model_version', { ascending: false }).limit(1).maybeSingle();
    if (latest.error) throw new Error('Could not read the current QB matchup lock.');
    const previousForecast = latest.data?.payload && Date.parse(latest.data.event_start) === Date.parse(game.date)
      ? readNFLGameSimulation(latest.data.payload, game.id, game.date, { home: game.home.id, away: game.away.id }) : undefined;
    const cache: SimulationCache = {
      readMany: async <T>(keys: string[]) => {
        const result = new Map<string, T>();
        for (let start = 0; start < keys.length; start += 200) {
          const rows = await admin.from('gamewire_bot_cache').select('cache_key,payload').in('cache_key', keys.slice(start, start + 200)).gt('expires_at', new Date(now).toISOString());
          if (rows.error) throw new Error('Could not read verified NFL simulation evidence.');
          for (const item of rows.data ?? []) result.set(item.cache_key, item.payload as T);
        }
        return result;
      },
      write: async (key, payload, ttl) => {
        const written = await admin.from('gamewire_bot_cache').upsert({ cache_key: key, payload, expires_at: new Date(Date.now() + ttl).toISOString() });
        if (written.error) throw new Error('Could not persist NFL simulation evidence. Retry; unsaved data is not presented as a complete backfill.');
      },
    };
    let job = row.data?.payload as SimulationJob | null;
    let choices = simulationQBChoices(game, job?.players ?? job?.rosterPlayers ?? [], confirmedSimulationQBs(summary, game), previousForecast);
    const retainOlderLock = previousForecast && previousForecast.version !== nflSimulationVersion
      && (previousForecast.qbMatchup?.lockedAt || now >= Date.parse(game.date) - simulationLockLead);
    let result = retainOlderLock || previousForecast?.qbMatchup?.lockedAt && !confirmedSimulationMatchupChanged(previousForecast, choices)
      ? previousForecast : undefined;
    if (!result) {
      if (!job || job.version !== nflSimulationVersion || Date.parse(job.createdAt) < now - 5 * 60000) {
        const previous = job;
        job = await prepareSimulation(game, get, cache, now);
        if (previous && [nflSimulationVersion, previousNFLSimulationVersion].includes(previous.version)) {
          job.logs = previous.logs;
          if (previous.version !== nflSimulationVersion) {
            for (const state of Object.values(job.logs)) state.done = false;
          }
          if (['ready', 'unavailable'].includes(text(object(row.data?.response).status)) && object(row.data?.response).refreshing !== true) {
            for (const state of Object.values(job.logs)) { state.season = game.season; state.done = false; }
          }
        }
      }
      choices = simulationQBChoices(game, job.players ?? job.rosterPlayers, confirmedSimulationQBs(summary, game), previousForecast);
      const learning = await loadSimulationLearning(admin, now);
      const venue = object(object(object(summary).gameInfo).venue);
      const coordinates = object(venue.coordinates);
      const everBank = text(venue.id) === '3712';
      const latitude = coordinates.latitude ?? (everBank ? 30.324 : undefined);
      const longitude = coordinates.longitude ?? (everBank ? -81.638 : undefined);
      let weatherNote: string | undefined;
      if ((venue.indoor === false || (venue.indoor == null && everBank)) && typeof latitude === 'number' && typeof longitude === 'number'
        && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && Date.parse(game.date) - now < 48 * 3600000) {
        try {
          const day = new Date(game.date).toISOString().slice(0, 10);
          const weather = await get(`https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&hourly=rain,wind_speed_10m&wind_speed_unit=mph&timezone=GMT&start_date=${day}&end_date=${day}`);
          const hourly = object(object(weather).hourly);
          const hour = new Date(game.date).toISOString().slice(0, 13) + ':00';
          const index = Array.isArray(hourly.time) ? hourly.time.indexOf(hour) : -1;
          const rain = Array.isArray(hourly.rain) ? hourly.rain[index] : undefined;
          const wind = Array.isArray(hourly.wind_speed_10m) ? hourly.wind_speed_10m[index] : undefined;
          if (typeof rain === 'number' && Number.isFinite(rain) && typeof wind === 'number' && Number.isFinite(wind)) {
            game.weatherPassingFactor = 1 - (rain >= 7.5 ? .05 : 0) - (wind >= 20 ? .05 : 0);
            weatherNote = `Kickoff weather: ${rain} mm/h rain, ${wind} mph wind. ${game.weatherPassingFactor < 1 ? 'Heuristic passing completion adjustment applied.' : 'No passing adjustment.'}`;
          }
        } catch (cause) { console.warn('NFL kickoff weather unavailable', cause); }
      }
      result = await advanceSimulation(game, job, cache, get, now, learning, { home: choices.home.id, away: choices.away.id });
      if (weatherNote && result.evidenceMode !== 'team-only') result.warnings.push(weatherNote);
    }
    if (!retainOlderLock) result = applySimulationQBMatchup(result, choices, now);
    result = readNFLGameSimulation(result, game.id, game.date, { home: game.home.id, away: game.away.id });
    if (result.status === 'ready' && result.version === nflSimulationVersion) {
      const verifiedSummary = await get(`${site}/summary?event=${eventId}`);
      const verified = simulationGame(verifiedSummary, eventId, Date.now());
      if (verified.date !== game.date || verified.home.id !== game.home.id || verified.away.id !== game.away.id) throw new Error('The matchup changed during simulation. Retry with the updated schedule.');
      choices = simulationQBChoices(game, job?.players ?? job?.rosterPlayers ?? [], confirmedSimulationQBs(verifiedSummary, game),
        previousForecast?.qbMatchup?.lockedAt ? previousForecast : result);
      result = applySimulationQBMatchup(result, choices, Date.now());
      const archived = await admin.rpc('gamewire_save_game_simulation', { target_token: token, forecast: {
        event_id: game.id, event_start: game.date, season: game.season, season_type: game.seasonType, model_version: nflSimulationVersion, payload: result,
      } });
      if (archived.error) throw new Error('Could not archive the pregame simulation. Retry rather than use an untracked forecast.');
      if (!archived.data) throw new Error('The game started or the simulation lease changed before the forecast could be archived.');
      result = archived.data as NFLGameSimulation;
    }
    const sourceIssues = result.preparationIssues ?? result.warnings.slice(job?.warnings.length ?? 0);
    const stalled = !result.qbMatchup?.lockedAt && (result.status === 'collecting' || result.refreshing) && sourceIssues.length > 0 && (result.progress.completed === 0
      || object(row.data?.response).stage === result.stage && Number(object(object(row.data?.response).progress).completed) >= result.progress.completed);
    const updated = await admin.from('gamewire_simulation_jobs').update({ payload: job, response: result, model_version: nflSimulationVersion,
      event_start: game.date, last_error: null, ...(!stalled ? { attempts: 0 } : {}), updated_at: new Date().toISOString(),
      next_run_at: new Date(result.qbMatchup?.lockedAt ? Date.now() + 60000
        : Math.min(Date.now() + (result.status === 'collecting' || result.refreshing ? 60000 : 10 * 60000),
          Math.max(Date.now() + 1000, Date.parse(game.date) - simulationLockLead))).toISOString() })
      .eq('event_id', eventId).eq('lease_token', token).select('event_id');
    if (updated.error || updated.data?.length !== 1) throw new Error('Could not save NFL simulation progress. Verified resources remain cached; retry.');
    if (stalled) {
      console.error('NFL simulation backfill stalled', eventId, result.stage, sourceIssues);
      const failed = await admin.rpc('gamewire_fail_simulation', { target_event: eventId, target_token: token, failure: sourceIssues.join('; ').slice(0, 1000) });
      if (failed.error) throw new Error('Could not save the stalled NFL simulation retry.');
    }
    return result;
  } catch (cause) {
    console.error('NFL background simulation preparation failed', eventId, cause);
    const failed = await admin.rpc('gamewire_fail_simulation', { target_event: eventId, target_token: token,
      failure: cause instanceof Error ? cause.message : 'NFL background preparation failed.' });
    if (failed.error) throw new Error('NFL background preparation failed and its retry could not be saved.', { cause });
    throw cause;
  } finally {
    const released = await admin.from('gamewire_simulation_jobs').update({ lease_token: null, lease_until: new Date().toISOString(), dispatched_at: null }).eq('event_id', eventId).eq('lease_token', token);
    if (released.error) throw new Error('Could not release the NFL simulation work lease. Retry after two minutes.');
  }
}
export async function warmNFLGameSimulations(admin: SupabaseClient, get: (url: string) => Promise<unknown>, now = Date.now()) {
  const current = await get(`${site}/scoreboard`), reported = currentBotWeek(current, new Date(now));
  const target = reported.seasonType === 1 ? { ...reported, seasonType: 2, week: 1 } : reported;
  if (![2, 3].includes(target.seasonType)) return { eventId: null, stage: 'No upcoming regular-season/playoff NFL games', issues: [] };
  const weeks = [0, 1, 2].map(offset => ({ week: target.week + offset, phase: target.seasonType }))
    .filter(scope => scope.week <= (scope.phase === 2 ? 18 : 5));
  if (target.seasonType === 2 && target.week >= 17) weeks.push({ week: 1, phase: 3 }, { week: 2, phase: 3 });
  const boards = await Promise.all(weeks.map(async scope => {
    const board = await get(`${site}/scoreboard?dates=${target.season}&seasontype=${scope.phase}&week=${scope.week}&limit=1000`);
    const reported = readBotWeek(board);
    if (reported.season !== target.season || reported.seasonType !== scope.phase || reported.week !== scope.week)
      throw new Error('Simulation warm-up scoreboard returned a different NFL season, phase or week.');
    return board;
  }));
  const upcoming = [...new Map(boards.flatMap(board => array(object(board).events).map(object).filter(event => {
    const competition = object(array(event.competitions)[0]), state = text(object(object(competition.status).type).state);
    const phase = numeric(object(event.season).type) ?? numeric(object(event.seasonType).type) ?? numeric(object(object(board).season).type);
    return /^\d{1,12}$/.test(text(event.id)) && state === 'pre' && Date.parse(text(event.date)) > now
      && Date.parse(text(event.date)) <= now + 14 * 86400000 && [2, 3].includes(phase ?? 0);
  })).map(event => [text(event.id), event])).values()];
  if (!upcoming.length) return { eventId: null, stage: 'No upcoming NFL games', issues: [] };
  const queued = await admin.rpc('gamewire_queue_simulations', { games: upcoming.map(event => ({
    event_id: text(event.id), event_start: text(event.date), model_version: nflSimulationVersion,
  })) });
  if (queued.error) throw new Error('Could not queue the upcoming NFL week. Apply supabase/nfl-game-simulations.sql.');
  return { queued: upcoming.length, stage: 'Upcoming NFL games queued for automatic preparation', issues: [] };
}
export async function settleNFLGameSimulations(admin: SupabaseClient, get: (url: string) => Promise<unknown>, now = Date.now()) {
  const pending = await admin.from('gamewire_game_forecasts').select('event_id,event_start,payload,model_version,season,season_type,actuals,settled_at')
    .or('settled_at.is.null,actuals->>regulationOnly.is.null,actuals->topTouchdownLeader->>lockedAt.is.null')
    .lt('event_start', new Date(now).toISOString()).gt('event_start', new Date(now - 21 * 86400000).toISOString())
    .order('settled_at', { ascending: true, nullsFirst: true }).order('event_start').limit(40);
  if (pending.error) throw new Error(migration);
  const issues: string[] = [];
  let settled = 0;
  for (const row of pending.data ?? []) {
    let box;
    try {
      const raw = await get(`${site}/summary?event=${row.event_id}`);
      const header = object(object(raw).header), competition = object(array(header.competitions)[0]);
      if (object(object(competition.status).type).completed !== true) continue;
      box = simulationBox(raw, row.event_id, now);
    } catch (cause) { console.error('Game simulation settlement source failed', row.event_id, cause); issues.push(`${row.event_id}: ${cause instanceof Error ? cause.message : 'Final stats unavailable.'}`); continue; }
    if (Date.parse(box.date) !== Date.parse(row.event_start) || box.season !== row.season || box.seasonType !== row.season_type) {
      issues.push(`${row.event_id}: final kickoff/season/phase does not match the archived game.`); continue;
    }
    const forecast = row.payload as NFLGameSimulation;
    const sample = forecast.scenarios.find(scenario => scenario.home && scenario.away);
    if (!sample || !box.teams.some(side => side.id === sample.home!.id) || !box.teams.some(side => side.id === sample.away!.id)) {
      issues.push(`${row.event_id}: final teams do not match the archived game.`); continue;
    }
    const realized = forecast.scenarios.filter(scenario => {
      if (scenario.home?.teamOnly && scenario.away?.teamOnly) return true;
      const ids = scenario.id.split(':');
      return scenario.home && scenario.away
        && (box.teams.find(side => side.id === scenario.home!.id)?.players[ids[0]]?.passingAttempts ?? 0) >= 10
        && (box.teams.find(side => side.id === scenario.away!.id)?.players[ids[1]]?.passingAttempts ?? 0) >= 10;
    }).map(scenario => {
      const home = box.teams.find(side => side.id === scenario.home!.id)!, away = box.teams.find(side => side.id === scenario.away!.id)!;
      return { scenarioId: scenario.id, homeScoreError: scenario.home!.score.mean - home.points, awayScoreError: scenario.away!.score.mean - away.points,
        meanAbsoluteScoreError: (Math.abs(scenario.home!.score.mean - home.points) + Math.abs(scenario.away!.score.mean - away.points)) / 2 };
    });
    const previousActuals = object(row.actuals);
    const savedLeader = object(previousActuals.topTouchdownLeader);
    const hasLockedLeader = typeof savedLeader.lockedAt === 'string' && Number.isFinite(Date.parse(savedLeader.lockedAt));
    const settledAt = row.settled_at ?? new Date(now).toISOString();
    const actualTeams = row.settled_at ? array(previousActuals.teams) : box.teams;
    const realizedScenarioIds = row.settled_at
      ? array(previousActuals.realized).map(value => text(object(value).scenarioId))
      : realized.map(item => item.scenarioId);
    const touchdownLeader = hasLockedLeader ? previousActuals.topTouchdownLeader
      : settleTopProjectedTouchdown(forecast, realizedScenarioIds.length === 1 ? realizedScenarioIds[0] : undefined,
        actualTeams, settledAt);
    const update = row.settled_at
      ? { actuals: { ...previousActuals, regulationOnly: box.regulationOnly === true, topTouchdownLeader: touchdownLeader } }
      : { actuals: { teams: box.teams, realized, regulationOnly: box.regulationOnly === true, topTouchdownLeader: touchdownLeader }, settled_at: settledAt };
    const target = admin.from('gamewire_game_forecasts').update(update).eq('event_id', row.event_id).eq('model_version', row.model_version);
    const saved = await (row.settled_at ? target.eq('settled_at', row.settled_at) : target.is('settled_at', null));
    if (saved.error) throw new Error('Could not save verified NFL simulation results.');
    if (!row.settled_at) settled++;
  }
  return { settled, issues };
}
