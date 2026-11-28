export default function Inspector({ tokens, log }) {
  return (
    <details className="card inspector">
      <summary>Token & API inspector</summary>
      <div className="inspector-grid">
        <div>
          <h3>ID token (for the app)</h3>
          <pre>{JSON.stringify(tokens.id, null, 2)}</pre>
        </div>
        <div>
          <h3>Access token (for the API)</h3>
          <pre>{JSON.stringify(tokens.access, null, 2)}</pre>
        </div>
        <div>
          <h3>API calls</h3>
          <ul className="log">
            {log.map((l) => (
              <li key={l.id}>
                <span className={l.status === 'ok' ? 'ok' : 'ko'}>{l.status}</span> {l.method} {l.path}
                {l.code && <em> {l.code}</em>}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </details>
  );
}
