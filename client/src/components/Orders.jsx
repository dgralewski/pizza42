import { money } from '../api.js';

export default function Orders({ orders }) {
  return (
    <section className="card">
      <h2>Order history</h2>
      {orders.length === 0 && <p className="muted">No orders yet.</p>}
      {orders.map((o) => (
        <div className="row" key={o.id}>
          <span>
            <code>{o.id.slice(0, 8)}</code> {o.lines.map((l) => `${l.quantity} × ${l.name}`).join(', ')}
            <span className="tag">{o.paymentMethod === 'cash' ? 'cash' : 'card'}</span>
          </span>
          <strong>{money(o.totalCents)}</strong>
        </div>
      ))}
    </section>
  );
}
