/**
 * Pizza 42 - Marketing consent (post-login, runs between "Step-up MFA" and "Token Enrichment")
 *
 * Progressive profiling: on a customer's first interactive login, shows the
 * "Pizza 42 Marketing Consent" form (Auth0 Forms) and stores the answer in
 * user_metadata. Asked once; nothing is shared with marketing without a "yes".
 *
 * Secret: CONSENT_FORM_ID - the form's id (Actions > Forms). Until it is set,
 * the prompt is skipped and the customer is treated as "not asked".
 */
const MFA_ACR = 'http://schemas.openid.net/pape/policies/2007/06/multi-factor';
const NON_INTERACTIVE = ['oauth2-refresh-token', 'oauth2-token-exchange'];
const CONSENT_VERSION = 1;

// Unset, empty, or a deploy placeholder that was never filled in ("##NAME##").
const configured = (value) => typeof value === 'string' && value !== '' && !value.startsWith('##');

exports.onExecutePostLogin = async (event, api) => {
  const formId = event.secrets?.CONSENT_FORM_ID;
  const { protocol, prompt = [], acr_values: acrValues = [] } = event.transaction ?? {};

  if (!configured(formId)) return;
  if (event.user.user_metadata?.marketing_consent) return; // already answered
  if (NON_INTERACTIVE.includes(protocol) || prompt.includes('none')) return; // nobody to ask
  if (acrValues.includes(MFA_ACR)) return; // don't interrupt a step-up

  api.prompt.render(formId);
};

exports.onContinuePostLogin = async (event, api) => {
  const value = event.prompt?.fields?.marketing_consent;
  const granted = value === true || value === 'true';

  api.user.setUserMetadata('marketing_consent', {
    granted,
    updated_at: new Date().toISOString(),
    source: 'login_form',
    version: CONSENT_VERSION,
  });
  // setUserMetadata is only saved at the end of the flow; this tells the next Action now.
  api.transaction.setMetadata('marketing_consent', granted ? 'granted' : 'declined');
};
