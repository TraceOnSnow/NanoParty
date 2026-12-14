import { type ReactNode, useEffect, useRef } from "react";

/**
 * A panel the player asked for: slides up from the bottom on a phone, sits in the middle on a wide
 * screen. For reference material and rare decisions, so the screen underneath need not carry them.
 * Closes on Esc, on a tap outside, and on its own button.
 */
export function Sheet(props: { title: string; open: boolean; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (props.open && !el.open) el.showModal();
    if (!props.open && el.open) el.close();
  }, [props.open]);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc already closes a dialog; the click is the tap outside
    <dialog
      ref={ref}
      className="sheet"
      aria-label={props.title}
      onClose={props.onClose}
      onClick={(e) => e.target === ref.current && props.onClose()}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2>{props.title}</h2>
          <button type="button" className="sheet-close" onClick={props.onClose}>
            关闭
          </button>
        </header>
        {props.children}
      </div>
    </dialog>
  );
}
