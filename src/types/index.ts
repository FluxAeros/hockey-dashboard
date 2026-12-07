export interface TeamInfo {
  id: number;
  abbrev: string;
  score?: number;
  name?: { default: string };
  logo?: string;
}

export interface TVBroadcast {
  id?: number;
  market?: string; // "N" (National), "H" (Home), "A" (Away)
  countryCode?: string;
  network?: string;
  sequenceNumber?: number;
}

export interface NHLGame {
  id: number;
  gameType: number;
  gameState: string;
  startTimeUTC: string;
  awayTeam: TeamInfo;
  homeTeam: TeamInfo;
  venue?: { default?: string };
  tvBroadcasts?: TVBroadcast[];
  clock?: {
    timeRemaining?: string;
    secondsRemaining?: number;
    running?: boolean;
    inIntermission?: boolean;
  };
  periodDescriptor?: {
    number?: number;
    periodType?: string;
  };
  winProbability?: {
    homeProb: number;
    awayProb: number;
  } | null;
}

export interface Shot {
  event_id?: number | string;
  period?: number;
  time_in_period?: string;
  raw_x: number | null;
  raw_y: number | null;
  xg: number;
  is_goal: number;
  is_sog?: number;
  event_type?: "shot-on-goal" | "missed-shot" | "goal" | string;
  team_id: number | null;
  distance: number | null;
  angle: number | null;
  is_rebound: number;
  is_rush: number;
  shot_type: string;
}

export interface PlayEvent {
  id: number | string;
  sortOrder: number;
  type: string;
  category: "goal" | "penalty" | "shot" | "hit" | "faceoff" | "turnover" | "stoppage" | "period" | "other" | string;
  isKeyEvent: boolean;
  period: number;
  periodType?: string;
  periodLabel: string;
  timeInPeriod: string;
  timeRemaining: string;
  teamId?: number | null;
  teamAbbr: string;
  headline: string;
  subtext?: string;
  playerName?: string;
  playerHeadshot?: string | null;
  zoneCode?: string | null;
}

export interface GameStats {
  homeXG: number;
  awayXG: number;
  homeShots: number;
  awayShots: number;
  homeGoals: number;
  awayGoals: number;
}

export interface OpponentMatchup {
  id: number;
  name: string;
  overlap_seconds: number;
}

export interface PenaltyInfo {
  eventId?: number | string;
  playerId: number;
  playerName: string;
  sweaterNumber?: number;
  positionCode?: string;
  headshot: string;
  teamId?: number;
  teamAbbr?: string;
  infraction: string;
  durationMinutes: number;
  timeRemaining?: string;
  secondsRemaining?: number;
  isMajor?: boolean;
  isCoincidental?: boolean;
  category?: "minor" | "double-minor" | "major" | string;
}

export interface MisconductInfo {
  eventId?: number | string;
  playerId: number;
  playerName: string;
  sweaterNumber?: number;
  positionCode?: string;
  headshot: string;
  teamId?: number;
  teamAbbr?: string;
  infraction: string;
  durationMinutes: number;
  category: "misconduct" | "ejection" | string;
  isEjection: boolean;
  timeRemaining?: string;
  secondsRemaining?: number;
  period?: number;
  timeInPeriod?: string;
}

export interface PowerPlayInfo {
  hasPowerPlay: boolean;
  ppTeamAbbr: string;
  ppTeamId?: number;
  advantage: string; // e.g. "5-on-4", "5-on-3", "4-on-4"
  shortHandedTeamAbbr: string;
  shortHandedTeamId?: number;
  awaySkaters?: number;
  homeSkaters?: number;
  isFourOnFour?: boolean;
  clockRunning?: boolean;
  inIntermission?: boolean;
  penalty?: PenaltyInfo | null;
  penalties?: PenaltyInfo[];
  misconducts?: MisconductInfo[];
}

export interface TimeoutsInfo {
  homeRemaining: number;
  awayRemaining: number;
}

export interface ShootoutAttempt {
  eventId?: number | string;
  round: number;
  playerId: number;
  playerName: string;
  sweaterNumber?: number;
  headshot?: string;
  result: "goal" | "miss" | string;
  shotType?: string;
}

export interface ShootoutInfo {
  isShootout: boolean;
  awayGoals: number;
  homeGoals: number;
  awayAttempts: ShootoutAttempt[];
  homeAttempts: ShootoutAttempt[];
}

export interface GoalieGameStat {
  playerId?: number;
  name: string;
  sweaterNumber?: number;
  headshot?: string;
  toi: string;
  saves: number;
  shotsAgainst: number;
  goalsAgainst: number;
  savePctg?: number | null;
  starter?: boolean;
  decision?: string | null;
}

