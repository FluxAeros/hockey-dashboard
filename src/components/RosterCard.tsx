import { motion } from "framer-motion";

export interface RosterPlayer {
  id: number;
  firstName: { default: string };
  lastName: { default: string };
  sweaterNumber: number;
  positionCode: string;
  headshot: string;
}

const cardVariants = {
  hidden: { opacity: 0, y: 20, scale: 0.95 },
  visible: (i: number) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      delay: Math.min(i * 0.025, 0.3),
      type: "spring" as const,
      stiffness: 290,
      damping: 24,
      mass: 0.75,
    },
  }),
};

interface RosterCardProps {
  player: RosterPlayer;
  onClick: (player: RosterPlayer) => void;
  index?: number;
  injuryStatus?: string | null;
}

export function RosterCard({ player, onClick, index = 0, injuryStatus }: RosterCardProps) {
  const injLow = (injuryStatus || "").toLowerCase();
  const injShort = injLow.includes("day")
    ? "DTD"
    : injLow.includes("ir") || injLow.includes("reserve")
      ? "IR"
      : injuryStatus
        ? "OUT"
        : null;
  const injCls = injShort === "DTD" ? "dtd" : injShort === "IR" ? "ir" : "out";
  const numStr = player.sweaterNumber != null ? String(player.sweaterNumber) : "--";

  return (
    <motion.button
      custom={index}
      variants={cardVariants}
      initial="hidden"
      animate="visible"
      onClick={() => onClick(player)}
      className="rc-card"
      whileHover={{
        y: -5,
        transition: { type: "spring", stiffness: 380, damping: 22 },
      }}
      whileTap={{ scale: 0.97, transition: { type: "spring", stiffness: 500, damping: 25 } }}
    >
      {/* Portrait Stage with Team Spotlight & Giant Ghosted Jersey Number */}
      <div className="rc-stage">
        <span className="rc-bg-num" aria-hidden="true">
          {numStr}
        </span>

        {/* Top-left: Clean jersey number tag */}
        <span className="rc-num-tag">#{numStr}</span>

        {/* Top-right: Injury pill (zero overlap!) */}
        {injShort && (
          <span className={`rc-inj-pill ${injCls}`} title={`Injury status: ${injuryStatus}`}>
            {injShort}
          </span>
        )}

        <img
          src={player.headshot}
          alt={`${player.firstName.default} ${player.lastName.default}`}
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
          className="rc-avatar"
        />
      </div>

      {/* Hockey Sweater Hem Double-Stripe */}
      <div className="rc-stripe" aria-hidden="true" />

      {/* Nameplate */}
      <div className="rc-info">
        <div className="rc-name">
          <span className="rc-first">{player.firstName.default}</span>
          <span className="rc-last">{player.lastName.default}</span>
        </div>
        <span className="rc-pos">{player.positionCode}</span>
      </div>
    </motion.button>
  );
}
