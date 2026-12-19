import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { safeReturnUrl } from './safe-return-url';
import { SessionService } from './session.service';

/** Pages that need a session: without one, to `/login?returnUrl=<where it was going>`. */
export const authGuard: CanActivateFn = (_route, state) => {
  if (inject(SessionService).authenticated()) {
    return true;
  }
  return inject(Router).createUrlTree(['/login'], {
    queryParams: state.url !== '/' ? { returnUrl: state.url } : {},
  });
};

/** Sign-in, register and forgot-password: someone already signed in goes on to the app. */
export const guestGuard: CanActivateFn = (route) => {
  if (!inject(SessionService).authenticated()) {
    return true;
  }
  return inject(Router).parseUrl(safeReturnUrl(route.queryParamMap.get('returnUrl')));
};
