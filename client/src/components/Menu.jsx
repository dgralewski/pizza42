import { money } from '../api.js';

export default function Menu({ menu, cart, onChange, marketing }) {
  const favorite = marketing?.favorite_category;
  const sorted = [...menu].sort((a, b) => (b.category === favorite) - (a.category === favorite));

  return (
    <section>
      <h2>Menu</h2>
      {(favorite || marketing?.campaign) && (
        <p className="promo">
          {favorite && (
            <>
              Picked for you: <strong>{favorite}</strong> first.{' '}
            </>
          )}
          {marketing.campaign && (
            <>
              Your code: <strong>{marketing.campaign}</strong>
            </>
          )}
        </p>
      )}
      <div className="grid">
        {sorted.map((p) => (
          <article key={p.id} className={`card pizza ${p.category === favorite ? 'favorite' : ''}`}>
            <span className="emoji" aria-hidden="true">
              {p.emoji}
            </span>
            <h3>{p.name}</h3>
            <p className="muted">{p.description}</p>
            <div className="row">
              <strong>{money(p.priceCents)}</strong>
              <div className="qty">
                <button
                  className="ghost"
                  disabled={!cart[p.id]}
                  onClick={() => onChange(p.id, -1)}
                  aria-label={`Remove ${p.name}`}
                >
                  −
                </button>
                <span>{cart[p.id] ?? 0}</span>
                <button onClick={() => onChange(p.id, 1)} aria-label={`Add ${p.name}`}>
                  +
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
