import { ExternalLink, Newspaper } from "lucide-react";
import type { NewsArticleItem } from "../types";

interface NewsFeedCardProps {
  articles: NewsArticleItem[];
  title?: string;
  emptyMessage?: string;
  loading?: boolean;
  headerAction?: React.ReactNode;
}

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "";
  const dt = new Date(iso.endsWith("Z") ? iso : `${iso}Z`);
  if (isNaN(dt.getTime())) return "";
  const diffMin = Math.floor((Date.now() - dt.getTime()) / 60000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function NewsFeedCard({
  articles,
  title = "Latest Hockey News",
  emptyMessage = "No recent headlines available right now.",
  loading = false,
  headerAction,
}: NewsFeedCardProps) {
  return (
    <section className="news-card">
      <div className="news-card-header">
        <div className="news-card-title">
          <Newspaper size={15} />
          <span>{title}</span>
        </div>
        {headerAction}
      </div>

      {loading && articles.length === 0 ? (
        <div className="news-empty">Loading latest headlines…</div>
      ) : articles.length === 0 ? (
        <div className="news-empty">{emptyMessage}</div>
      ) : (
        <div className="news-list">
          {articles.map((art) => (
            <a
              key={art.guid}
              href={art.url}
              target="_blank"
              rel="noopener noreferrer"
              className="news-item"
            >
              <div className="news-item-body">
                <div className="news-item-title">{art.title}</div>
                <div className="news-item-meta">
                  <span className="news-source">{art.source}</span>
                  {art.publishedAt && (
                    <>
                      <span>·</span>
                      <span>{formatRelativeTime(art.publishedAt)}</span>
                    </>
                  )}
                  {art.teams.slice(0, 3).map((t) => (
                    <span key={t} className="news-team-chip">
                      {t}
                    </span>
                  ))}
                </div>
              </div>
              <ExternalLink size={14} className="news-ext-icon" />
            </a>
          ))}
        </div>
      )}
    </section>
  );
}
