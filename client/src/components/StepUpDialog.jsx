import { useEffect, useRef } from 'react';

export default function StepUpDialog({ stepUp, onConfirm, onCancel }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="step-up-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!stepUp.busy) onCancel();
      }}
    >
      <h2 id="step-up-title">🔐 Confirm it's you</h2>
      <p>
        This is a sensitive action, so we need an additional factor. If you have not set one up yet, you can do
        it now.
      </p>
      {stepUp.error && <div className="notice error">{stepUp.error}</div>}
      <div className="row">
        <button className="ghost" disabled={stepUp.busy} onClick={onCancel}>
          Cancel
        </button>
        <button disabled={stepUp.busy} onClick={onConfirm}>
          {stepUp.busy ? 'Waiting for verification…' : 'Verify'}
        </button>
      </div>
    </dialog>
  );
}
