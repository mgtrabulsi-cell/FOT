import type { BasketPlayerInput, BasketTeamInput, FirstBasketInput, FirstBasketScope, PossessionEvidence } from '../../supabase/functions/_shared/nbaFirstBasket.ts';

export function basketFixture(scope: FirstBasketScope, capturedAt: string): FirstBasketInput {
  const possession: PossessionEvidence = { turnover: .12, freeThrowTrip: .16, fieldGoal: .49, freeThrowScore: .79,
    offensiveRebound: .24, putbackShare: .67, freeThrowRetain: .12, emptyTripRetain: .24 };
  const sample = { made: 4, total: 8 };
  function team(prefix: string): BasketTeamInput {
    const players = Array.from({ length: 10 }, (_, index): BasketPlayerInput => ({
      id: `${prefix}${index}`, name: `Player ${prefix}${index}`, role: index === 0 ? 'C' : 'SG', inferredRole: false,
      lineup: index < 5 ? 'Expected' : 'Eligible', starts: 18, startWeight: index < 5 ? .95 : .04,
      firstShot: .16, shotTrend: .16, firstShotAccuracy: .49, openingInvolvement: .44, quarterAttempts: 1.4,
      quarterFreeThrows: 1.1, drives: .2, offensiveRebounds: index === 0 ? 1 : .2, putbacks: index === 0 ? .4 : .05,
      teamFirstFieldGoals: .12, teamFirstPoints: .11, gameFirstFieldGoals: .06, gameFirstPoints: .05,
      zones: { rim: .48, paint: .17, midrange: .17, three: .18 }, accuracy: { rim: .64, paint: .45, midrange: .41, three: .39 },
      layupShare: .68, dunkShare: .21,
    }));
    return { games: 12, tip: sample, splitTip: sample, jumper: { ...players[0], record: sample },
      opening: { ...possession }, firstQuarter: { ...possession }, openingDefense: { ...possession }, quarterDefense: { ...possession },
      homeAdvantage: false, openingEfficiency: .45, quarterEfficiency: .52, preTipPoints: { made: 0, total: 12 },
      allowedAccuracy: { rim: .64, paint: .45, midrange: .41, three: .39 },
      afterTip: { fieldGoal: { won: sample, lost: sample }, points: { won: sample, lost: sample } }, players };
  }
  const through = new Date(Date.parse(capturedAt) - 86_400_000).toISOString().slice(0, 10);
  return { ...scope, capturedAt, through, tipMatchup: { made: 0, total: 0 }, teams: { home: team('10'), away: team('20') },
    calibration: { fieldGoal: { team: 1, player: 1, other: .02 }, points: { team: 1, player: 1, other: .03 } } };
}
