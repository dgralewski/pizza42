import { useState } from 'react';
import { CLAIMS } from '../config.js';

const CONSENT_LABELS = {
  granted: 'Yes, personalized offers',
  declined: 'No, not personalized',
  not_asked: 'Not asked yet',
};
const SOURCE_LABELS = {
  cdp: 'Marketing platform',
  cdp_cache: 'Marketing platform (cached)',
  mock: 'Mock data',
  fallback: 'Default (platform unavailable)',
};

export default function AccountPanel({ user, profile, busy, onSaveAddress }) {
  const [draft, setDraft] = useState(null); // null = not editing
  const consent = user[CLAIMS.marketingConsent];
  const marketing = user[CLAIMS.marketing];

  const save = async (e) => {
    e.preventDefault();
    if (await onSaveAddress(draft)) setDraft(null);
  };

  return (
    <section className="card">
      <h2>Your account</h2>
      <dl>
        <dt>Customer ID</dt>
        <dd>
          <code>{user[CLAIMS.customerId] ?? 'missing claim'}</code>
        </dd>
        <dt>Marketing consent</dt>
        <dd>{CONSENT_LABELS[consent] ?? 'missing claim'}</dd>
        {marketing && (
          <>
            <dt>Segment</dt>
            <dd>
              <span className="tag">{marketing.segment ?? '—'}</span>
            </dd>
            <dt>Loyalty tier</dt>
            <dd>
              <span className="tag">{marketing.loyalty_tier ?? '—'}</span>
            </dd>
            <dt>Profile source</dt>
            <dd>{SOURCE_LABELS[marketing.source] ?? marketing.source}</dd>
          </>
        )}
        <dt>Signed in with</dt>
        <dd>{user[CLAIMS.authMethods]?.join(' + ') || '—'}</dd>
      </dl>

      <h3>
        Delivery address <span className="tag">MFA to change</span>
      </h3>
      {draft === null ? (
        <div className="row">
          <span>{profile?.address ?? '…'}</span>
          <button className="ghost" disabled={!profile} onClick={() => setDraft(profile.address)}>
            Edit
          </button>
        </div>
      ) : (
        <form onSubmit={save}>
          <input
            aria-label="Delivery address"
            value={draft}
            minLength={5}
            maxLength={200}
            required
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="row">
            <button disabled={busy}>Save</button>
            <button type="button" className="ghost" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
