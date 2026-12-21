import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { safeReturnUrl } from './safe-return-url';
import { SessionService } from './session.service';

/** Pages that need a session: without one, to `/login?returnUrl=<where it was going>`. */
export const authGuard: CanActivateFn = (_route, state) => {
  if (inject(SessionService).authenticated()) {
    return true;
  }
  // Without the fragment: it may hold a token that must not travel in the query of the sign-in page.
  const target = state.url.split('#')[0];
  return inject(Router).createUrlTree(['/login'], {
    queryParams: target !== '/' ? { returnUrl: target } : {},
  });
};

/** Sign-in, register and forgot-password: someone already signed in goes on to the app. */
export const guestGuard: CanActivateFn = (route) => {
  if (!inject(SessionService).authenticated()) {
    return true;
  }
  return inject(Router).parseUrl(safeReturnUrl(route.queryParamMap.get('returnUrl')));
};
