import { useLayoutEffect, useRef, useState } from "react";

export default function DeactivateProductDialog({ selection, fallbackFocus, onConfirm, onDismiss }) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const confirmRef = useRef(null);
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    cancelRef.current.focus({ preventScroll: true });
    return () => {
      dialog.close();
      const destination = selection.trigger.isConnected ? selection.trigger : fallbackFocus.current;
      destination?.focus({ preventScroll: true });
    };
  }, [selection.trigger, fallbackFocus]);

  function cancel() {
    if (!submitting.current) onDismiss();
  }

  async function confirm() {
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError(null);
    try {
      await onConfirm(selection.id);
      onDismiss();
    } catch (err) {
      setError(err.message || "Could not deactivate the product. Please try again.");
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <dialog ref={dialogRef} role="alertdialog" aria-modal="true" aria-labelledby="deactivate-product-title" aria-describedby="deactivate-product-message"
      onCancel={(event) => { event.preventDefault(); cancel(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          cancel();
          return;
        }
        if (event.key !== "Tab") return;
        event.preventDefault();
        (document.activeElement === cancelRef.current ? confirmRef.current : cancelRef.current).focus();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-line bg-card p-5 text-ink shadow-xl backdrop:bg-ink/45 sm:p-6">
      <h2 id="deactivate-product-title" className="font-display text-xl font-semibold">Deactivate product</h2>
      <p id="deactivate-product-message" className="mt-2 break-words text-sm text-ink-soft">
        Hide ‘{selection.name}’ from the storefront? Its product record will be kept.
      </p>
      {error && <p role="alert" className="mt-4 rounded-lg border border-wine/25 bg-wine-soft px-3 py-2 text-sm text-wine">{error}</p>}
      <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end">
        <button ref={cancelRef} type="button" aria-disabled={pending} onClick={cancel}
          className="min-h-11 rounded-full border border-line bg-paper px-4 text-sm font-medium hover:border-ink-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-moss aria-disabled:opacity-50">
          Cancel
        </button>
        <button ref={confirmRef} type="button" aria-disabled={pending} onClick={confirm}
          className="min-h-11 rounded-full bg-wine px-4 text-sm font-semibold text-paper hover:bg-wine/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wine aria-disabled:opacity-70">
          <span aria-live="polite">{pending ? "Deactivating…" : "Deactivate product"}</span>
        </button>
      </div>
    </dialog>
  );
}
