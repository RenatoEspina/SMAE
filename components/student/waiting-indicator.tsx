export interface StudentWaitingIndicatorProps {
  slow?: boolean;
}

export function StudentWaitingIndicator({ slow = false }: StudentWaitingIndicatorProps) {
  return (
    <div className="thinking-status" role="status">
      <div className="thinking-indicator" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <p className="thinking-text">Preparando tu respuesta…</p>
      {slow && (
        <p className="thinking-subtext">Esto puede tardar hasta un par de minutos.</p>
      )}
    </div>
  );
}
