/**
 * A card whose body can be folded away. Uses the native <details> element, so it works without
 * JavaScript and keeps every control in the DOM (nothing is removed, only hidden while folded).
 * The chip shows the status while the card is folded.
 */
export function CollapsibleCard({
  title,
  chip,
  defaultOpen = true,
  className = "",
  nested = false,
  children,
}: {
  title: string;
  chip?: string | null;
  defaultOpen?: boolean;
  className?: string;
  nested?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details className={`card collapsible${nested ? " nested" : ""}${className ? ` ${className}` : ""}`} open={defaultOpen}>
      <summary className="collapsibleHead">
        <span className="collapsibleTitle">{title}</span>
        {chip ? <span className="collapsibleChip">{chip}</span> : null}
        <span className="collapsibleChev" aria-hidden="true">▾</span>
      </summary>
      <div className="collapsibleBody">{children}</div>
    </details>
  );
}
