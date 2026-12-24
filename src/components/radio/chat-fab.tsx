export function unreadBadgeLabel(count: number): string | null {
  if (count <= 0) return null;
  return count > 99 ? "99+" : String(count);
}

/** Circular radio-screen chat entry: dark disc, blue bubble, coral unread badge. */
export function ChatFab({
  unread,
  onClick,
}: {
  unread: number;
  onClick: () => void;
}) {
  const badge = unreadBadgeLabel(unread);
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={badge ? `เปิดแชท มีข้อความใหม่ ${badge}` : "เปิดแชท"}
      className="chat-fab"
    >
      <svg viewBox="0 0 48 48" width="28" height="28" aria-hidden="true">
        <path
          fill="#2F80FF"
          d="M24 8.5c-8.7 0-15.8 5.7-15.8 12.8 0 4.1 2.4 7.8 6.2 10.2l-1.7 6.3c-.2.8.7 1.4 1.4.9l6.6-4.2c1.1.2 2.2.3 3.3.3 8.7 0 15.8-5.7 15.8-12.8S32.7 8.5 24 8.5z"
        />
      </svg>
      {badge ? <span className="chat-fab-badge">{badge}</span> : null}
    </button>
  );
}
