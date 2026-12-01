import { useEffect, useRef, type ReactNode } from "react";
import { classes } from "../ui/classes";
import { CloseIcon } from "../ui/icons";

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  labelId: string;
  title: ReactNode;
  formRef?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  variant?: "sheet" | "clipboard" | "form" | "order" | "badge";
};

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

// A popup is paper: a ruled sheet, a clipboard, a form, an order or a badge.
// It is a native modal dialog, so the browser dims the page, keeps focus
// inside and closes it on Esc. On a phone the stylesheet turns it into a
// bottom sheet whose actions stick to the foot.
export function Dialog({ open, onClose, labelId, title, formRef, children, actions, variant = "sheet" }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  // The close event fires after the browser closes the dialog, so the
  // handler reads the latest props from here rather than from a stale render.
  const latest = useRef({ open, onClose });
  // Where the press began, so a drag from inside the sheet that ends on the
  // backdrop (selecting a command, say) does not close the dialog.
  const pressedBackdrop = useRef(false);

  useEffect(() => {
    latest.current = { open, onClose };
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
      // The title goes first so a screen reader reads it, and it has no ring
      // because the visitor did not choose it. Tab then walks the content,
      // the actions and last "Close".
      heading.current?.focus({ preventScroll: true });
    } else if (!open && d.open) {
      d.close();
    }
  }, [open, onClose]);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const onClosed = () => {
      // Tell the owner only when the visitor closed it. When the owner set
      // open to false itself, it already knows.
      if (latest.current.open) latest.current.onClose();
      const o = opener.current;
      opener.current = null;
      // A dialog closed by Back sits in the leaving page, which the
      // Page_Stage has made inert. Focus must stay on the new screen.
      if (o && o.isConnected && !o.closest("[inert]")) o.focus({ preventScroll: true });
    };
    d.addEventListener("close", onClosed);
    return () => d.removeEventListener("close", onClosed);
  }, []);

  return (
    <dialog
      ref={dialog}
      className={classes("dlg", `dlg-v-${variant}`)}
      aria-labelledby={labelId}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === dialog.current;
      }}
      onKeyDown={(e) => {
        // Tab loops inside the sheet. A modal dialog makes the page inert, but
        // without this the browser still gives focus to the page body once a round.
        if (e.key !== "Tab") return;
        const items = [...(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => el.offsetParent !== null);
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;
        const at = document.activeElement;
        if (e.shiftKey && (at === first || at === heading.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && at === last) {
          e.preventDefault();
          first.focus();
        }
      }}
      onClick={(e) => {
        // The sheet fills the dialog box, so a click whose target is the
        // dialog itself landed on the backdrop.
        if (e.target === dialog.current && pressedBackdrop.current) dialog.current.close();
        pressedBackdrop.current = false;
      }}
    >
      <div className="dlg-sheet on-paper">
        <div className="dlg-clip" aria-hidden="true" />
        {formRef && <p className="dlg-ref">{formRef}</p>}
        <h2 ref={heading} id={labelId} className="dlg-title" tabIndex={-1}>
          {title}
        </h2>
        <div className="dlg-body">{children}</div>
        {actions && <div className="dlg-actions">{actions}</div>}
        {/* Last in the markup so it is last in the tab order; the stylesheet draws it top right. */}
        <button type="button" className="dlg-x" onClick={() => dialog.current?.close()}>
          <CloseIcon />
          Close
        </button>
      </div>
    </dialog>
  );
}
