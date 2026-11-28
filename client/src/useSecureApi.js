import { useAuth0 } from '@auth0/auth0-react';
import { useCallback, useState } from 'react';
import { decodeJwt, request } from './api.js';

const STEP_UP_POPUP = { timeoutInSeconds: 300 }; // enrolling a first factor takes a while

/**
 * Calls the API with the user's access token. When the API answers with a step-up
 * challenge, the call is parked and `stepUp` describes it. The UI must confirm it
 * from a click (popups opened outside a user gesture are blocked), after which the
 * original call is retried with the elevated token.
 */
export function useSecureApi() {
  const { user, getAccessTokenSilently, getAccessTokenWithPopup } = useAuth0();
  const [stepUp, setStepUp] = useState(null);
  const [log, setLog] = useState([]);

  const send = useCallback(async (path, options, token) => {
    const record = (status, code) =>
      setLog((l) =>
        [{ id: crypto.randomUUID(), method: options?.method ?? 'GET', path, status, code }, ...l].slice(0, 12),
      );
    try {
      const data = await request(path, { ...options, token });
      record('ok');
      return data;
    } catch (err) {
      record(err.status ?? 'network', err.code);
      throw err;
    }
  }, []);

  const call = useCallback(
    async (path, options) => {
      const token = await getAccessTokenSilently();
      try {
        return await send(path, options, token);
      } catch (err) {
        if (err.code !== 'insufficient_user_authentication' || !err.acrValues) throw err;
        return new Promise((resolve, reject) => {
          setStepUp({ acrValues: err.acrValues, path, options, resolve, reject, busy: false, error: null });
        });
      }
    },
    [getAccessTokenSilently, send],
  );

  const confirmStepUp = async () => {
    const { acrValues, path, options, resolve, reject } = stepUp;
    setStepUp((s) => s && { ...s, busy: true, error: null });

    let token;
    try {
      token = await getAccessTokenWithPopup(
        { authorizationParams: { acr_values: acrValues, login_hint: user.email } },
        STEP_UP_POPUP,
      );
    } catch (err) {
      const error =
        err.error === 'cancelled' ? 'Verification was cancelled.' : err.message || 'Verification failed.';
      setStepUp((s) => s && { ...s, busy: false, error });
      return;
    }

    setStepUp(null);
    // Never replay a parked action under a different account.
    if (decodeJwt(token)?.sub !== user.sub) {
      reject(new Error('You verified with a different account, so the action was not performed.'));
      return;
    }
    send(path, options, token).then(resolve, reject);
  };

  const cancelStepUp = () => {
    stepUp?.reject(Object.assign(new Error('Action cancelled: verification is required.'), { cancelled: true }));
    setStepUp(null);
  };

  return { call, stepUp, confirmStepUp, cancelStepUp, log };
}