export interface GameInsights {
  gameId: string;
  linescore: {
    byPeriod: Array<{
      period: number;
      periodType: string;
      awayGoals: number;
      homeGoals: number;
      awaySog?: number | null;
      homeSog?: number | null;
    }>;
    totals: {
      awayGoals: number;
      homeGoals: number;
      awaySog: number;
      homeSog: number;
    };
  };
  teamStats: Record<string, { away: string | number | null; home: string | number | null }>;
  goalies: {
    away: GoalieGameStat[];
    home: GoalieGameStat[];
  };
  seasonSeries: {
    awayWins: number;
    homeWins: number;
    games: Array<{
      id: number;
      date: string;
      gameState: string;
      awayAbbr: string;
      homeAbbr: string;
      awayScore?: number | null;
      homeScore?: number | null;
    }>;
  };
  threeStars: Array<{
    star: number;
    playerId?: number;
    name: string;
    teamAbbr?: string;
    position?: string;
    sweaterNo?: number;
    headshot?: string;
    goals?: number;
    assists?: number;
    points?: number;
    savePctg?: number;
    goalsAgainstAverage?: number;
  }>;
  scoringSummary: Array<{
    period?: number;
    periodType?: string;
    goals: Array<{
      playerId?: number;
      scorer: string;
      headshot?: string;
      teamAbbr: string;
      timeInPeriod: string;
      strength?: string;
      goalsToDate?: number;
      assists: string[];
      awayScore?: number;
      homeScore?: number;
    }>;
  }>;
  coaches: {
    away?: string | null;
    home?: string | null;
  };
}

export interface TeamRankingEntry {
  abbr: string;
  ppPct: number;
  ppRank: number;
  pkPct: number;
  pkRank: number;
  gfPerGame: number;
  gfRank: number;
  gaPerGame: number;
  gaRank: number;
  foPct: number;
  foRank: number;
  shotsForPerGame?: number;
  shotsAgainstPerGame?: number;
  gamesPlayed?: number;
  wins?: number;
  losses?: number;
  otLosses?: number;
  points?: number;
  pointPctg?: number;
  divisionRank?: number;
  leagueRank?: number;
  streakCode?: string;
  streakCount?: number;
}

export interface TeamCoachInfo {
  teamAbbr: string;
  headCoach?: string | null;
  lastUpdatedGameDate?: string | null;
  seasonRecord?: {
    gamesPlayed: number;
    wins: number;
    losses: number;
    otLosses: number;
    points: number;
    pointPctg: number;
    homeRecord: string;
    roadRecord: string;
    l10Record: string;
  };
}

export interface InjuryItem {
  id?: number;
  sourceKey: string;
  teamAbbr: string;
  playerName: string;
  position?: string | null;
  status: string;
  shortComment?: string | null;
  longComment?: string | null;
  returnDate?: string | null;
  headshot?: string | null;
  isActive: boolean;
  statusChangedAt?: string | null;
  updatedAt?: string | null;
}

export interface NewsArticleItem {
  id?: number;
  guid: string;
  title: string;
  url: string;
  source: string;
  summary?: string | null;
  publishedAt?: string | null;
  teams: string[];
}

export interface LifetimeMatchup {
  pairKey: string;
  seasonsSpan: string;
  totalGames: number;
  playoffGames: number;
  teams: Record<
    string,
    {
      wins: number;
      losses: number;
      otLosses: number;
      goalsFor: number;
    }
  >;
  recentMeetings: Array<{
    id: number;
    date: string;
    gameType: number;
    awayAbbr: string;
    homeAbbr: string;
    awayScore: number;
    homeScore: number;
    lastPeriodType?: string;
  }>;
}

export interface PlayerCardData {
  id: number;
  name: string;
  position: string;
  opponents: OpponentMatchup[];
}

export interface TeamMatchups {
  id: number;
  players: PlayerCardData[];
}

export interface MatchupsResponse {
  team1?: TeamMatchups;
  team2?: TeamMatchups;
}

export interface StandingItem {
  conferenceAbbrev: string;
  conferenceName: string;
  divisionAbbrev: string;
  divisionName: string;
  divisionSequence: number;
  conferenceSequence: number;
  leagueSequence: number;
  wildcardSequence: number;
  gamesPlayed: number;
  wins: number;
  otWins?: number;
  losses: number;
  otLosses: number;
  points: number;
  pointPctg: number;
  regulationWins: number;
  regulationPlusOtWins: number;
  goalFor: number;
  goalAgainst: number;
  goalDifferential: number;
  streakCode: string;
  streakCount: number;
  l10Wins: number;
  l10Losses: number;
  l10OtLosses: number;
  clinchIndicator?: string;
  teamAbbrev: { default: string };
  teamName: { default: string };
  teamCommonName: { default: string };
  teamLogo: string;
}

export interface StandingsResponse {
  standingsDateTimeUtc?: string;
  standings: StandingItem[];
}

export interface StandingsHistoryPoint {
  pts: number;
  gp: number;
  pct: number;
  div?: number;
  conf?: number;
  lg?: number;
  gd?: number;
}

export interface StandingsHistoryResponse {
  seasonId?: number | null;
  dates: string[];
  teams: Record<string, Array<StandingsHistoryPoint | null>>;
}

export interface User {
  id: number;
  username: string;
  email: string;
  is_admin?: boolean;
  favorites?: string[];
  created_at?: string;
}

export interface FeedbackItem {
  id: number;
  user_id?: number | null;
  username?: string | null;
  email?: string | null;
  category: "feature" | "bug" | "general" | "data" | string;
  rating?: number | null;
  message: string;
  status: "new" | "in_review" | "resolved" | "archived" | string;
  created_at?: string;
}

export interface AdminAnalyticsSummary {
  users: {
    total: number;
    new_today: number;
    new_7d: number;
    active_today: number;
    active_7d: number;
  };
  pageviews: {
    total: number;
    today: number;
    last_7d: number;
    top_pages: Array<{ path: string; count: number }>;
    device_breakdown: {
      desktop: number;
      mobile: number;
    };
  };
  top_teams: Array<{ team_abbrev: string; count: number }>;
  feedback: {
    total: number;
    new: number;
    resolved: number;
    recent: FeedbackItem[];
  };
}
