export default function VerifyEmailBanner({ email, busy, onResend, onRecheck }) {
  return (
    <div className="notice warn">
      <span>
        Verify <strong>{email}</strong> to place orders. You can keep browsing the menu.
      </span>
      <span className="actions">
        <button className="ghost" disabled={busy} onClick={onResend}>
          Resend email
        </button>
        <button disabled={busy} onClick={onRecheck}>
          I've verified it
        </button>
      </span>
    </div>
  );
}
