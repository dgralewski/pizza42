import { useState } from 'react';
import { money } from '../api.js';

export default function Cart({ lines, savedCard, isLoading, isAuthenticated, busy, onOrder, onLogin }) {
  const [method, setMethod] = useState('cash');
  const total = lines.reduce((sum, l) => sum + l.quantity * l.priceCents, 0);

  return (
    <section className="card">
      <h2>Your order</h2>
      {lines.length === 0 && <p className="muted">Add a pizza from the menu.</p>}
      {lines.map((l) => (
        <div className="row" key={l.id}>
          <span>
            {l.quantity} × {l.name}
          </span>
          <span>{money(l.quantity * l.priceCents)}</span>
        </div>
      ))}
      {lines.length > 0 && (
        <div className="row total">
          <span>Total</span>
          <span>{money(total)}</span>
        </div>
      )}

      {isAuthenticated ? (
        <>
          <fieldset>
            <legend>Payment</legend>
            <label>
              <input type="radio" name="pay" checked={method === 'cash'} onChange={() => setMethod('cash')} />
              Cash on delivery
            </label>
            <label>
              <input
                type="radio"
                name="pay"
                checked={method === 'saved_card'}
                onChange={() => setMethod('saved_card')}
              />
              {savedCard ? `${savedCard.brand} •••• ${savedCard.last4}` : 'Saved card'}
              <span className="tag">MFA</span>
            </label>
          </fieldset>
          {/* Deliberately not disabled for unverified users: the API is the gate. */}
          <button className="wide" disabled={busy || lines.length === 0} onClick={() => onOrder(method)}>
            {busy ? 'Working…' : 'Place order'}
          </button>
        </>
      ) : (
        <button className="wide" disabled={isLoading} onClick={onLogin}>
          Log in to order
        </button>
      )}
    </section>
  );
}
