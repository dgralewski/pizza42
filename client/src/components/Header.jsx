import logo from '../assets/pizza42-logo.png';

export default function Header({ auth0 }) {
  const { isLoading, isAuthenticated, user, loginWithRedirect, logout } = auth0;

  return (
    <header className="header">
      <img className="logo" src={logo} alt="Pizza 42" />
      <nav>
        {!isLoading && !isAuthenticated && (
          <>
            <button className="ghost" onClick={() => loginWithRedirect()}>
              Log in
            </button>
            <button
              onClick={() => loginWithRedirect({ authorizationParams: { screen_hint: 'signup' } })}
            >
              Sign up
            </button>
          </>
        )}
        {isAuthenticated && (
          <>
            {user.picture && <img className="avatar" src={user.picture} alt="" referrerPolicy="no-referrer" />}
            <span className="who">{user.name ?? user.email}</span>
            <button
              className="ghost"
              onClick={() => logout({ logoutParams: { returnTo: window.location.origin } })}
            >
              Log out
            </button>
          </>
        )}
      </nav>
    </header>
  );
}
