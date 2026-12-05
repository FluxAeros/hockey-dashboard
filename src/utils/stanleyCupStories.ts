export interface CupStory {
  year: number;
  opponent: string;
  series: string;
  mvp?: string;
  headline: string;
  story: string;
}

const CUP_STORIES: Record<string, Record<number, CupStory>> = {
  FLA: {
    2024: {
      year: 2024,
      opponent: "Edmonton Oilers",
      series: "4–3",
      mvp: "Connor McDavid (EDM)",
      headline: "First Cup in Franchise History",
      story:
        "After jumping out to a 3–0 Finals lead and watching Edmonton force a dramatic Game 7, Sam Reinhart's second-period winner and Sergei Bobrovsky's poise sealed Florida's first Stanley Cup on home ice.",
    },
    2025: {
      year: 2025,
      opponent: "Edmonton Oilers",
      series: "4–2",
      mvp: "Sam Bennett",
      headline: "Back-to-Back Champions",
      story:
        "Florida cemented itself as a modern powerhouse in a Finals rematch, riding relentless forechecking, Sam Bennett's playoff scoring surge, and depth scoring to capture consecutive Stanley Cups.",
    },
  },
  VGK: {
    2023: {
      year: 2023,
      opponent: "Florida Panthers",
      series: "4–1",
      mvp: "Jonathan Marchessault",
      headline: "Six Years from Expansion to Champion",
      story:
        "Vegas fulfilled owner Bill Foley's 'Cup in Six' promise with a dominant 9–3 Game 5 clincher, powered by Jack Eichel's playoff debut, Adin Hill's Cinderella run in net, and Marchessault's 13 postseason goals.",
    },
  },
  COL: {
    1996: {
      year: 1996,
      opponent: "Florida Panthers",
      series: "4–0",
      mvp: "Joe Sakic",
      headline: "First Year in Denver, First Cup",
      story:
        "Immediately after relocating from Quebec and acquiring Patrick Roy midseason, Colorado swept Florida—capped by Uwe Krupp's unforgettable triple-overtime winner in Game 4.",
    },
    2001: {
      year: 2001,
      opponent: "New Jersey Devils",
      series: "4–3",
      mvp: "Patrick Roy",
      headline: "After 22 Years, Raymond Bourque!",
      story:
        "Trailing 3–2 in the Finals, Colorado won Games 6 and 7 behind Patrick Roy's third Conn Smythe performance, culminating in Joe Sakic immediately handing the Cup to Ray Bourque.",
    },
    2022: {
      year: 2022,
      opponent: "Tampa Bay Lightning",
      series: "4–2",
      mvp: "Cale Makar",
      headline: "Speed Unmatched",
      story:
        "Going 16–4 through the postseason, the Avalanche dethroned the two-time defending champion Lightning behind Nathan MacKinnon's pace and Cale Makar's electric 29-point Conn Smythe campaign.",
    },
  },
  TBL: {
    2004: {
      year: 2004,
      opponent: "Calgary Flames",
      series: "4–3",
      mvp: "Brad Richards",
      headline: "Lightning Strikes First",
      story:
        "Behind Nikolai Khabibulin, Martin St. Louis's Game 6 double-OT heroics, and Brad Richards' record seven game-winning goals, Tampa Bay outlasted Calgary in a razor-thin Game 7.",
    },
    2020: {
      year: 2020,
      opponent: "Dallas Stars",
      series: "4–2",
      mvp: "Victor Hedman",
      headline: "Champions of the Edmonton Bubble",
      story:
        "One year after a stunning first-round sweep, Tampa Bay rebuilt its grit, survived a five-OT opener against Columbus, and dominated the bubble behind Victor Hedman and Brayden Point.",
    },
    2021: {
      year: 2021,
      opponent: "Montréal Canadiens",
      series: "4–1",
      mvp: "Andrei Vasilevskiy",
      headline: "Back-to-Back in Front of Home Ice",
      story:
        "With Nikita Kucherov returning for the playoffs and Andrei Vasilevskiy posting five series-clinching shutouts, the Lightning lifted the Cup in front of a roaring Amalie Arena.",
    },
  },
  STL: {
    2019: {
      year: 2019,
      opponent: "Boston Bruins",
      series: "4–3",
      mvp: "Ryan O'Reilly",
      headline: "From Last Place in January to Champions",
      story:
        "Dead last in the NHL on January 3, St. Louis turned to rookie goalie Jordan Binnington, rallied around 'Gloria,' and won Game 7 in Boston to end a 52-year championship drought.",
    },
  },
  WSH: {
    2018: {
      year: 2018,
      opponent: "Vegas Golden Knights",
      series: "4–1",
      mvp: "Alex Ovechkin",
      headline: "Ovechkin Finally Lifts the Cup",
      story:
        "After conquering their longtime rival Penguins in Round 2 and rallying past Tampa Bay, Alex Ovechkin led the postseason with 15 goals and delivered Washington its first Stanley Cup.",
    },
  },
  PIT: {
    1991: {
      year: 1991,
      opponent: "Minnesota North Stars",
      series: "4–2",
      mvp: "Mario Lemieux",
      headline: "Super Mario's First Crown",
      story:
        "Returning from back surgery, Mario Lemieux racked up 44 playoff points—including his iconic split-the-defense Game 2 goal—as Pittsburgh blitzed Minnesota 8–0 in Game 6.",
    },
    1992: {
      year: 1992,
      opponent: "Chicago Blackhawks",
      series: "4–0",
      mvp: "Mario Lemieux",
      headline: "Eleven Straight to Repeat",
      story:
        "Playing for late coach 'Badger' Bob Johnson, the Penguins won their final 11 playoff games in a row—sweeping both Boston and Chicago behind Lemieux, Jaromir Jagr, and Ron Francis.",
    },
    2009: {
      year: 2009,
      opponent: "Detroit Red Wings",
      series: "4–3",
      mvp: "Evgeni Malkin",
      headline: "Revenge in Detroit",
      story:
        "One year after losing the Finals to Detroit, Sidney Crosby and Conn Smythe winner Evgeni Malkin led a midseason turnaround under Dan Bylsma, capped by Maxime Talbot's two goals and Marc-André Fleury's last-second save in Game 7.",
    },
    2016: {
      year: 2016,
      opponent: "San Jose Sharks",
      series: "4–2",
      mvp: "Sidney Crosby",
      headline: "The HBK Line & Pure Speed",
      story:
        "Coach Mike Sullivan unlocked a blistering up-tempo style powered by the Hagelin–Bonino–Kessel line, rookie goalie Matt Murray, and Crosby's relentless two-way brilliance.",
    },
    2017: {
      year: 2017,
      opponent: "Nashville Predators",
      series: "4–2",
      mvp: "Sidney Crosby",
      headline: "First Salary-Cap Repeat",
      story:
        "Missing Kris Letang for the entire postseason, Pittsburgh survived two Game 7s (including double-OT against Ottawa) and became the first team in the cap era to win back-to-back Cups.",
    },
  },
  CHI: {
    2010: {
      year: 2010,
      opponent: "Philadelphia Flyers",
      series: "4–2",
      mvp: "Jonathan Toews",
      headline: "Ending a 49-Year Drought",
      story:
        "A young core led by Jonathan Toews, Patrick Kane, and Duncan Keith brought the Cup back to Chicago when Kane's phantom OT wrister in Game 6 slipped past Michael Leighton.",
    },
    2013: {
      year: 2013,
      opponent: "Boston Bruins",
      series: "4–2",
      mvp: "Patrick Kane",
      headline: "17 Seconds in Boston",
      story:
        "After a 24-game season-opening point streak, Chicago trailed late in Game 6 before Bryan Bickell and Dave Bolland scored two goals in 17 seconds to stun TD Garden.",
    },
    2015: {
      year: 2015,
      opponent: "Tampa Bay Lightning",
      series: "4–2",
      mvp: "Duncan Keith",
      headline: "Modern Dynasty Sealed at Home",
      story:
        "Duncan Keith logged nearly 31 minutes a night and scored the Cup-clinching goal in Game 6, giving the Blackhawks three championships in six seasons.",
    },
  },
  LAK: {
    2012: {
      year: 2012,
      opponent: "New Jersey Devils",
      series: "4–2",
      mvp: "Jonathan Quick",
      headline: "Eighth-Seed Juggernaut",
      story:
        "Entering as the No. 8 seed, Los Angeles went 16–4 (and 10–1 on the road) behind Jonathan Quick's absurd .946 SV% to win the franchise's first Stanley Cup.",
    },
    2014: {
      year: 2014,
      opponent: "New York Rangers",
      series: "4–1",
      mvp: "Justin Williams",
      headline: "Reverse Sweep & Three Game 7s",
      story:
        "After climbing out of a 3–0 hole against San Jose and winning three straight Game 7s on the road, Alec Martinez's double-OT winner in Game 5 capped one of the grittiest runs ever.",
    },
  },
  BOS: {
    1970: {
      year: 1970,
      opponent: "St. Louis Blues",
      series: "4–0",
      mvp: "Bobby Orr",
      headline: "The Goal — Flying Through the Air",
      story:
        "Bobby Orr won the Art Ross, Hart, Norris, and Conn Smythe in the same season—immortalized by his diving overtime Cup-winner in Game 4.",
    },
    1972: {
      year: 1972,
      opponent: "New York Rangers",
      series: "4–2",
      mvp: "Bobby Orr",
      headline: "Big Bad Bruins Repeat",
      story:
        "Powered by Phil Esposito and Bobby Orr, Boston overpowered New York in six games to capture their second Cup in three years.",
    },
    2011: {
      year: 2011,
      opponent: "Vancouver Canucks",
      series: "4–3",
      mvp: "Tim Thomas",
      headline: "Three Game 7s & Tim Thomas's Wall",
      story:
        "Surviving Game 7 wars against Montréal, Tampa Bay, and Vancouver, Tim Thomas posted a .940 SV% (including a 37-save Game 7 shutout) to end Boston's 39-year drought.",
    },
  },
  DET: {
    1997: {
      year: 1997,
      opponent: "Philadelphia Flyers",
      series: "4–0",
      mvp: "Mike Vernon",
      headline: "Ending 42 Years of Waiting",
      story:
        "With the Russian Five, Steve Yzerman, and Darren McCarty's legendary Game 4 deke, Detroit swept the Flyers to bring the Cup back to Hockeytown.",
    },
    1998: {
      year: 1998,
      opponent: "Washington Capitals",
      series: "4–0",
      mvp: "Steve Yzerman",
      headline: "Believe — For Vladdie",
      story:
        "Playing all season for injured teammate Vladimir Konstantinov, the Red Wings swept Washington and wheeled Konstantinov onto the ice with the Stanley Cup on his lap.",
    },
    2002: {
      year: 2002,
      opponent: "Carolina Hurricanes",
      series: "4–1",
      mvp: "Nicklas Lidström",
      headline: "Hall of Fame Superteam",
      story:
        "Loaded with Dominik Hašek, Brett Hull, Luc Robitaille, Sergei Fedorov, and Nicklas Lidström under Scotty Bowman, Detroit rolled to its third Cup in six years.",
    },
    2008: {
      year: 2008,
      opponent: "Pittsburgh Penguins",
      series: "4–2",
      mvp: "Henrik Zetterberg",
      headline: "Puck Possession Perfection",
      story:
        "Pavel Datsyuk, Henrik Zetterberg, and Nicklas Lidström (the first European captain to lift the Cup) stifled Pittsburgh's young stars in a masterclass of two-way hockey.",
    },
  },
  ANA: {
    2007: {
      year: 2007,
      opponent: "Ottawa Senators",
      series: "4–1",
      mvp: "Scott Niedermayer",
      headline: "California's First Stanley Cup",
      story:
        "Anchored by Hall of Fame blueliners Scott Niedermayer and Chris Pronger plus Teemu Selänne finally lifting the Cup, Anaheim overwhelmed Ottawa in five games.",
    },
  },
  CAR: {
    2006: {
      year: 2006,
      opponent: "Edmonton Oilers",
      series: "4–3",
      mvp: "Cam Ward",
      headline: "Rookie Cam Ward & Game 7 Glory",
      story:
        "After 22-year-old rookie goalie Cam Ward took over in Round 1, Rod Brind'Amour and Eric Staal held off Edmonton's furious comeback to win Game 7 in Raleigh.",
    },
    2026: {
      year: 2026,
      opponent: "Western Conference Champion",
      series: "4–2",
      headline: "Carolina's Second Stanley Cup",
      story:
        "Built on relentless puck possession and a deep blue line, the Hurricanes broke through their years of contention to bring the Stanley Cup back to Raleigh.",
    },
  },
  NJD: {
    1995: {
      year: 1995,
      opponent: "Detroit Red Wings",
      series: "4–0",
      mvp: "Claude Lemieux",
      headline: "The Trap Stuns Detroit",
      story:
        "Heavy underdogs against the Presidents' Trophy-winning Red Wings, New Jersey's suffocating neutral-zone trap, Martin Brodeur, and Scott Stevens produced a shocking sweep.",
    },
    2000: {
      year: 2000,
      opponent: "Dallas Stars",
      series: "4–2",
      mvp: "Scott Stevens",
      headline: "Arnott in Double Overtime",
      story:
        "Patrik Eliáš found Jason Arnott in double overtime of Game 6 in Dallas as Scott Stevens's punishing physical presence earned him the Conn Smythe Trophy.",
    },
    2003: {
      year: 2003,
      opponent: "Mighty Ducks of Anaheim",
      series: "4–3",
      mvp: "Jean-Sébastien Giguère (ANA)",
      headline: "Home-Ice Dominance",
      story:
        "Every game went to the home team until Martin Brodeur recorded his third shutout of the Finals (and seventh of the playoffs) in Game 7.",
    },
  },
  DAL: {
    1999: {
      year: 1999,
      opponent: "Buffalo Sabres",
      series: "4–2",
      mvp: "Joe Nieuwendyk",
      headline: "Triple Overtime in Buffalo",
      story:
        "Behind Ed Belfour, Mike Modano, and Joe Nieuwendyk's clutch goals, Brett Hull's famous triple-overtime winner in Game 6 delivered Dallas its first Stanley Cup.",
    },
  },
  NYR: {
    1994: {
      year: 1994,
      opponent: "Vancouver Canucks",
      series: "4–3",
      mvp: "Brian Leetch",
      headline: "The 54-Year Curse Ends",
      story:
        "From Mark Messier's Game 6 guarantee against New Jersey to Stéphane Matteau's double-OT winner and Brian Leetch's 34-point Conn Smythe run, New York held off Vancouver in an epic Game 7.",
    },
  },
  MTL: {
    1986: {
      year: 1986,
      opponent: "Calgary Flames",
      series: "4–1",
      mvp: "Patrick Roy",
      headline: "A 20-Year-Old Rookie Named Roy",
      story:
        "Rookie goaltender Patrick Roy stole the postseason with a 1.92 GAA as the Canadiens stunned the league to capture their 23rd Stanley Cup.",
    },
    1993: {
      year: 1993,
      opponent: "Los Angeles Kings",
      series: "4–1",
      mvp: "Patrick Roy",
      headline: "Ten Straight Overtime Wins",
      story:
        "Montréal won an NHL-record 10 consecutive playoff overtime games—plus the infamous Marty McSorley curved-stick call in Game 2—to defeat Wayne Gretzky's Kings.",
    },
  },
  EDM: {
    1984: {
      year: 1984,
      opponent: "New York Islanders",
      series: "4–1",
      mvp: "Mark Messier",
      headline: "Dethroning the Dynasty",
      story:
        "Wayne Gretzky, Mark Messier, Jari Kurri, and Grant Fuhr toppled the four-time defending champion Islanders to launch hockey's most explosive offense into history.",
    },
    1985: {
      year: 1985,
      opponent: "Philadelphia Flyers",
      series: "4–1",
      mvp: "Wayne Gretzky",
      headline: "Gretzky's 47-Point Masterpiece",
      story:
        "Wayne Gretzky set an all-time NHL record with 47 playoff points in just 18 games as Edmonton rolled to a 15–3 postseason record.",
    },
    1987: {
      year: 1987,
      opponent: "Philadelphia Flyers",
      series: "4–3",
      mvp: "Ron Hextall (PHI)",
      headline: "Surviving Ron Hextall in Game 7",
      story:
        "After Philadelphia stormed back from a 3–1 series deficit behind goalie Ron Hextall, Gretzky and Kurri sealed a tense 3–1 Game 7 victory in Edmonton.",
    },
    1988: {
      year: 1988,
      opponent: "Boston Bruins",
      series: "4–0",
      mvp: "Wayne Gretzky",
      headline: "Four Cups in Five Years",
      story:
        "Even a power outage at Boston Garden couldn't slow the Oilers, who went 16–2 in the playoffs and swept Boston in Gretzky's final season in Edmonton.",
    },
    1990: {
      year: 1990,
      opponent: "Boston Bruins",
      series: "4–1",
      mvp: "Bill Ranford",
      headline: "Proving It Without Gretzky",
      story:
        "Captain Mark Messier, the 'Kid Line,' and Conn Smythe goalie Bill Ranford won a fifth Cup in seven years—including a triple-OT Game 1 marathon in Boston.",
    },
  },
  CGY: {
    1989: {
      year: 1989,
      opponent: "Montréal Canadiens",
      series: "4–2",
      mvp: "Al MacInnis",
      headline: "Conquering the Montréal Forum",
      story:
        "Led by Lanny McDonald's iconic mustache and final goal, Theo Fleury, Mike Vernon, and Al MacInnis's booming slapshot, Calgary became the only visiting team ever to win the Cup at the Montréal Forum.",
    },
  },
  NYI: {
    1980: {
      year: 1980,
      opponent: "Philadelphia Flyers",
      series: "4–2",
      mvp: "Bryan Trottier",
      headline: "Bob Nystrom in Overtime",
      story:
        "Bob Nystrom's Game 6 overtime goal sparked one of the greatest dynasties in sports history, led by Mike Bossy, Bryan Trottier, Denis Potvin, and Billy Smith.",
    },
    1981: {
      year: 1981,
      opponent: "Minnesota North Stars",
      series: "4–1",
      mvp: "Butch Goring",
      headline: "Cruising to Back-to-Back",
      story:
        "The Islanders lost only three games all postseason, rolling past Minnesota behind Butch Goring's relentless two-way play and Mike Bossy's scoring touch.",
    },
    1982: {
      year: 1982,
      opponent: "Vancouver Canucks",
      series: "4–0",
      mvp: "Mike Bossy",
      headline: "Three-Peat Sweep",
      story:
        "After escaping Pittsburgh in a Round 1 Game 5 overtime thriller, New York swept Vancouver with Mike Bossy netting 17 playoff goals.",
    },
    1983: {
      year: 1983,
      opponent: "Edmonton Oilers",
      series: "4–0",
      mvp: "Billy Smith",
      headline: "Four in a Row — 19 Straight Series",
      story:
        "Billy Smith and the veteran Islanders shut down Wayne Gretzky's high-flying Oilers in a four-game sweep to win their 19th consecutive playoff series.",
    },
  },
  PHI: {
    1974: {
      year: 1974,
      opponent: "Boston Bruins",
      series: "4–2",
      mvp: "Bernie Parent",
      headline: "First Expansion Team to Win the Cup",
      story:
        "The 'Broad Street Bullies'—led by Bobby Clarke and Bernie Parent's 1–0 Game 6 shutout—became the first post-1967 expansion franchise to lift the Stanley Cup.",
    },
    1975: {
      year: 1975,
      opponent: "Buffalo Sabres",
      series: "4–2",
      mvp: "Bernie Parent",
      headline: "Fog Game & Back-to-Back",
      story:
        "Surviving the famous fog-shrouded Game 3 in Buffalo, Bernie Parent won his second straight Conn Smythe with another Cup-clinching shutout in Game 6.",
    },
  },
  TOR: {
    1962: {
      year: 1962,
      opponent: "Chicago Black Hawks",
      series: "4–2",
      headline: "Punch Imlach's Dynasty Begins",
      story:
        "Johnny Bower, Dave Keon, and Frank Mahovlich ended an 11-year drought and sparked three consecutive Stanley Cup championships in Toronto.",
    },
    1963: {
      year: 1963,
      opponent: "Detroit Red Wings",
      series: "4–1",
      headline: "Back-to-Back at Maple Leaf Gardens",
      story:
        "Toronto finished first overall in the regular season and handled Detroit in five games behind airtight team defense and goaltending.",
    },
    1964: {
      year: 1964,
      opponent: "Detroit Red Wings",
      series: "4–3",
      headline: "Bobby Baun's Broken-Ankle Goal",
      story:
        "Defenseman Bobby Baun famously returned on a fractured ankle to score the Game 6 overtime winner before Toronto shut out Detroit 4–0 in Game 7 for a three-peat.",
    },
    1967: {
      year: 1967,
      opponent: "Montréal Canadiens",
      series: "4–2",
      mvp: "Dave Keon",
      headline: "Last Champions of the Original Six",
      story:
        "An underdog veteran roster featuring Terry Sawchuk, Johnny Bower, and Conn Smythe winner Dave Keon upset Montréal in six games in the final Original Six season.",
    },
  },
};

