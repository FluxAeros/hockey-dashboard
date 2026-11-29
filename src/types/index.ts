export interface TeamInfo {
  id: number;
  abbrev: string;
  score?: number;
  name?: { default: string };
}

export interface NHLGame {
  id: number;
  gameType: number;
  gameState: string;
  startTimeUTC: string;
  awayTeam: TeamInfo;
  homeTeam: TeamInfo;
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
  playerId: number;
  playerName: string;
  sweaterNumber?: number;
  positionCode?: string;
  headshot: string;
  infraction: string;
  durationMinutes: number;
  timeRemaining?: string;
  secondsRemaining?: number;
}

export interface PowerPlayInfo {
  hasPowerPlay: boolean;
  ppTeamAbbr: string;
  ppTeamId?: number;
  advantage: string; // e.g. "5-on-4"
  shortHandedTeamAbbr: string;
  shortHandedTeamId?: number;
  clockRunning?: boolean;
  inIntermission?: boolean;
  penalty?: PenaltyInfo | null;
}

export interface TimeoutsInfo {
  homeRemaining: number;
  awayRemaining: number;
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
