import { useAuth0 } from '@auth0/auth0-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { decodeJwt, request } from './api.js';
import { CLAIMS } from './config.js';
import { useSecureApi } from './useSecureApi.js';
import AccountPanel from './components/AccountPanel.jsx';
import Cart from './components/Cart.jsx';
import Header from './components/Header.jsx';
import Inspector from './components/Inspector.jsx';
import Menu from './components/Menu.jsx';
import Orders from './components/Orders.jsx';
import StepUpDialog from './components/StepUpDialog.jsx';
import VerifyEmailBanner from './components/VerifyEmailBanner.jsx';

export default function App() {
  const auth0 = useAuth0();
  const { isLoading, isAuthenticated, user, error, getAccessTokenSilently, getIdTokenClaims } = auth0;
  const api = useSecureApi();
  const { call } = api;

  const [menu, setMenu] = useState([]);
  const [cart, setCart] = useState({});
  const [profile, setProfile] = useState(null);
  const [orders, setOrders] = useState([]);
  const [tokens, setTokens] = useState({ id: null, access: null });
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  const fail = useCallback((err) => setNotice({ type: 'error', text: err.message }), []);

  useEffect(() => {
    request('/menu').then(setMenu, fail);
  }, [fail]);

  const refreshTokens = useCallback(
    async (options) => {
      const access = await getAccessTokenSilently(options);
      const { __raw, ...id } = (await getIdTokenClaims()) ?? {};
      const decoded = { id, access: decodeJwt(access) };
      setTokens(decoded);
      return decoded;
    },
    [getAccessTokenSilently, getIdTokenClaims],
  );

  const sub = user?.sub;
  useEffect(() => {
    if (!sub) return undefined;
    let stale = false;
    (async () => {
      await refreshTokens();
      const [p, o] = await Promise.all([call('/profile'), call('/orders')]);
      if (stale) return;
      setProfile(p);
      setOrders(o);
    })().catch((err) => !stale && fail(err));
    return () => {
      stale = true;
    };
  }, [sub, call, refreshTokens, fail]);

  const lines = useMemo(
    () => menu.filter((p) => cart[p.id]).map((p) => ({ ...p, quantity: cart[p.id] })),
    [menu, cart],
  );
  const changeQuantity = (id, delta) =>
    setCart((c) => ({ ...c, [id]: Math.min(20, Math.max(0, (c[id] ?? 0) + delta)) }));

  // Runs a user action, reports the outcome and refreshes the token inspector.
  const run = async (action) => {
    setBusy(true);
    setNotice(null);
    try {
      setNotice({ type: 'success', text: await action() });
      return true;
    } catch (err) {
      setNotice({ type: err.cancelled ? 'info' : 'error', text: err.message });
      return false;
    } finally {
      setBusy(false);
      refreshTokens().catch(() => {});
    }
  };

  const placeOrder = (paymentMethod) =>
    run(async () => {
      const items = lines.map(({ id, quantity }) => ({ id, quantity }));
      const order = await call('/orders', { method: 'POST', body: { items, paymentMethod } });
      setOrders((o) => [order, ...o]);
      setCart({});
      return `Order ${order.id.slice(0, 8)} confirmed. Delivering to ${order.deliverTo}.`;
    });

  const saveAddress = (address) =>
    run(async () => {
      setProfile(await call('/profile/address', { method: 'PUT', body: { address } }));
      return 'Delivery address updated.';
    });

  const resendVerification = () =>
    run(async () => {
      await call('/verification-email', { method: 'POST' });
      return 'Verification email sent. Check your inbox.';
    });

  // The gate reads a token claim, so after verifying we need new tokens.
  const recheckVerification = () =>
    run(async () => {
      const { access } = await refreshTokens({ cacheMode: 'off' });
      if (access?.[CLAIMS.emailVerified] !== true) throw new Error('Your email is still not verified.');
      return 'Email verified. You can place orders now.';
    });

  const emailVerified = tokens.access?.[CLAIMS.emailVerified];

  return (
    <>
      <Header auth0={auth0} />
      <main className="page">
        {error && <div className="notice error">Sign-in failed: {error.message}</div>}
        {notice && (
          <div className={`notice ${notice.type}`} role="status">
            {notice.text}
            <button className="link" onClick={() => setNotice(null)} aria-label="Dismiss">
              ✕
            </button>
          </div>
        )}
        {isAuthenticated && emailVerified === false && (
          <VerifyEmailBanner
            email={user.email}
            busy={busy}
            onResend={resendVerification}
            onRecheck={recheckVerification}
          />
        )}

        <div className="layout">
          <div className="stack">
            <Menu
              menu={menu}
              cart={cart}
              onChange={changeQuantity}
              marketing={isAuthenticated ? user[CLAIMS.marketing] : null}
            />
            {isAuthenticated && <Orders orders={orders} />}
          </div>
          <div className="stack">
            <Cart
              lines={lines}
              savedCard={profile?.savedCard}
              isLoading={isLoading}
              isAuthenticated={isAuthenticated}
              busy={busy}
              onOrder={placeOrder}
              onLogin={() => auth0.loginWithRedirect()}
            />
            {isAuthenticated && (
              <AccountPanel user={user} profile={profile} busy={busy} onSaveAddress={saveAddress} />
            )}
          </div>
        </div>

        {isAuthenticated && <Inspector tokens={tokens} log={api.log} />}
      </main>

      {api.stepUp && (
        <StepUpDialog stepUp={api.stepUp} onConfirm={api.confirmStepUp} onCancel={api.cancelStepUp} />
      )}
    </>
  );
}