/**
 * Returns a curated championship story for any team & Stanley Cup year,
 * with a clean historical fallback for classic pre-expansion Cup runs.
 */
export function getCupStory(teamAbbr: string, year: number, teamName: string): CupStory {
  const abbr = teamAbbr.toUpperCase();
  const curated = CUP_STORIES[abbr]?.[year];
  if (curated) return curated;

  if (abbr === "MTL" && year >= 1956 && year <= 1960) {
    return {
      year,
      opponent: "Original Six Finals",
      series: "Dynasty Era",
      headline: "The Five-in-a-Row Canadiens Dynasty",
      story:
        `Part of Montréal's untouchable NHL-record run of five straight Stanley Cups (1956–1960), led by Maurice Richard, Jean Béliveau, Bernie Geoffrion, Doug Harvey, and Jacques Plante.`,
    };
  }
  if (abbr === "MTL" && year >= 1976 && year <= 1979) {
    return {
      year,
      opponent: "1970s Dynasty Finals",
      series: "Dynasty Era",
      headline: "Scotty Bowman's Four-Peat Juggernaut",
      story:
        `One of four consecutive championships (1976–1979) by one of the most dominant rosters in hockey history—featuring Guy Lafleur, Ken Dryden, Larry Robinson, and Bob Gainey.`,
    };
  }
  if (abbr === "DET" && year >= 1950 && year <= 1955) {
    return {
      year,
      opponent: "Original Six Finals",
      series: "Dynasty Era",
      headline: "The Production Line Era",
      story:
        `Part of Detroit's 1950s juggernaut (four Cups in six years) powered by Gordie Howe, Ted Lindsay, Sid Abel, Red Kelly, and Terry Sawchuk.`,
    };
  }
  if (abbr === "TOR" && year >= 1947 && year <= 1951) {
    return {
      year,
      opponent: "Original Six Finals",
      series: "Dynasty Era",
      headline: "First Three-Peat & Late-40s Powerhouse",
      story:
        `Toronto captured four Stanley Cups in five years (1947–1951), anchored by Ted Kennedy, Syl Apps, Max Bentley, and Turk Broda.`,
    };
  }

  return {
    year,
    opponent: "Stanley Cup Final",
    series: "Champions",
    headline: `${year} Stanley Cup Champions`,
    story:
      `A landmark championship season in ${teamName} history, raising the Stanley Cup banner for ${year} and cementing that roster in franchise lore.`,
  };
}
