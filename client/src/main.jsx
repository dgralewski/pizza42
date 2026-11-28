import { Auth0Provider } from '@auth0/auth0-react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { config, isConfigured } from './config.js';
import './styles.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {isConfigured ? (
      <Auth0Provider
        domain={config.domain}
        clientId={config.clientId}
        cacheLocation={config.cacheLocation}
        useRefreshTokens
        useRefreshTokensFallback
        authorizationParams={{
          redirect_uri: window.location.origin,
          audience: config.audience,
          scope: config.scope,
        }}
      >
        <App />
      </Auth0Provider>
    ) : (
      <main className="page">
        <div className="notice error">
          Auth0 is not configured. Copy <code>client/.env.example</code> to <code>client/.env</code>, fill it in
          and restart.
        </div>
      </main>
    )}
  </StrictMode>,
);
