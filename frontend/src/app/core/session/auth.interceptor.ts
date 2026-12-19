import {
  HttpContextToken,
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpRequest,
} from '@angular/common/http';
import { DOCUMENT } from '@angular/common';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { SessionService } from './session.service';

/** Set on the one retry, so a second `401` is never retried. */
const RETRIED = new HttpContextToken<boolean>(() => false);

/**
 * Adds `Authorization: Bearer` to same-origin requests under `/api/`, except the whole
 * `/api/v1/auth/` family (login, refresh, register and the account links: they are public or work
 * by cookie, and an old bearer on a public endpoint can make the server answer `401`).
 * On a `401`: one refresh (shared with every other request that failed at the same time) and one
 * retry. If the refresh is refused, the session closes and the user goes to the login page.
 */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const session = inject(SessionService);
  const location = inject(DOCUMENT).location;

  if (!needsToken(request.url, location)) {
    return next(request);
  }
  const used = session.accessToken();
  if (used === null) {
    return next(request);
  }

  return next(withBearer(request, used)).pipe(
    catchError((error: unknown) => {
      if (
        !(error instanceof HttpErrorResponse) ||
        error.status !== 401 ||
        request.context.get(RETRIED)
      ) {
        return throwError(() => error);
      }
      return from(session.recoverFrom401(used)).pipe(
        switchMap((recovery) => {
          const fresh = session.accessToken();
          if (recovery !== 'retry' || fresh === null) {
            return throwError(() => error);
          }
          const retry = request.clone({ context: request.context.set(RETRIED, true) });
          return next(withBearer(retry, fresh));
        }),
      );
    }),
  );
};

function needsToken(url: string, location: Location): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url, location.origin);
  } catch {
    return false;
  }
  return (
    parsed.origin === location.origin &&
    parsed.pathname.startsWith('/api/') &&
    !parsed.pathname.startsWith('/api/v1/auth/')
  );
}

function withBearer(request: HttpRequest<unknown>, token: string): HttpRequest<unknown> {
  return request.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
}
