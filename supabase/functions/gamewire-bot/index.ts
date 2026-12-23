import { createClient } from 'npm:@supabase/supabase-js@2';
import { array, normalize, numeric, object, text } from '../_shared/gamewaire.ts';
import { pickBreakdown } from '../_shared/gamewaireNarrative.ts';
import type { Candidate } from '../_shared/gamewaire.ts';
import { defensiveStandings, publicJSON } from '../_shared/gamewaireSources.ts';
import { feedDefensiveStandings } from '../_shared/apiSportsBotInputs.ts';
import { applyBotEditorial, botLogRows, botMatchup, buildBotReport, currentBotWeek, readBotPositions, readBotRoster, readBotWeek } from '../_shared/gamewireBot.ts';
import { collectBotProjections, collectReceivingDefenses } from '../_shared/gamewireBotProjections.ts';
import { observedLineComparison, distributionAtLine } from '../_shared/gamewireBotIntelligence.ts';
import { rankingPlayers, rankingScope } from '../_shared/gamewireRankings.ts';
import type { BotDirectory, BotFormat, BotProp, BotReport } from '../_shared/gamewireBot.ts';
import { archivePlayerForecast, finalPlayerStats, loadPlayerHistory, settleForecasts } from '../_shared/gamewireForecasts.ts';
import type { PlayerForecast } from '../_shared/gamewireForecasts.ts';
import { loadNFLFireHits, loadNFLGameSimulation, loadNFLSimulationAccuracy, runNFLGameSimulation, savedNFLGameSimulation, settleNFLGameSimulations, warmNFLGameSimulations } from '../_shared/nflSimulationBackend.ts';
import { nflYardageHistory, readSimulationAccuracyScope } from '../_shared/nflSimulationAccuracy.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });
type Environment = { get: (name: string) => string | undefined };
const site = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const propLabels: Record<string, string> = { player_pass_yds: 'passing yards', player_rush_yds: 'rushing yards', player_reception_yds: 'receiving yards', player_receptions: 'receptions' };
export async function handleGamewireBot(request: Request, env: Environment, fetcher: typeof fetch = fetch) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json({ error: 'Use POST for the GameWire Bot.' }, 405);
  const authorization = request.headers.get('authorization');
  const cronSecret = env.get('GAMEWIRE_CRON_SECRET');
  const cron = !!cronSecret && request.headers.get('x-gamewire-cron-secret') === cronSecret;
  const url = env.get('SUPABASE_URL'), anon = env.get('SUPABASE_ANON_KEY'), service = env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return json({ error: 'Bot account services are not configured.' }, 503);
  const client = createClient(url, anon, { auth: { persistSession: false }, global: { headers: authorization ? { Authorization: authorization } : {} } });
  const admin = createClient(url, service, { auth: { persistSession: false } });
  try {
    if (cron) {
      const input = object(await request.json());
      if (input.action === 'warm-simulations') return json(await warmNFLGameSimulations(admin, url => publicJSON(url, fetcher)));
      if (input.action === 'run-simulation') {
        if (!/^\d{1,12}$/.test(text(input.eventId))) return json({ error: 'Invalid NFL background simulation event.' }, 400);
        const result = await runNFLGameSimulation(admin, text(input.eventId), url => publicJSON(url, fetcher));
        return json(result ? { eventId: result.eventId, stage: result.stage, progress: result.progress } : { eventId: input.eventId, stage: 'Worker already running' });
      }
      if (input.action !== 'settle-projections') return json({ error: 'Invalid forecast settlement job.' }, 400);
      const pending = await admin.from('gamewire_player_forecasts').select('*').is('settled_at', null)
        .lt('event_start', new Date().toISOString()).gt('event_start', new Date(Date.now() - 21 * 86400000).toISOString())
        .order('event_start', { ascending: true }).limit(80);
      if (pending.error) throw new Error('Could not load pending player forecasts.');
      const settled = await settleForecasts(admin, pending.data as PlayerForecast[], fetcher);
      const games = await settleNFLGameSimulations(admin, url => publicJSON(url, fetcher));
      const issues = [...settled.issues, ...games.issues];
      return json({ settled: settled.weeks.filter(row => row.settled_at).length, gamesSettled: games.settled, issues }, issues.length ? 207 : 200);
    }
    const user = authorization?.startsWith('Bearer ') ? await client.auth.getUser() : null;
    const account = user && !user.error && user.data.user && !user.data.user.is_anonymous ? user.data.user : null;
    let raw: unknown;
    try { raw = await request.json(); } catch { return json({ error: 'Invalid bot request.' }, 400); }
    const input = object(raw);
    const guest = text(input.guestId);
    if (!account && (input.action !== 'simulation' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(guest)))
      return json({ error: 'Sign in or open a guest simulation.' }, 401);
    if (input.action === 'simulation-yardage-history') {
      const before = Math.min(Date.now(), Date.parse(text(input.before)));
      if (!Number.isFinite(before)) return json({ error: 'Choose a valid NFL slate.' }, 400);
      const boxes = await admin.from('gamewire_bot_cache').select('payload').like('cache_key', 'nfl:simulation:box:v3:%')
        .lt('payload->>date', new Date(before).toISOString()).order('payload->>date', { ascending: false }).limit(600);
      if (boxes.error) throw new Error('Could not load NFL game logs.');
      return json(nflYardageHistory(boxes.data.map(row => row.payload), before));
    }
    if (input.action === 'simulation-fire') {
      const before = Date.parse(text(input.before));
      if (!Number.isFinite(before)) return json({ error: 'Choose a valid NFL slate.' }, 400);
      return json(await loadNFLFireHits(admin, before));
    }
    if (!['directory', 'breakdown', 'history', 'rankings', 'save-rankings', 'simulation', 'simulation-accuracy'].includes(text(input.action))) return json({ error: 'Choose player search, a player breakdown or an NFL simulation.' }, 400);
    if (input.action === 'simulation-accuracy') {
      let scopes;
      try { scopes = readSimulationAccuracyScope(input.games); }
      catch (cause) { return json({ error: cause instanceof Error ? cause.message : 'Invalid simulation accuracy scope.' }, 400); }
      return json(await loadNFLSimulationAccuracy(admin, scopes));
    }
    if (input.action === 'simulation' && (!/^\d{1,12}$/.test(text(input.eventId)) || !Number.isFinite(Date.parse(text(input.kickoff)))
      || !/^\d{1,12}$/.test(text(input.homeTeamId)) || !/^\d{1,12}$/.test(text(input.awayTeamId)) || input.homeTeamId === input.awayTeamId))
      return json({ error: 'Choose a valid NFL event, teams and kickoff for simulation.' }, 400);
    const editingRankings = input.action === 'rankings' || input.action === 'save-rankings';
    if (editingRankings) {
      const permission = await admin.from('livewire_roles').select('role').eq('user_id', account!.id).maybeSingle();
      if (permission.error) throw new Error('Could not verify ranking editor permissions.');
      if (!permission.data || !['owner', 'admin'].includes(permission.data.role))
        return json({ error: 'Only owners and admins can edit weekly rankings.' }, 403);
      try { rankingScope(input); } catch (cause) { return json({ error: cause instanceof Error ? cause.message : 'Invalid ranking scope.' }, 400); }
    }
    if (['breakdown', 'history'].includes(text(input.action)) && (!/^\d{1,12}$/.test(text(input.playerId)) || !['ppr', 'half', 'standard'].includes(text(input.format))
      || input.action === 'history' && (!Number.isInteger(input.season) || Number(input.season) < 2000 || Number(input.season) > 2200)))
      return json({ error: 'Choose an NFL player and a supported scoring format.' }, 400);
    let claimed = false;
    const claim = async () => {
      if (claimed) return true;
      if (!account) return false;
      const result = await admin.rpc('gamewire_bot_claim', { target_user: account.id });
      if (result.error) throw new Error('Could not check the player analysis request limit.');
      claimed = result.data === true; return claimed;
    };
    if (input.action === 'simulation') {
      if (!account) {
        const access = await admin.rpc('gamewire_claim_guest_simulation', { target_guest: guest, target_sport: 'NFL', target_event: text(input.eventId), reserve: false });
        if (access.error) throw access.error;
        if (!access.data) return json({ error: 'Guest simulation limit reached.', code: 'guest_simulation_limit' }, 403);
      }
      const forecast = await loadNFLGameSimulation(admin, text(input.eventId), text(input.kickoff),
        { home: text(input.homeTeamId), away: text(input.awayTeamId) }, claim);
      if (!account && forecast.status === 'ready') {
        const access = await admin.rpc('gamewire_claim_guest_simulation', { target_guest: guest, target_sport: 'NFL', target_event: text(input.eventId) });
        if (access.error) throw access.error;
        if (!access.data) return json({ error: 'Guest simulation limit reached.', code: 'guest_simulation_limit' }, 403);
      }
      return json(forecast);
    }
    const cached = async <T>(key: string, milliseconds: number | ((data: T) => number), load: () => Promise<T>): Promise<{ data: T; cached: boolean }> => {
      const now = new Date();
      const saved = await admin.from('gamewire_bot_cache').select('payload').eq('cache_key', key).gt('expires_at', now.toISOString()).maybeSingle();
      if (saved.error) throw new Error('Could not read the verified bot cache.');
      if (saved.data) return { data: saved.data.payload as T, cached: true };
      if (!await claim()) throw new Error('Player analysis refresh limit reached (60 per account per hour). Cached breakdowns remain available; retry after the hour changes.');
      const data = await load();
      const ttl = typeof milliseconds === 'function' ? milliseconds(data) : milliseconds;
      const written = await admin.from('gamewire_bot_cache').upsert({ cache_key: key, payload: data, expires_at: new Date(Date.now() + ttl).toISOString() });
      if (written.error) throw new Error('Could not save the verified bot response. Retry rather than use an untracked snapshot.');
      return { data, cached: false };
    };
    const waitUntil = (task: Promise<unknown>) => {
      const runtime = (globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil?: (work: Promise<unknown>) => void } }).EdgeRuntime;
      if (typeof runtime?.waitUntil === 'function') runtime.waitUntil(task);
      else void task;
    };
    const writeCache = async (key: string, data: unknown, milliseconds: number) => {
      const written = await admin.from('gamewire_bot_cache').upsert({ cache_key: key, payload: data, expires_at: new Date(Date.now() + milliseconds).toISOString() });
      if (written.error) throw new Error('Could not save the verified bot response. Retry rather than use an untracked snapshot.');
    };
    const directoryLooksValid = (value: unknown): value is BotDirectory => {
      const row = object(value);
      return Array.isArray(row.players) && row.players.length > 0 && Number.isInteger(row.season) && Number.isInteger(row.week)
        && Number.isInteger(row.seasonType);
    };
    const feedWarnings: string[] = [];
    const criticalFeed = async (path: string, label: string) => {
      try { return await publicJSON(`${site}/${path}`, fetcher); }
      catch (primary) {
        console.error('Bot primary public ESPN feed unavailable', label, primary);
        try {
          const value = await publicJSON(`${site.replace('site.api.', 'site.web.api.')}/${path}`, fetcher);
          if (!feedWarnings.length) feedWarnings.push('Some NFL sources could not refresh from the primary ESPN host; verified data was loaded from ESPN’s equivalent public feed.');
          return value;
        } catch (secondary) {
          console.error('Bot alternate public ESPN feed unavailable', label, secondary);
          throw new Error(`${label} is unavailable from ESPN. ${secondary instanceof Error ? secondary.message : 'Retry the verified-data preview.'}`);
        }
      }
    };
    const defaultBoard = (await cached('nfl:week:v1', 60_000, () => criticalFeed('scoreboard', 'Current NFL week'))).data;
    const reported = readBotWeek(defaultBoard);
    const weekTarget = currentBotWeek(defaultBoard, new Date());
    let board = defaultBoard;
    let week = weekTarget;
    if (weekTarget.week !== reported.week) {
      board = (await cached(`nfl:week:v1:${weekTarget.season}:${weekTarget.seasonType}:${weekTarget.week}`, 60_000,
        () => criticalFeed(`scoreboard?week=${weekTarget.week}&seasontype=${weekTarget.seasonType}&dates=${weekTarget.season}`, `NFL week ${weekTarget.week}`))).data;
      week = readBotWeek(board);
      if (week.season !== weekTarget.season || week.week !== weekTarget.week || week.seasonType !== weekTarget.seasonType)
        throw new Error('NFL schedule did not match the current GameWire week. Retry the bot.');
    }
    const directoryKey = `nfl:directory:v2:${week.season}`;
    const directoryTtl = 12 * 60 * 60_000;
    const loadDirectoryPayload = async (): Promise<BotDirectory> => {
      const raw = object(await criticalFeed('teams?limit=100', 'NFL team directory'));
      const league = object(array(object(array(raw.sports)[0]).leagues)[0]);
      const teams = array(league.teams).map((row) => {
        const team = object(object(row).team); return { id: text(team.id), name: text(team.displayName), abbr: text(team.abbreviation) };
      });
      if (teams.length !== 32 || teams.some((team) => !/^\d{1,2}$/.test(team.id) || !team.name || !team.abbr)) throw new Error('The NFL team directory is incomplete.');
      const players: BotDirectory['players'] = [], positions: Record<string, string> = {}, warnings: string[] = [];
      for (let start = 0; start < teams.length; start += 16) await Promise.all(teams.slice(start, start + 16).map(async (team) => {
        try {
          const roster = await criticalFeed(`teams/${team.id}/roster?season=${week.season}`, `${team.abbr} roster`);
          players.push(...readBotRoster(roster, team)); Object.assign(positions, readBotPositions(roster));
        }
        catch (cause) {
          console.error('Bot roster unavailable', team.id, cause);
          warnings.push(`${team.abbr} player search unavailable: ${cause instanceof Error ? cause.message : 'Roster failed.'}`);
        }
      }));
      if (!players.length) throw new Error('No verified NFL players could be loaded. Retry search.');
      return { ...week, players: [...new Map(players.map((row) => [row.id, row])).values()].sort((a, b) => a.name.localeCompare(b.name)),
        positions, warnings: [...warnings, ...feedWarnings], checkedAt: new Date().toISOString() };
    };
    const savedDirectory = await admin.from('gamewire_bot_cache').select('payload, expires_at').eq('cache_key', directoryKey).maybeSingle();
    if (savedDirectory.error) throw new Error('Could not read the verified bot cache.');
    const savedDirectoryRow = savedDirectory.data as { payload?: unknown; expires_at?: string } | null;
    const savedDirectoryPayload = savedDirectoryRow?.payload;
    const directoryFresh = !!savedDirectoryRow?.expires_at && Date.parse(savedDirectoryRow.expires_at) > Date.now();
    let directory: { data: BotDirectory; cached: boolean };
    if (directoryLooksValid(savedDirectoryPayload)) {
      directory = { data: savedDirectoryPayload, cached: true };
      if (!directoryFresh) waitUntil((async () => {
        try {
          if (!await claim()) return;
          await writeCache(directoryKey, await loadDirectoryPayload(), directoryTtl);
        } catch (cause) { console.error('Bot directory background refresh failed', cause); }
      })());
    } else {
      if (!await claim()) throw new Error('Player analysis refresh limit reached (60 per account per hour). Cached breakdowns remain available; retry after the hour changes.');
      const data = await loadDirectoryPayload();
      await writeCache(directoryKey, data, directoryTtl);
      directory = { data, cached: false };
    }
    if (input.action === 'directory') return json({ ...directory.data, ...week, warnings: [...new Set([...directory.data.warnings, ...feedWarnings])], cached: directory.cached, mode: 'verified-preview', aiEnabled: false });
    if (editingRankings) {
      const scope = rankingScope(input);
      if (scope.season !== week.season) return json({ error: 'Ranking entry must use the current verified NFL season.' }, 400);
      if (input.action === 'save-rankings') {
        let players;
        try { players = rankingPlayers(input.playerIds, directory.data, scope.position); }
        catch (cause) { return json({ error: cause instanceof Error ? cause.message : 'Invalid ranking list.' }, 400); }
        const saved = await admin.rpc('gamewire_bot_save_rankings', { target_season: scope.season, target_week: scope.week,
          target_format: scope.format, target_position: scope.position, players });
        if (saved.error || typeof saved.data !== 'string') throw new Error('The weekly rankings could not be published. Your draft has not been cleared; retry.');
        return json({ ...scope, playerIds: players.map((player) => player.id), publishedAt: saved.data });
      }
      const saved = await admin.from('gamewire_fantasy_rankings').select('player_id,rank,published_at')
        .eq('season', scope.season).eq('week', scope.week).eq('scoring_format', scope.format).eq('position', scope.position).order('rank');
      if (saved.error) throw new Error('Could not load the saved weekly rankings. Retry before editing.');
      return json({ ...scope, playerIds: (saved.data ?? []).map((row) => row.player_id), publishedAt: saved.data?.[0]?.published_at ?? null });
    }
    const player = directory.data.players.find((row) => row.id === input.playerId);
    if (!player) return json({ error: 'This player is not in the current verified NFL directory. Retry player search.' }, 404);
    const format = input.format as BotFormat, matchup = botMatchup(board, player);
    if (input.action === 'history') {
      if (!await claim()) return json({ error: 'Player history refresh limit reached. Retry after the hour changes.' }, 429);
      const history = await loadPlayerHistory(admin, player.id, Number(input.season), format, fetcher);
      if (Number(input.season) === week.season && week.seasonType === 2 && matchup && !history.weeks.some(row => row.event_id === matchup.eventId)) {
        const current: PlayerForecast = { id: 'current-unrecorded', player_id: player.id, team_id: player.teamId, position: player.position,
          season: week.season, week: week.week, format, event_id: matchup.eventId, event_start: matchup.start, opponent: matchup.opponent,
          model_version: 'No pregame forecast recorded', forecast_at: '', projections: [], actuals: null, settled_at: null };
        if (matchup.state === 'post') {
          try {
            const summary = await publicJSON(`${site}/summary?event=${matchup.eventId}`, fetcher);
            const markets = player.position === 'QB' ? ['player_pass_yds', 'player_rush_yds'] : player.position === 'RB'
              ? ['player_rush_yds', 'player_reception_yds', 'player_receptions'] : ['player_reception_yds', 'player_receptions'];
            current.actuals = finalPlayerStats(summary, current, markets);
            if (current.actuals) current.settled_at = new Date().toISOString();
          } catch (cause) {
            console.error('Current unrecorded player actual stats failed', player.id, cause);
            history.issues.push(`Current week: ${cause instanceof Error ? cause.message : 'Final stats could not load.'}`);
          }
        }
        history.weeks.unshift(current);
      }
      return json(history);
    }
    const cacheKey = `nfl:breakdown:v9:${week.season}:${week.week}:${week.seasonType}:${player.teamId}:${player.id}:${format}:${matchup?.eventId ?? 'no-game'}:${matchup?.state ?? 'none'}:${matchup?.start ?? ''}`;
    const result = await cached<BotReport>(cacheKey, (report) => report.dataIssues.length ? 30_000 : 5 * 60_000, async () => {
      const [roster, logs] = await Promise.allSettled([
        criticalFeed(`teams/${player.teamId}/roster?season=${week.season}`, 'Current player roster'),
        publicJSON(`https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes/${player.id}/gamelog?season=${week.season}`, fetcher),
      ]);
      let verifiedLogs = logs.status === 'fulfilled' ? logs.value : null;
      let logIssue = '';
      try { if (verifiedLogs !== null) botLogRows(verifiedLogs, Date.now(), week.season); }
      catch (cause) { console.error('Bot log validation failed', player.id, cause); verifiedLogs = null; logIssue = 'Player game logs could not be validated. Completed box scores are checked for estimates.'; }
      const report = buildBotReport(player, roster.status === 'fulfilled' ? roster.value : null, verifiedLogs, board, format, Date.now());
      if (logIssue) report.dataIssues.push(logIssue);
      for (const [label, result] of [['Current roster', roster], ['Player game logs', logs]] as const) {
        if (result.status === 'rejected') {
          console.error('Bot source unavailable', label, player.id, result.reason);
          report.dataIssues.push(`${label}: ${result.reason instanceof Error ? result.reason.message : 'Provider request failed.'}`);
        }
      }
      const get = async (url: string) => (await cached(`nfl:projection-source:v1:${url}`, url.includes('/summary?') ? 24 * 3600000 : 15 * 60_000,
        () => url.startsWith(`${site}/`) ? criticalFeed(url.slice(site.length + 1), 'NFL matchup sample') : publicJSON(url, fetcher))).data;
      const loadProjections = async () => {
        if (!report.eligibleForGuidance) return;
        let defenses: Awaited<ReturnType<typeof collectReceivingDefenses>> = [];
        if (player.position === 'WR' || player.position === 'TE') {
          try { defenses = (await cached(`nfl:receiving-defenses:v1:${week.season}:${week.week}`, 15 * 60_000,
            () => collectReceivingDefenses(directory.data, week.season, get, Date.now()))).data; }
          catch (cause) {
            console.error('Bot league positional ranking unavailable', cause);
            report.warnings.push(`Bottom-four positional boost unavailable: ${cause instanceof Error ? cause.message : 'League samples failed.'}`);
          }
        }
        report.projections = await collectBotProjections(player, matchup, week.season, verifiedLogs, directory.data, get, Date.now(), defenses);
        if (report.projections.some((projection) => projection.estimate === null)) report.dataIssues.push('Some stats have no verified current-season player production. Refresh outlook to retry; no values are invented.');
        if (report.projections.some((projection) => projection.basis === 'current-season'))
          report.dataIssues.push('Some estimates use a labeled current-season completed-game fallback because recent positional matchup data could not be verified.');
        if (report.projections.some((projection) => projection.warnings.some((warning) => /unavailable:|time budget reached/i.test(warning))))
          report.dataIssues.push('Some projection sources could not load within the available time or could not be verified. Available samples are retained; source exclusions are listed under Sources.');
      };
      const loadOpponent = async () => {
        if (!report.matchup) return;
        try {
          // API-Sports season data is the primary source; ESPN standings remain the fallback.
          const stats = (await feedDefensiveStandings(admin, week.season, report.checkedAt))
            ?? defensiveStandings(await publicJSON(`https://site.web.api.espn.com/apis/v2/sports/football/nfl/standings?season=${week.season}&type=0&level=2`, fetcher), 'NFL', week.season, report.checkedAt);
          const opponent = [...stats.values()].find((row) => row.teamId === report.matchup!.opponentId);
          if (!opponent || opponent.games < 3) throw new Error('The opponent has insufficient recorded standings data.');
          report.matchupText = `${opponent.team} rank ${opponent.rank} of ${opponent.leagueSize}${opponent.tied ? ' (tied)' : ''} in scoring defense, allowing ${opponent.pointsAllowed.toFixed(1)} points per game across ${opponent.games} games. This is team scoring defense, not a position-specific fantasy or yardage ranking.`;
        } catch (cause) {
          console.error('Bot opponent context unavailable', cause);
          report.warnings.push(`Matchup ranking unavailable: ${cause instanceof Error ? cause.message : 'ESPN data failed.'}`);
        }
      };
      await Promise.all([loadProjections(), loadOpponent()]);
      return report;
    });
    const [graphics, rankings] = await Promise.all([
      admin.from('fantasy_graphics').select('id,published_content,updated_at').eq('season', week.season).eq('week', week.week).not('published_content', 'is', null),
      admin.from('gamewire_fantasy_rankings').select('player_id,team_id,player_name,position,rank,scoring_format,published_at')
        .eq('season', week.season).eq('week', week.week).eq('scoring_format', format).eq('position', player.position).eq('player_id', player.id),
    ]);
    if (graphics.error || rankings.error) throw new Error('Could not verify this week’s published Start/Sit graphics and rankings. Retry.');
    const report = applyBotEditorial({ ...result.data, warnings: [...new Set([...result.data.warnings, ...directory.data.warnings, ...feedWarnings])] }, graphics.data, rankings.data);
    // Lock status is rechecked even when the five-minute workload snapshot is reused.
    if (matchup && (matchup.state !== 'pre' || Date.parse(matchup.start) <= Date.now())) {
      report.indication = 'Game locked'; report.summary = 'This week’s game has started or finished. Saved workload is historical, not a pregame recommendation.';
    }
    const alignmentForecast = matchup?.state === 'pre' && report.indication !== 'Game locked'
      ? await savedNFLGameSimulation(admin, matchup.eventId, matchup.start) : undefined;
    if (matchup?.state === 'pre' && report.indication !== 'Game locked' && !alignmentForecast)
      report.warnings.push('Game simulation is still preparing; player-specific estimates remain independently calculated until a saved game projection is available.');
    await archivePlayerForecast(admin, report, Date.now(), alignmentForecast);
    if (matchup && report.indication !== 'Game locked') {
      const start = new Date(Date.parse(matchup.start) - 6 * 3600000).toISOString(), end = new Date(Date.parse(matchup.start) + 6 * 3600000).toISOString();
      const publications = await admin.from('gamewaire_publications').select('picks,event_start').eq('sport', 'NFL').gte('event_start', start).lte('event_start', end).limit(30);
      if (publications.error) throw new Error('Could not verify published prop coverage. Retry the player breakdown.');
      const props: BotProp[] = [];
      for (const row of publications.data ?? []) for (const raw of array(row.picks)) {
        const pick = object(raw);
        const price = numeric(pick.american);
        if (!propLabels[text(pick.market)] || object(pick.identifiers).playerId !== player.id || object(pick.identifiers).espnEventId !== matchup.eventId
          || normalize(text(pick.subject)) !== normalize(player.name) || price === undefined || !Number.isInteger(price) || Math.abs(price) < 100) continue;
        if (!['Over', 'Under'].includes(text(pick.side)) || numeric(pick.line) === undefined || !Array.isArray(pick.samples)
          || !text(pick.book) || !Number.isFinite(Date.parse(text(pick.updatedAt)))) throw new Error('Published player prop data is incomplete.');
        const projection = report.projections.find((projection) => projection.market === text(pick.market));
        props.push({ selection: `${pick.subject} ${pick.side} ${pick.line} ${propLabels[text(pick.market)]}`,
          american: Number(pick.american), book: text(pick.book), savedAt: text(pick.updatedAt), breakdown: pickBreakdown(raw as Candidate),
          ...(projection?.distribution ? { modeled: distributionAtLine(projection.distribution, Number(pick.line)) } : {}),
          ...(projection?.estimate != null && projection.evidence ? { comparison: { market: projection.market,
            ...observedLineComparison(projection.estimate, Number(pick.line), projection.evidence.observations) } } : {}) });
      }
      report.props = [...new Map(props.map((prop) => [prop.selection, prop])).values()].slice(0, 4);
      if (report.props.length) report.propNote = 'Published GamewAIre snapshots only, not current sportsbook prices. Sportsbook lines may vary. No live odds were requested.';
    }
    return json({ report, cached: result.cached, partial: report.dataIssues.length > 0, mode: 'verified-preview', aiEnabled: false }, report.dataIssues.length ? 206 : 200);
  } catch (cause) {
    console.error('GameWire Bot preview failed', cause);
    const error = cause instanceof Error ? cause.message : 'The bot preview could not load verified data. Retry.';
    return json({ error }, error.includes('limit reached') ? 429 : 502);
  }
}
if (import.meta.main) Deno.serve((request) => handleGamewireBot(request, Deno.env));
